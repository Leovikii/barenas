package native

import (
	"slices"
	"testing"
)

func TestIdleGroup(t *testing.T) {
	for _, g := range groups {
		if slices.Contains(g.Packages, "hd-idle") != (g.ID == "storage") {
			t.Fatal(g)
		}
	}
}

func TestShareFeatures(t *testing.T) {
	f := catalog("").Features
	if !slices.Equal(f["shares"], []string{"samba", "wsdd2", "rsync"}) || !slices.Equal(f["samba"], []string{"samba", "wsdd2"}) || !slices.Equal(f["transfer"], []string{"rsync"}) {
		t.Fatal(f)
	}
}

func TestSelection(t *testing.T) {
	s := catalog("samba installed\nwsdd2 config-files\nfdisk installed\n")
	if !s.Allows(Selection{Packages: []string{"wsdd2", "xfsprogs"}}) {
		t.Fatal("partial groups")
	}
	for _, r := range []Selection{
		{Packages: []string{"samba", "wsdd2"}},
		{Packages: []string{"wsdd2", "wsdd2"}},
		{Packages: groups[0].Packages},
		{Packages: []string{"wsdd2"}, DockerSource: true},
		{Packages: []string{"--force"}},
		{},
	} {
		if s.Allows(r) {
			t.Fatalf("accepted %v", r)
		}
	}
}
func TestTransitions(t *testing.T) {
	if !IdleDisabled("# defaults\nSTART_HD_IDLE=false") || IdleDisabled("#START_HD_IDLE=false\nSTART_HD_IDLE=true") {
		t.Fatal("disabled disk standby")
	}
	for _, state := range []string{"activating", "deactivating", "reloading", "failed", "unknown"} {
		_, failed := serviceState(state)
		if failed != (state == "failed" || state == "unknown") {
			t.Fatal(state)
		}
	}
}

func TestInstallOrder(t *testing.T) {
	selected := InstallGroups([]string{"nut-client", "docker-ce", "wsdd2", "smartmontools", "nut-server"})
	if len(selected) != 4 || selected[0].ID != "storage" || selected[1].ID != "shares" || selected[2].ID != "docker" || selected[3].ID != "power" || !slices.Equal(selected[3].Packages, []string{"nut-server", "nut-client"}) {
		t.Fatal(selected)
	}
}
