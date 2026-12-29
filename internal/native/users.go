package native

import (
	"io/fs"
	"os"
	"strings"
	"unicode"
)

func UsersGroup() bool {
	data, err := os.ReadFile("/etc/group")
	if err != nil {
		return false
	}
	for _, line := range strings.Split(string(data), "\n") {
		f := strings.Split(line, ":")
		if len(f) == 4 && f[0] == "users" {
			return f[2] == "100"
		}
	}
	return false
}

func ValidSubpath(path string) bool {
	if path == "" {
		return true
	}
	if !fs.ValidPath(path) || path == "." || strings.ContainsAny(path, "\\%") || strings.IndexFunc(path, unicode.IsControl) >= 0 {
		return false
	}
	for _, part := range strings.Split(path, "/") {
		if strings.TrimSpace(part) != part {
			return false
		}
	}
	return true
}
