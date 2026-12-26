package native

import (
	"strings"
	"testing"
)

func TestSelection(t *testing.T) {
	s := catalog("samba installed\nwsdd2 config-files\nfdisk installed\n")
	if !s.Matches(Selection{Features: []string{"shares", "discovery", "xfs"}, Packages: []string{"wsdd2", "xfsprogs"}}) {
		t.Fatal("partial groups")
	}
	for _, r := range []Selection{
		{Features: []string{"shares"}, Packages: []string{"samba", "wsdd2"}},
		{Features: []string{"unknown"}, Packages: []string{"wsdd2"}},
		{Features: []string{"base"}, Packages: groups[0].Packages},
		{Features: []string{"shares"}, Packages: []string{"wsdd2"}, DockerSource: true},
		{Features: []string{"xfs"}, Packages: []string{"--force"}},
		{Features: []string{"samba"}},
	} {
		if s.Matches(r) {
			t.Fatalf("accepted %v", r)
		}
	}
}
func TestDiff(t *testing.T) {
	var c Changes
	c.Diff("file", "secret\nold\n", "secret\nnew\n")
	c.Diff("same", "one", "one")
	if len(c.Files) != 1 || c.Files[0].Added != "new\n" || c.Files[0].Removed != "old\n" || strings.Contains(c.Files[0].Removed, "secret") {
		t.Fatal(c)
	}
}
