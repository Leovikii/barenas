package ups

import (
	"os"
	"strings"
	"testing"
)

func TestUPS(t *testing.T) {
	const line = "MONITOR apc@localhost 1 ups fixture primary"
	for _, bad := range []string{"", line + "\n" + line, "MONITOR remote@localhost 1 x x primary", "MONITOR apc@localhost 1 x x secondary"} {
		if primary(bad, "apc") {
			t.Fatal(bad)
		}
	}
	if !primary(line, "apc") {
		t.Fatal("missing primary")
	}
	v := parse("ups.status: OB\nbattery.charge: 0\nsecret: hidden")
	if len(v) != 2 || v["battery.charge"] != "0" || v["battery.runtime"] != "" {
		t.Fatal(v)
	}
	for _, r := range []Request{{Device: "a"}, {Device: "x\nB=1", Charge: 5}, {Device: "a", Charge: 101}} {
		if _, e := r.config(); e == nil {
			t.Fatal(r)
		}
	}
}
func TestUSB(t *testing.T) {
	const device = "[nutdev1]\n driver = \"usbhid-ups\"\n vendorid = \"051D\"\n productid = \"0002\"\n"
	if hid(device) == nil || hid(device+device) != nil || hid("[x]\ndriver = usbhid-ups\n") != nil || hid(device+"vendorid = ffff\n") != nil {
		t.Fatal("driver selection")
	}
	old := map[string]string{"nut.conf": "MODE=none\n", "ups.conf": "maxretry = 3\n", "upsmon.conf": "POLLFREQ 7\n"}
	next, e := initial(old, hid(device), "fixture")
	if e != nil || next["nut.conf"] != "MODE=standalone\n" || !primary(next["upsmon.conf"], "nas") {
		t.Fatal(e)
	}
	if !strings.HasPrefix(next["upsmon.conf"], old["upsmon.conf"]) {
		t.Fatal("lost local monitor settings")
	}
	if !operator.MatchString(next["upsd.users"]) {
		t.Fatal("missing operator")
	}
	cmds := capabilities("load.off - unsafe\nbeeper.enable - sound\ntest.battery.start.quick - test\ndriver.killpower - unsafe")
	if len(cmds) != 2 || cmds[0] != "beeper.enable" || cmds[1] != "test.battery.start.quick" {
		t.Fatal(cmds)
	}
	old["ups.conf"] = "[existing]"
	if _, e := initial(old, hid(device), "fixture"); e == nil {
		t.Fatal("overwritten")
	}
}

func TestFindUSB(t *testing.T) {
	root := t.TempDir()
	find := func() (usbDevice, error) { return findUSB(root, "051d", "0002") }
	if _, err := find(); err == nil {
		t.Fatal("missing device accepted")
	}
	for _, name := range []string{"1-1", "1-2"} {
		path := root + "/" + name
		if err := os.Mkdir(path, 0755); err != nil {
			t.Fatal(err)
		}
		for attr, value := range map[string]string{"idVendor": "051d", "idProduct": "0002", "busnum": "1", "devnum": "12"} {
			if err := os.WriteFile(path+"/"+attr, []byte(value+"\n"), 0644); err != nil {
				t.Fatal(err)
			}
		}
		d, err := find()
		if name == "1-1" && (err != nil || d.path != path || d.node != "/dev/bus/usb/001/012") {
			t.Fatal(d, err)
		}
		if name == "1-1" {
			if err := os.WriteFile(path+"/devnum", []byte("13"), 0644); err != nil {
				t.Fatal(err)
			}
			after, err := find()
			if err != nil || after.node != "/dev/bus/usb/001/013" {
				t.Fatal(after, err)
			}
			after.node = "/dev/null"
			if !after.ready(0) {
				t.Fatal("ready character device rejected")
			}
		}
		if name == "1-2" && err == nil {
			t.Fatal("ambiguous device accepted")
		}
	}
}

func TestOnline(t *testing.T) {
	for _, s := range []string{"OL", "OL CHRG", "BOOST OL", "OL TRIM"} {
		if !online(s) {
			t.Error(s)
		}
	}
	for _, s := range []string{"OB", "OL OB", "OFF", "OLX"} {
		if online(s) {
			t.Error(s)
		}
	}
}
func TestSingleCondition(t *testing.T) {
	for _, r := range []Request{
		{Device: "ups", Charge: 10, Delay: 900},
		{Device: "ups", Charge: 10, Runtime: 60},
		{Device: "ups", Delay: 900, Runtime: 60},
		{Device: "ups", Charge: 10, Delay: 900, Runtime: 60},
	} {
		s := State{Request: r}
		if _, err := s.config(); err == nil || r.singleCondition() {
			t.Fatal("multiple thresholds accepted", r)
		}
	}
	if !(Request{Device: "ups", Charge: 10}).singleCondition() {
		t.Fatal("charge")
	}
}
