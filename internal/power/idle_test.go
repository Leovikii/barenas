package power

import "testing"

func TestIdleConfigScope(t *testing.T) {
	const other = "# local\nDEBUG=true\n\nLABEL=\"local value\"\n#HD_IDLE_OPTS=\"-i 180\"\n"
	const managed = "START_HD_IDLE=false\nHD_IDLE_OPTS=\"-i 0\"\n"
	input := "START_HD_IDLE=true\n" + other + "HD_IDLE_OPTS=\"-i 0\""
	if _, err := options(input); err != nil {
		t.Fatal(err)
	}
	if got := idleConfig(input, ""); got != other+managed || idleConfig(got, "") != got {
		t.Fatal(got)
	}
	for _, bad := range []string{"START_HD_IDLE=true\n" + managed, "HD_IDLE_OPTS=other", "LABEL=\"unclosed", "OTHER=abc\\\n" + managed} {
		if _, err := options(bad); err == nil {
			t.Fatal(bad)
		}
	}
}

func TestOptions(t *testing.T) {
	defaults, err := options("START_HD_IDLE=false\n#HD_IDLE_OPTS=\"-i 180\"")
	if err != nil || defaults != nil {
		t.Fatal("expected package defaults")
	}
	off, err := options(prefix + "\"")
	if err != nil || off == nil || len(off) != 0 {
		t.Fatal("explicit zero is not the package default")
	}
	const id = "0x5000000000000001"
	const good = prefix + " -a /dev/disk/by-id/wwn-" + id + " -i 1800\""
	v, e := options("# comment\nSTART_HD_IDLE=true\n" + good)
	if e != nil || v[id] != 30 {
		t.Fatal(v, e)
	}
	for _, bad := range []string{good + "\n" + good, "HD_IDLE_OPTS=\"-i 180\"", prefix + " -a sda -i 600\"", prefix + " -a /dev/disk/by-id/wwn-" + id + " -i -1\""} {
		if _, e := options(bad); e == nil {
			t.Error(bad)
		}
	}
}
func TestLink(t *testing.T) {
	if l := parseLink("eth0", " Supports Wake-on: pg\n Wake-on: g\n"); !l.Supported || !l.Enabled {
		t.Fatal(l)
	}
	if l := parseLink("eth0", "Wake-on: d"); l.Enabled || l.Supported {
		t.Fatal(l)
	}
}
func TestSchedule(t *testing.T) {
	p := Schedule{From: "23:00", Until: "05:30", WakeTime: "08:00", Days: "12345", Idle: 20, Interval: 5}
	for _, hosts := range []string{"", "192.168.1.5 10.0.0.8"} {
		p.Hosts = hosts

		got, e := parseSchedule(p.config())
		if got != p || e != nil {
			t.Fatal(got, e)
		}
		if _, e = parseSchedule(p.config() + "ExecStart=bad"); e == nil {
			t.Fatal("external command")
		}
	}
	for _, bad := range []string{"127.0.0.1", "10.0.0.2\n", "-c", "10.0.0.2;"} {
		p.Hosts = bad
		if p.valid() {
			t.Fatal(bad)
		}
	}
}
