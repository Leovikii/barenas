package native

import "testing"

func TestDistribution(t *testing.T) {
	for id, code := range map[string]string{"ubuntu": "noble", "debian": "trixie", "derivative": "noble"} {
		d := distribution("PRETTY_NAME=\"My Server\"\nID=" + id + "\nID_LIKE=debian\nVERSION_CODENAME=" + code + "\n")
		if d.Name != "My Server" || (d.Repository() == "") != (id == "derivative") {
			t.Fatal(d)
		}
	}
	for _, d := range []Distribution{{ID: "debian", Code: "noble"}, {ID: "ubuntu", Code: "trixie"}, {ID: "ubuntu", Code: ""}} {
		if d.Repository() != "" {
			t.Fatal(d)
		}
	}
}
