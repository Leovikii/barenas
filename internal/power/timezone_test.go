package power

import "testing"

func TestAllowedZone(t *testing.T) {
	zones := []string{"Etc/GMT+5", "Asia/Shanghai", "UTC", "America/Argentina/Buenos_Aires"}
	for _, name := range zones {
		if !allowedZone(name, zones) {
			t.Fatal(name)
		}
	}
	for _, name := range []string{"", ".", "/etc/passwd", "../UTC", "Asia/../UTC", "--help", "UTC\n", "UTC;id", "Asia//Shanghai", "Unknown/City"} {
		if allowedZone(name, zones) {
			t.Fatal(name)
		}
	}
}
