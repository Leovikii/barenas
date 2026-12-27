package storage

import "testing"

func TestMountBoundaries(t *testing.T) {
	devices, e := parseDevices([]byte(`{"blockdevices":[{"mountpoints":[null]}]}`))
	if e != nil || len(devices) != 1 || devices[0].Mounts == nil || len(devices[0].Mounts) != 0 {
		t.Fatal(devices, e)
	}
	if references("/srv/data2:/srv/data33", "/srv/data") || !references("/srv/d:/srv/data/./child", "/srv/data") {
		t.Fatal("prefix")
	}
	p := Pool{Target: "/srv/data", Members: []string{"/srv/d1", "/srv/d2"}, Policy: "mfs"}
	before := "/srv/data2 /srv/other none bind 0 0\n"
	table := before + p.line()
	p = parsePools(table)[0]
	v := Volume{Action: "delete", Target: p.Target, ID: p.Target, FS: "mergerfs", Pool: &p}
	if got, e := poolTable(table, v); e != nil || got != before {
		t.Fatal(got, e)
	}
	v.Action = "update"
	p.Minimum = 20
	if got, e := poolTable(table, v); e != nil || got != before+p.line()+"\n" {
		t.Fatal(got, e)
	}
}
func TestFormatReasons(t *testing.T) {
	d := Device{Type: "disk", Name: "sda"}
	p := Device{Name: "sda1", Parent: d.Name}
	for fs, code := range map[string]string{"ext4": "filesystem", "xfs": "filesystem", "ntfs": "unknownfs", "": "partition"} {
		p.FileSystem = fs
		if got := d.formatBlock([]Device{d, p}); got != code {
			t.Fatalf("%s: %s", fs, got)
		}
	}
	p.Mounts = []string{"/"}
	if d.formatBlock([]Device{d, p}) != "system" {
		t.Fatal("system partition")
	}
}
func TestBlockedShares(t *testing.T) {
	b := shareBlocks("[One]\n path = /srv/data/a\n[Other]\npath = /srv/data2\n[Two]\npath = /srv/data", "/srv/data")
	if len(b) != 2 || b[0].Name != "One" || b[1].Name != "Two" {
		t.Fatal(b)
	}
}
