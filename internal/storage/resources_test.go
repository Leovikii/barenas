package storage

import (
	"slices"
	"testing"
)

func TestResourceIdentity(t *testing.T) {
	id := "11111111-1111-1111-1111-111111111111"
	p := Pool{Target: "/srv/all", Members: []string{"/srv/one"}, Policy: "mfs"}
	table := "UUID=" + id + " /srv/one xfs defaults,nofail,nodev,nosuid 0 0\n" + p.line() + "\n"
	member, e := resources(table, []Target{{Path: "/srv/one", Source: "UUID=" + id}})
	pool, err := resources(table, []Target{{Path: "/srv/all", Source: "all"}})
	if e != nil || err != nil || len(pool) == 0 || !slices.Equal(pool, member) {
		t.Fatal(pool, member, e, err)
	}
	for _, target := range []Target{{Path: "/srv/one", Source: "UUID=replaced"}, {Path: "/srv/unknown"}, {Path: "../"}} {
		if _, e := resources(table, []Target{target}); e == nil {
			t.Fatal(target)
		}
	}
}
