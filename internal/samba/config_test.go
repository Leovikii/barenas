package samba

import (
	"slices"
	"strings"
	"testing"
)

func TestNativeConfig(t *testing.T) {
	source := "UUID=11111111-1111-1111-1111-111111111111"
	share := Share{"media", "/srv/data", source, []string{"reader"}, []string{"writer"}, true}
	if err := share.validate([]string{"reader", "writer"}); err != nil {
		t.Fatal(err)
	}
	before := "[global]\n    server string = test\n[local]\n    path = /opt\n"
	data := compose(before, []Share{share})
	base, shares, err := parse(data)
	if err != nil || base != before || len(shares) != 1 || !slices.Equal(shares[0].Readers, share.Readers) || !slices.Equal(shares[0].Writers, share.Writers) || !strings.Contains(data, "root preexec close = yes") || !shares[0].Guest {
		t.Fatal(data, shares, err)
	}
	if _, _, err = parse(strings.Replace(data, "read only = yes", "read only = no", 1)); err == nil {
		t.Fatal("unsupported external change")
	}
	if err = share.validate([]string{"writer"}); err == nil {
		t.Fatal("unknown user")
	}
	for _, bad := range []string{"root", "../outside", "bad\n[section]", "@group", "-flag", "%U"} {
		share.Name = bad
		if share.validate([]string{"reader", "writer"}) == nil {
			t.Fatal(bad)
		}
	}
	guest := Share{Name: "public", Path: "/srv/pool", Source: "pool", Guest: true}
	_, parsed, err := parse(render([]Share{guest}))
	if err != nil || len(parsed) != 1 {
		t.Fatal(parsed, err)
	}
}
func TestManagedUsers(t *testing.T) {
	users := `bnsfiles:x:900:911::/nonexistent:/usr/sbin/nologin
writer:x:901:911::/nonexistent:/usr/sbin/nologin
other:x:902:913::/nonexistent:/usr/sbin/nologin
shell:x:903:911::/home/shell:/bin/bash`
	if got := managedUsers("bnsfiles:x:911:", users); len(got) != 2 || got["writer"].uid != 901 {
		t.Fatal(got)
	}
	if len(managedUsers("users:x:911:", users)) != 0 {
		t.Fatal("unrelated local accounts")
	}
}
