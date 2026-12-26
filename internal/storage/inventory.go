package storage

import (
	"context"
	"encoding/json"
	"os/exec"
	"time"
)

type Device struct {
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
	PartitionTable string   `json:"pttype"`
	Seq            uint64   `json:"disk-seq"`
	Mounts         []string `json:"mountpoints"`
}

func Devices(ctx context.Context) ([]Device, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	// Do not fall back to blkid probes on a page refresh.
	out, err := exec.CommandContext(ctx, "/usr/bin/lsblk", "--json", "--bytes", "--list", "--properties-by", "udev", "--output", "NAME,TYPE,PKNAME,MODEL,TRAN,SIZE,RO,FSTYPE,UUID,WWN,PTTYPE,DISK-SEQ,MOUNTPOINTS").Output()
	if err != nil {
		return nil, err
	}
	var report struct{ Blockdevices []Device }
	if err = json.Unmarshal(out, &report); err != nil {
		return nil, err
	}
	devices := []Device{}
	for _, d := range report.Blockdevices {
		if d.Type == "loop" || d.Type == "rom" {
			continue
		}
		if d.Mounts == nil {
			d.Mounts = []string{}
		}
		devices = append(devices, d)
	}
	for i, d := range devices {
		devices[i].CanFormat = d.canFormat(devices)
	}
	return devices, nil
}
