package storage

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

var emmcHardware = regexp.MustCompile("^mmcblk[0-9]+(boot[0-9]+|rpmb)$")

type Device struct {
	Blocked        string   `json:"blocked,omitempty"`
	CanFormat      bool     `json:"canFormat"`
	Name           string   `json:"name"`
	Type           string   `json:"type"`
	Parent         string   `json:"pkname"`
	Transport      string   `json:"tran"`
	Model          string   `json:"model"`
	Size           uint64   `json:"size"`
	ReadOnly       bool     `json:"ro"`
	FileSystem     string   `json:"fstype"`
	UUID           string   `json:"uuid"`
	WWN            string   `json:"wwn"`
	PartLabel      string   `json:"partlabel"`
	PartUUID       string   `json:"partuuid"`
	Label          string   `json:"label"`
	PartitionTable string   `json:"pttype"`
	Seq            uint64   `json:"disk-seq"`
	Mounts         []string `json:"mountpoints"`
}

func Devices(ctx context.Context) ([]Device, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	// Do not fall back to blkid probes on a page refresh.
	cmd := exec.CommandContext(ctx, "/usr/bin/lsblk", "--json", "--bytes", "--list", "--properties-by", "udev", "--output", "NAME,TYPE,PKNAME,MODEL,TRAN,SIZE,RO,FSTYPE,UUID,WWN,PTTYPE,PARTLABEL,PARTUUID,LABEL,DISK-SEQ,MOUNTPOINTS")
	cmd.Env = []string{"LC_ALL=C"}
	out, err := cmd.Output()
	var exit *exec.ExitError
	if errors.As(err, &exit) && strings.Contains(string(exit.Stderr), "--properties-by") {
		return cachedDevices(ctx)
	}
	if err != nil {
		return nil, err
	}
	return parseDevices(out)
}
func parseDevices(out []byte) ([]Device, error) {
	var report struct{ Blockdevices []Device }
	if err := json.Unmarshal(out, &report); err != nil {
		return nil, err
	}
	devices := []Device{}
	for _, d := range report.Blockdevices {
		if d.Type == "loop" || d.Type == "rom" || emmcHardware.MatchString(d.Name) {
			continue
		}
		d.Mounts = slices.DeleteFunc(d.Mounts, func(m string) bool { return m == "" })
		if d.Mounts == nil {
			d.Mounts = []string{}
		}
		devices = append(devices, d)
	}
	return devices, nil
}

// Only the disk list needs eligibility. Do not open block devices on refresh.
func Inventory(ctx context.Context) ([]Device, error) {
	devices, err := Devices(ctx)
	if err != nil {
		return nil, err
	}
	table, readErr := os.ReadFile("/etc/fstab")
	for i, d := range devices {
		reason := d.formatBlock(devices)
		if reason == "" {
			if readErr != nil {
				reason = "fstab"
			} else {
				reason = formatUse(d.layout(devices), string(table))
			}
		}
		devices[i].Blocked = reason
		devices[i].CanFormat = reason == ""
	}
	return devices, nil
}

// Older util-linux lacks --properties-by. Request only sysfs and mount
// columns, then read the udev database instead of probing sleeping disks.
func cachedDevices(ctx context.Context) ([]Device, error) {
	out, err := exec.CommandContext(ctx, "/usr/bin/lsblk", "--json", "--bytes", "--list", "--output", "NAME,TYPE,PKNAME,TRAN,SIZE,RO,MOUNTPOINTS").Output()
	if err != nil {
		return nil, err
	}
	devices, err := parseDevices(out)
	if err != nil {
		return nil, err
	}
	for i := range devices {
		d := &devices[i]
		if !diskName.MatchString(d.Name) {
			continue
		}
		dir := "/sys/class/block/" + d.Name + "/"
		number, err := os.ReadFile(dir + "dev")
		if err != nil {
			return nil, err
		}
		db, err := os.ReadFile("/run/udev/data/b" + strings.TrimSpace(string(number)))
		if err != nil && !os.IsNotExist(err) {
			return nil, err
		}
		d.udev(string(db))
		if d.Type == "disk" {
			seq, _ := os.ReadFile(dir + "diskseq")
			d.Seq, _ = strconv.ParseUint(strings.TrimSpace(string(seq)), 10, 64)
		}
	}
	return devices, nil
}
func (d *Device) udev(db string) {
	for line := range strings.SplitSeq(db, "\n") {
		k, v, _ := strings.Cut(line, "=")
		switch k {
		case "E:ID_FS_TYPE":
			d.FileSystem = v
		case "E:ID_FS_UUID":
			d.UUID = v
		case "E:ID_MODEL":
			d.Model = strings.ReplaceAll(v, "_", " ")
		case "E:ID_WWN":
			d.WWN = v
		case "E:ID_PART_TABLE_TYPE":
			d.PartitionTable = v
		case "E:ID_PART_ENTRY_UUID":
			d.PartUUID = v
		case "E:ID_PART_ENTRY_NAME":
			d.PartLabel = v
		case "E:ID_FS_LABEL":
			d.Label = v
		}
	}
}
