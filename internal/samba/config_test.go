package samba

import (
	"barenas/internal/native"
	"os"
	"slices"
	"strings"
	"testing"
)

func TestNativeConfig(t *testing.T) {
	source := "UUID=11111111-1111-1111-1111-111111111111"
	share := Share{"media", "/srv/data", "", source, []string{"reader"}, []string{"writer"}, true}
	if err := share.validate([]string{"reader", "writer"}); err != nil {
		t.Fatal(err)
	}
	before := "[global]\n    server string = test\n[local]\n    path = /opt\n"
	data := compose(before, []Share{share})
	if strings.Count(data, tuning) != 1 {
		t.Fatal(data)
	}
	base, shares, err := parse(data)
	if err != nil || base != before || len(shares) != 1 || !slices.Equal(shares[0].Readers, share.Readers) || !slices.Equal(shares[0].Writers, share.Writers) || !strings.Contains(data, "root preexec close = yes") || !shares[0].Guest {
		t.Fatal(data, shares, err)
	}
	if _, _, e := parse(before + render(shares)); e == nil {
		t.Fatal("missing socket options")
	}
	external := "[global]\n socket options = SO_KEEPALIVE\n"
	if _, _, err := parse(compose(external, shares)); err != nil || strings.Contains(compose(external, shares), tuning) {
		t.Fatal("overrode socket options")
	}
	if _, _, err = parse(strings.Replace(data, "read only = yes", "read only = no", 1)); err == nil {
		t.Fatal("unsupported external change")
	}
	if err = share.validate([]string{"writer"}); err == nil {
		t.Fatal("unknown user")
	}
	for _, bad := range []string{"GLOBAL", "Homes", "printers", "../outside", "bad\n[section]", "@group", "-flag", "%U"} {
		share.Name = bad
		if share.validate([]string{"reader", "writer"}) == nil {
			t.Fatal(bad)
		}
	}
	guest := Share{Name: "public", Path: "/srv/pool", Source: "pool", Guest: true}
	_, parsed, err := parse(compose("", []Share{guest}))
	if err != nil || len(parsed) != 1 {
		t.Fatal(parsed, err)
	}
}

func TestRejectInvalidPassword(t *testing.T) {
	for _, password := range []string{"1234567", "1234 5678", "12345678\n", "1234567汉", strings.Repeat("x", 129)} {
		r := Request{Action: "password", User: "alice", Password: password}
		if err := account(t.Context(), State{Users: []string{"alice"}}, r); err == nil || !strings.Contains(err.Error(), "128") {
			t.Fatalf("invalid password accepted or wrong error: %v", err)
		}
	}
}
func TestAccounts(t *testing.T) {
	for _, name := range []string{"a-b", "_writer"} {
		if !validUser(name) {
			t.Fatal(name)
		}
	}
	for _, name := range []string{"root", "nobody", "barenas", "8", "-option", "Writer"} {
		if validUser(name) {
			t.Fatal(name)
		}
	}
	for _, uid := range []int{0, 999, 1000, 65533, 65534} {
		if ordinary(uid) != (uid == 1000 || uid == 65533) {
			t.Fatal(uid)
		}
	}
}
func TestSharePaths(t *testing.T) {
	for _, name := range []string{"8", "Media", "4T-Disk"} {
		for _, sub := range []string{"", "photos/2026", "备份"} {
			s := Share{Name: name, Path: "/srv/data", Source: "data", Subpath: sub, Guest: true}
			data := compose("", []Share{s})
			_, got, err := parse(data)
			if err != nil || len(got) != 1 || got[0].Subpath != sub || got[0].Path != s.Path {
				t.Fatal(data, err)
			}
			for _, key := range []string{"force group = +users", "force create mode = 0060", "force directory mode = 0070", "-M /srv/data -S data"} {
				if !strings.Contains(data, key) {
					t.Fatal(key)
				}
			}
		}
	}
	for _, bad := range []string{".", "..", "/a", "a/../b", "a//b", "a/", "%U", "x\npath = x", "a\\b"} {
		if native.ValidSubpath(bad) {
			t.Fatal(bad)
		}
	}
	path := t.TempDir()
	if err := os.Symlink(t.TempDir(), path+"/link"); err != nil {
		t.Fatal(err)
	}
	dir, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer dir.Close()
	if subdirectory(dir, "link/photos") == nil {
		t.Fatal("symlink followed")
	}
}
