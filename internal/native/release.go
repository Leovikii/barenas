package native

import (
	"os"
	"strconv"
	"strings"
)

type Distribution struct{ Name, ID, Code string }

func OS() Distribution {
	data, _ := os.ReadFile("/etc/os-release")
	return distribution(string(data))
}
func distribution(data string) Distribution {
	d := Distribution{Name: "Linux"}
	for line := range strings.Lines(data) {
		k, v, ok := strings.Cut(strings.TrimSpace(line), "=")
		if !ok {
			continue
		}
		if u, e := strconv.Unquote(v); e == nil {
			v = u
		} else {
			v = strings.Trim(v, "'")
		}
		switch k {
		case "PRETTY_NAME":
			if v != "" {
				d.Name = v
			}
		case "ID":
			d.ID = v
		case "VERSION_CODENAME":
			d.Code = v
		}
	}
	return d
}
func (d Distribution) Repository() string {
	switch d.ID + "/" + d.Code {
	case "debian/trixie", "debian/bookworm", "ubuntu/noble", "ubuntu/resolute", "ubuntu/jammy":
		return "https://download.docker.com/linux/" + d.ID + " " + d.Code
	}
	return ""
}
