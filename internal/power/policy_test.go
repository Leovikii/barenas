package power

import "testing"

func TestPolicy(t *testing.T) {
	s := State{PolicyRevision: "a", Links: []Link{{Name: "eth0", Supported: true}, {Name: "eth1"}}}
	auto := Change{Action: "auto", Schedule: Schedule{From: "23:00", Until: "05:00", WakeTime: "08:00", Days: "12345", Idle: 30, Interval: 5}}
	hold := Change{Action: "hold", Enable: true}
	wol := Change{Action: "wol", ID: "eth0", Enable: true}
	r := Request{Revision: "a", Changes: []Change{auto, hold, wol}}
	if !s.accepts(r) {
		t.Fatal("valid combined policy")
	}
	r.Revision = "b"
	if s.accepts(r) {
		t.Fatal("stale policy")
	}
	for _, changes := range [][]Change{nil, {auto, hold, hold}, {wol, auto}, {hold}, {wol, wol}, {{Action: "auto"}}, {{Action: "wol", ID: "eth1", Enable: true}}, {{Action: "idle"}}} {
		if s.accepts(Request{Revision: "a", Changes: changes}) {
			t.Fatal(changes)
		}
	}
	next := s
	next.Auto = true
	next.Schedule = auto.Schedule
	if !s.matchesChange(next, auto) {
		t.Fatal("readback")
	}
	next.Hold = true
	if s.matchesChange(next, auto) {
		t.Fatal("unexpected hold change")
	}
}
