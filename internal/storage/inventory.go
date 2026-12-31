package storage

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"regexp"
	"slices"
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
	out, err := exec.CommandContext(ctx, "/usr/bin/lsblk", "--json", "--bytes", "--list", "--properties-by", "udev", "--output", "NAME,TYPE,PKNAME,MODEL,TRAN,SIZE,RO,FSTYPE,UUID,WWN,PTTYPE,PARTLABEL,PARTUUID,LABEL,DISK-SEQ,MOUNTPOINTS").Output()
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
