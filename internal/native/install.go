package native

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
)

type Group struct {
	ID       string
	Packages []string
}

var groups = []Group{
	{"base", []string{"barenas", "systemd", "init-system-helpers", "util-linux"}},
	{"storage", []string{"smartmontools", "fdisk", "xfsprogs", "e2fsprogs", "mergerfs"}},
	{"shares", []string{"samba", "wsdd2"}},
	{"docker", []string{"docker-ce", "docker-ce-cli", "containerd.io", "docker-compose-plugin"}},
	{"power", []string{"hd-idle", "ethtool", "nut-server", "nut-client", "iputils-ping"}},
}

type Status struct {
	Groups       []Group
	Installed    map[string]bool
	Features     map[string][]string
	DockerSource bool
}
type Selection struct {
	Features, Packages []string
	DockerSource       bool
}

func Components(ctx context.Context) (Status, error) {
	data, err := exec.CommandContext(ctx, "/usr/bin/dpkg-query", "-W", "-f=${Package} ${db:Status-Status}\\n").Output()
	if err != nil || len(data) == 0 {
		return Status{}, errors.New("组件状态无效")
	}
	s := catalog(string(data))
	if !s.Installed["systemd"] || !s.Installed["util-linux"] {
		return Status{}, errors.New("组件状态无效")
	}
	files, _ := filepath.Glob("/etc/apt/sources.list.d/*")
	for _, file := range append(files, "/etc/apt/sources.list") {
		if !strings.HasSuffix(file, ".sources") && !strings.HasSuffix(file, ".list") {
			continue
		}
		b, _ := os.ReadFile(file)
		for line := range strings.Lines(string(b)) {
			if !strings.HasPrefix(strings.TrimSpace(line), "#") && strings.Contains(line, "https://download.docker.com/linux/debian") {
				s.DockerSource = true
			}
		}
	}
	return s, nil
}

func catalog(data string) Status {
	s := Status{Groups: groups, Installed: map[string]bool{}, Features: map[string][]string{
		"xfs": {"fdisk", "xfsprogs"}, "ext4": {"fdisk", "e2fsprogs"}, "pool": {"mergerfs"}, "health": {"smartmontools"},
		"nut": {"nut-server", "nut-client"}, "samba": {"samba"}, "discovery": {"samba", "wsdd2"}, "idle": {"hd-idle"}, "wol": {"ethtool"}, "ping": {"iputils-ping"},
	}}
	for _, g := range groups {
		if g.ID != "base" {
			s.Features[g.ID] = g.Packages
		}
		for _, p := range g.Packages {
			s.Installed[p] = false
		}
	}
	for line := range strings.Lines(data) {
		name, state, _ := strings.Cut(strings.TrimSpace(line), " ")
		if _, ok := s.Installed[name]; ok && state == "installed" {
			s.Installed[name] = true
		}
	}
	return s
}

func (s Status) Matches(r Selection) bool {
	var missing []string
	for _, id := range r.Features {
		list, ok := s.Features[id]
		if !ok || !slices.ContainsFunc(list, func(p string) bool { return !s.Installed[p] }) {
			return false
		}
		for _, p := range list {
			if !s.Installed[p] && !slices.Contains(missing, p) {
				missing = append(missing, p)
			}
		}
	}
	return len(missing) > 0 && slices.Equal(missing, r.Packages) && s.DockerSource == r.DockerSource
}

func Install(ctx context.Context, packages []string) bool {
	if len(packages) == 0 {
		return false
	}
	for _, args := range [][]string{{"update"}, append([]string{"--no-upgrade", "--no-remove", "--no-install-recommends", "-y", "install"}, packages...)} {
		base := []string{"--quiet", "--collect", "--wait", "--setenv=DEBIAN_FRONTEND=noninteractive", "/usr/bin/apt-get"}
		if exec.CommandContext(ctx, "/usr/bin/systemd-run", append(base, args...)...).Run() != nil {
			return false
		}
	}
	return true
}
