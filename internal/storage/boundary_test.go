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
func TestBlockedShares(t *testing.T) {
	b := shareBlocks("[One]\n path = /srv/data/a\n[Other]\npath = /srv/data2\n[Two]\npath = /srv/data", "/srv/data")
	if len(b) != 2 || b[0].Name != "One" || b[1].Name != "Two" {
		t.Fatal(b)
	}
}

func TestEmmcHardware(t *testing.T) {
	devices, err := parseDevices([]byte(`{"blockdevices":[{"name":"mmcblk0"},{"name":"mmcblk0boot0"},{"name":"mmcblk0boot1"},{"name":"mmcblk0rpmb"},{"name":"mmcblk0p1"}]}`))
	if err != nil || len(devices) != 2 || devices[0].Name != "mmcblk0" || devices[1].Name != "mmcblk0p1" {
		t.Fatal(devices, err)
	}
}
