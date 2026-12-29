package power

import "testing"

func TestSystemActions(t *testing.T) {
	for _, action := range []string{"suspend", "poweroff", "reboot"} {
		if !SystemAction(action) {
			t.Fatal(action)
		}
	}
	for _, action := range []string{"halt", "sleep", "reboot --force", ""} {
		if SystemAction(action) || System(t.Context(), action, func() error { t.Fatal("unexpected acknowledgement"); return nil }) == "" {
			t.Fatal(action)
		}
	}
}
