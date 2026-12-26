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
