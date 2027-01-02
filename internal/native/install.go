package native

import (
	"context"
	"errors"
	"log"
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
	{"storage", []string{"smartmontools", "fdisk", "xfsprogs", "e2fsprogs", "mergerfs", "hd-idle"}},
	{"shares", []string{"samba", "wsdd2", "rsync"}},
	{"docker", []string{"docker-ce", "docker-ce-cli", "containerd.io", "docker-compose-plugin"}},
	{"power", []string{"nut-server", "nut-client", "ethtool", "iputils-ping"}},
}

type Installation struct {
	Running      bool
	Group        string
	Index, Total int
	Error        string
}

type Status struct {
	Installation     Installation
	Groups           []Group
	Installed        map[string]bool
	Features         map[string][]string
	DockerSource     bool
	DockerRepository string
}
type Selection struct {
	Packages         []string
	DockerSource     bool
	DockerRepository string
}

func Components(ctx context.Context) (Status, error) {
	data, err := exec.CommandContext(ctx, "/usr/bin/dpkg-query", "-W", "-f=${Package} ${db:Status-Status}\\n").Output()
	if err != nil || len(data) == 0 {
		return Status{}, errors.New("组件状态无效")
	}
	s := catalog(string(data))
	s.DockerRepository = OS().Repository()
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
			if !strings.HasPrefix(strings.TrimSpace(line), "#") && strings.Contains(line, "download.docker.com/linux/") {
				s.DockerSource = true
			}
		}
	}
	return s, nil
}

func catalog(data string) Status {
	s := Status{Groups: groups, Installed: map[string]bool{}, Features: map[string][]string{
		"samba": {"samba", "wsdd2"}, "transfer": {"rsync"},
		"xfs": {"fdisk", "xfsprogs"}, "ext4": {"fdisk", "e2fsprogs"}, "pool": {"mergerfs"}, "health": {"smartmontools"},
		"nut": {"nut-server", "nut-client"}, "idle": {"hd-idle"}, "wol": {"ethtool"}, "ping": {"iputils-ping"},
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

func (s Status) Allows(r Selection) bool {
	if len(r.Packages) == 0 || r.DockerSource != s.DockerSource {
		return false
	}
	for i, p := range r.Packages {
		if !s.DockerSource && slices.Contains(s.Features["docker"], p) && (s.DockerRepository == "" || r.DockerRepository != s.DockerRepository) {
			return false
		}
		installed, ok := s.Installed[p]
		if !ok || installed || slices.Contains(groups[0].Packages, p) || slices.Contains(r.Packages[:i], p) {
			return false
		}
	}
	return true
}

func InstallGroups(packages []string) []Group {
	var selected []Group
	for _, group := range groups[1:] {
		g := Group{ID: group.ID}
		for _, p := range group.Packages {
			if slices.Contains(packages, p) {
				g.Packages = append(g.Packages, p)
			}
		}
		if len(g.Packages) > 0 {
			selected = append(selected, g)
		}
	}
	return selected
}

func Install(ctx context.Context, packages []string, report func(Installation)) error {
	selected := InstallGroups(packages)
	for i := 0; i <= len(selected); i++ {
		args := []string{"update"}
		stage := "update"
		if i > 0 {
			g := selected[i-1]
			stage = g.ID
			args = append([]string{"--no-remove", "-y", "install"}, g.Packages...)
		}
		report(Installation{Running: true, Group: stage, Index: i, Total: len(selected)})
		unit := "barenas-apt.service"
		base := []string{"--quiet", "--unit=" + unit, "--property=RuntimeMaxSec=600", "--collect", "--wait", "--setenv=DEBIAN_FRONTEND=noninteractive", "/usr/bin/apt-get"}
		if err := exec.CommandContext(ctx, "/usr/bin/systemd-run", append(base, args...)...).Run(); err != nil {
			log.Printf("%s stage=%s: %v", unit, stage, err)
			if ctx.Err() != nil {
				stop, cancel := Rollback()
				defer cancel()
				if !Systemctl(stop, "stop", unit) {
					log.Print("check barenas-apt.service before retrying")
				}
			}
			if i == 0 {
				return errors.New("APT 更新失败，请检查 barenas-apt.service 日志")
			}
			return errors.New("APT 安装失败或需要移除软件包，请检查 barenas-apt.service 日志")
		}
	}
	return nil
}
