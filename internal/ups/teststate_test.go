package ups

import "testing"

func TestShortTest(t *testing.T) {
	for _, c := range []struct {
		value              string
		seen, done, failed bool
	}{
		{"Done and passed", false, false, false}, {"In progress", false, false, false}, {"", true, false, false}, {"Done and passed", true, true, false}, {"Failed", false, true, true}, {"unknown", true, false, false},
	} {
		done, err := testResult("Done and passed", c.seen, map[string]string{"ups.test.result": c.value})
		if done != c.done || (err != nil) != c.failed {
			t.Fatal(c)
		}
	}
	if done, _ := testResult("", false, map[string]string{"ups.test.result": "Done and passed"}); done {
		t.Fatal("missing baseline")
	}
	if !testingBattery(map[string]string{"ups.status": "OL CAL"}) {
		t.Fatal("external test")
	}
}
