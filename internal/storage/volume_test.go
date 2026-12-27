package storage

import (
	"os"
	"os/exec"
	"strings"
	"testing"
)

func TestFormatLayout(t *testing.T) {
	d := Device{Name: "sda", Type: "disk", WWN: "0x500001234567abcd", Seq: 1, Size: 1 << 30, PartitionTable: "dos"}
	p := Device{Name: "sda1", Parent: d.Name, Type: "part", FileSystem: "ntfs", UUID: "ABCD", Label: "Old Disk"}
	q := Device{Name: "sda2", Parent: d.Name, Type: "part", FileSystem: "ext4", PartUUID: "abc-02", PartLabel: "Data"}
	devices := []Device{d, p, q}
	if !d.canFormat(devices) || len(d.layout(devices)) != 3 {
		t.Fatal(devices)
	}
	for _, src := range []string{"/dev/sda", "/dev/sda2", `UUID="ABCD"`, `PARTUUID="abc-02"`, `LABEL="Old\040Disk"`, "PARTLABEL=Data"} {
		if !referenced(src+" /data auto noauto 0 0", devices) {
			t.Fatal(src)
		}
	}
	if formatUse([]Device{{Name: "missing-barenas-test-device"}}, "") != "busy" {
		t.Fatal("missing holders must fail closed")
	}
	if referenced("# /dev/sda x\nUUID=other /data auto defaults", devices) {
		t.Fatal("unrelated entry")
	}
	for mount, want := range map[string]string{"/": "system", "/boot": "system", "/boot/efi": "system", "[SWAP]": "system", "/srv/x": "mounted"} {
		devices[2].Mounts = []string{mount}
		if got := d.formatBlock(devices); got != want {
			t.Fatal(mount, got)
		}
	}
	devices[2].Mounts = nil
	devices = append(devices, Device{Name: "crypt", Parent: q.Name})
	if d.formatBlock(devices) != "busy" {
		t.Fatal("active holder")
	}
	if d.formatBlock(append(devices, Device{Name: "root", Parent: "crypt", Mounts: []string{"/"}})) != "system" {
		t.Fatal("nested system disk")
	}
}
func TestSelectDevice(t *testing.T) {
	d := Device{Name: "sdb", Type: "disk", Size: 1 << 30, Seq: 3, WWN: "0x500001234567abcd"}
	v := Volume{nil, "format", "sdb", d.WWN, d.Size, "xfs", ""}
	withMount := v
	withMount.Target = "/srv/test"
	if _, err := selectDevice([]Device{d}, withMount); err == nil {
		t.Fatal("formatted disk must not be mounted implicitly")
	}
	if _, err := selectDevice([]Device{d}, v); err != nil {
		t.Fatal(err)
	}
	if !d.canFormat([]Device{d}) {
		t.Fatal("eligible disk hidden")
	}
	for _, other := range []Device{{Name: "sdc", Type: "disk", WWN: d.WWN}, {Name: "dm-0", Parent: d.Name, Type: "crypt"}} {
		disks := []Device{d, other}
		if _, err := selectDevice(disks, v); err == nil || d.canFormat(disks) {
			t.Fatal("duplicate WWN or active holder", other)
		}
	}
	for _, modify := range []func(*Device){
		func(d *Device) { d.Mounts = []string{"/"} },
		func(d *Device) { d.Mounts = []string{"[SWAP]"} },
		func(d *Device) { d.ReadOnly = true },
		func(d *Device) { d.Seq = 0 },
		func(d *Device) { d.WWN = "" },
		func(d *Device) { d.WWN = "nvme.1b36-1234567890" },
		func(d *Device) { d.Size = 0 },
	} {
		bad := d
		modify(&bad)
		if _, err := selectDevice([]Device{bad}, v); err == nil {
			t.Fatal(bad)
		}
		if bad.canFormat([]Device{bad}) {
			t.Fatal("unsafe disk offered", bad)
		}
	}
	for _, change := range []func(*Device){
		func(d *Device) { d.WWN = "0x500001234567abce" },
		func(d *Device) { d.Size++ },
	} {
		changed := d
		change(&changed)
		if _, err := selectDevice([]Device{changed}, v); err == nil {
			t.Fatal("changed disk", changed)
		}
	}
	for _, path := range []string{"/srv", "/srv/../etc", "/srv/test\n", "/srv/test/sub", "/boot", "/srv/a b"} {
		v.Target = path
		if _, err := selectDevice([]Device{d}, v); err == nil {
			t.Fatal(path)
		}
	}
}
func TestMountTable(t *testing.T) {
	v := Volume{nil, "mount", "sdb1", "12345678-abcd-1234-abcd-123456789abc", 1 << 30, "ext4", "/srv/data"}
	const orig = "# keep\nUUID=other / ext4 defaults 0 1\n"
	next, err := editTable(orig, v)
	if err != nil || !strings.Contains(next, "UUID="+v.ID+" /srv/data ext4") {
		t.Fatal(next, err)
	}
	if _, err := editTable(next, v); err == nil {
		t.Fatal("duplicate")
	}
	v.Action = "unmount"
	if _, err := editTable(next+"other /srv/data/sub ext4 defaults 0 0\n", v); err == nil {
		t.Fatal("dependency")
	}
	if data, err := editTable(next, v); err != nil || data != orig {
		t.Fatal(data, err)
	}
}
func TestGPTScript(t *testing.T) {
	if _, err := exec.LookPath("/usr/sbin/sfdisk"); err != nil {
		t.Skip("fdisk unavailable")
	}
	path := t.TempDir() + "/empty.img"
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Truncate(path, 768<<20); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("/usr/sbin/sfdisk", "--no-act", "--wipe=never", "--wipe-partitions=always", path)
	cmd.Stdin = strings.NewReader(gptScript)
	if out, err := cmd.CombinedOutput(); err != nil || !strings.Contains(string(out), path+"1") {
		t.Fatal(err, string(out))
	}
}
func TestPoolConfig(t *testing.T) {
	p := Pool{Target: "/srv/pool", Members: []string{"/srv/a", "/srv/b"}, Policy: "epmfs", Minimum: 4}
	v := Volume{Pool: &p, Action: "create", ID: p.Target, Target: p.Target, FS: "mergerfs"}
	data, err := editTable("# keep\n", v)
	if err != nil || !strings.Contains(data, "x-systemd.requires=/srv/b") {
		t.Fatal(data, err)
	}
	pools := parsePools(data)
	if len(pools) != 1 || pools[0].line() != p.line() {
		t.Fatal(pools)
	}
	v.Action = "delete"
	if _, err := editTable(data, v); err == nil {
		t.Fatal("stale deletion")
	}
	v.Pool = &pools[0]
	if result, err := editTable(data, v); err != nil || result != "# keep\n" {
		t.Fatal(result, err)
	}
	p.Members[1] = p.Members[0]
	if p.valid() {
		t.Fatal("duplicate member")
	}
}
func TestPendingMembers(t *testing.T) {
	m := Volume{Action: "mount", Name: "sdb1", ID: "12345678-abcd-1234-abcd-123456789abc", FS: "ext4", Target: "/srv/b", Size: 1 << 30}
	p := Pool{Target: "/srv/pool", Policy: "epmfs", Members: []string{"/srv/a", m.Target}, Mounts: []Volume{m}}
	v := Volume{Action: "create", Pool: &p, ID: p.Target, Target: p.Target, FS: "mergerfs"}
	table, err := editTable("# existing\n", v)
	if err != nil || table != "# existing\n"+line(m)+"\n"+p.line()+"\n" {
		t.Fatal(table, err)
	}
	if _, err = editTable(table, v); err == nil {
		t.Fatal("duplicate")
	}
	for _, bad := range []Volume{{Action: "format", Target: m.Target}, {Action: "mount", Target: "/srv/other"}, {Action: "mount", Target: m.Target, Pool: &p}} {
		p.Mounts = []Volume{bad}
		if _, err = editTable("", v); err == nil {
			t.Fatal("unsafe member accepted")
		}
	}
	p.Mounts = []Volume{m, m}
	if _, err = editTable("", v); err == nil {
		t.Fatal("duplicate pending member")
	}
}
