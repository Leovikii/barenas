package storage

import (
	"slices"
	"testing"
)

func TestSmart(t *testing.T) {
	d := Device{Name: "sda", WWN: "example", Type: "disk", Transport: "sata"}
	c := Check{"sda", "example", "read"}
	if !slices.Equal(smartArgs(d, c), []string{"-j", "-d", "sat", "-n", "standby,3,5", "-a", "-l", "selftest", "/dev/sda"}) {
		t.Fatal("missing standby guard")
	}
	for _, bad := range []Check{{"sda", "other", "read"}, {"sda", "example", "erase"}, {"sda", "example", "short"}, {"sda", "example", "long"}, {"../sda", "example", "read"}} {
		if smartArgs(d, bad) != nil {
			t.Fatal(bad)
		}
	}
	d.Transport = "usb"
	if smartArgs(d, c) != nil {
		t.Fatal("unknown bridge")
	}
	d.Name, c.Name, d.Transport = "nvme12n34", "nvme12n34", "nvme"
	if !slices.Equal(smartArgs(d, c), []string{"-j", "-d", "nvme", "-a", "-l", "selftest", "/dev/nvme12"}) {
		t.Fatal("expected controller")
	}
	if parseHealth([]byte(`{"smartctl":{"exit_status":3}}`)).State != "休眠" {
		t.Fatal("standby")
	}
	h := parseHealth([]byte(`{"smart_status":{"passed":true},"temperature":{"current":33},"ata_smart_attributes":{"table":[{"id":5,"raw":{"value":0}},{"id":197,"raw":{"value":2}},{"id":198,"raw":{"value":3}},{"id":193,"raw":{"value":8}}]}}`))
	if h.State != "正常" || *h.Temp != 33 || *h.Loads != 8 || h.Starts != nil || *h.Reallocated != 0 || *h.Pending != 2 || *h.Uncorrectable != 3 {
		t.Fatal(h)
	}
	h = parseHealth([]byte(`{"smart_status":{"passed":false},"nvme_smart_health_information_log":{"percentage_used":4,"media_errors":0}}`))
	if h.Pending != nil || h.State != "告警" || *h.Wear != 4 || *h.MediaErrors != 0 {
		t.Fatal(h)
	}
}
