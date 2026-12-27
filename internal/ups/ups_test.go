package ups

import "testing"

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
	if hid(device) == "" || hid(device+device) != "" || hid("[x]\ndriver = usbhid-ups\n") != "" {
		t.Fatal("driver selection")
	}
	old := map[string]string{"nut.conf": "MODE=none\n", "ups.conf": "maxretry = 3\n"}
	next, e := initial(old, hid(device), "fixture")
	if e != nil || next["nut.conf"] != "MODE=standalone\n" || !primary(next["upsmon.conf"], "nas") {
		t.Fatal(e)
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
