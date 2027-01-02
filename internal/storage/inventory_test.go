package storage

import (
	"context"
	"testing"
)

func TestDevices(t *testing.T) {
	devices, err := Devices(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range devices {
		if d.Name == "" || d.Type == "" || d.Mounts == nil || d.Type == "loop" || d.Type == "rom" {
			t.Fatal("unexpected device fields")
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := Devices(ctx); err == nil {
		t.Fatal("cancellation ignored")
	}
}
func TestUdevInventory(t *testing.T) {
	var d Device
	d.udev("E:ID_FS_UUID=fixture\nE:ID_MODEL=NAS_Disk\nE:ID_FS_TYPE=xfs\nE:ID_PART_ENTRY_UUID=part\nE:ID_WWN=0x1234567812345678\n")
	if d.Model != "NAS Disk" || d.UUID != "fixture" || d.PartUUID != "part" || d.WWN == "" || d.FileSystem != "xfs" {
		t.Fatal(d)
	}
}
