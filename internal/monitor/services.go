package monitor

import (
	"barenas/internal/native"
	"context"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"time"
)

type Volume struct {
	Path string
	Root
}
type Services struct {
	Volumes              []Volume
	Failed               []string
	UPS, Charge          string
	Samba, Docker, Power bool
}

func Capacity(path string) *Root {
	var fs syscall.Statfs_t
	if syscall.Statfs(path, &fs) != nil || fs.Bsize <= 0 || fs.Bfree > fs.Blocks {
		return nil
	}
	return &Root{(fs.Blocks - fs.Bfree) * uint64(fs.Bsize), fs.Bavail * uint64(fs.Bsize)}
}
func mount(line string) string {
	f := strings.Fields(line)
	if len(f) < 3 || !strings.HasPrefix(f[1], "/srv/") || strings.ContainsAny(f[1][5:], "/\\") {
		return ""
	}
	switch f[2] {
	case "ext4", "xfs", "fuse.mergerfs", "mergerfs":
		return f[1]
	}
	return ""
}
func (s *Services) unitStates(output string) {
	for _, unit := range strings.Split(strings.TrimSpace(output), "\n\n") {
		id, state, _ := strings.Cut(unit, "\n")
		if state != "ActiveState=active" {
			continue
		}
		switch id {
		case "Id=smbd.service":
			s.Samba = true
		case "Id=docker.service":
			s.Docker = true
		case "Id=barenas-auto.timer":
			s.Power = true
		}
	}
}

func Summary(ctx context.Context) Services {
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	s := Services{Volumes: []Volume{}, Failed: []string{}}
	for _, line := range strings.Split(read("/proc/self/mounts"), "\n") {
		path := mount(line)
		if path != "" {
			if c := Capacity(path); c != nil {
				s.Volumes = append(s.Volumes, Volume{path, *c})
			}
		}
	}
	if _, e := os.Stat("/run/systemd/system"); e == nil {
		if states, err := exec.CommandContext(ctx, "/usr/bin/systemctl", "show", "--no-pager", "--property=Id,ActiveState", "smbd.service", "docker.service", "barenas-auto.timer").Output(); err == nil {
			s.unitStates(string(states))
		}
		b, e := exec.CommandContext(ctx, "/usr/bin/systemctl", "list-units", "--type=service", "--failed", "--no-legend", "--plain", "--no-pager").Output()
		if e == nil {
			for _, line := range strings.Split(string(b), "\n") {
				if f := strings.Fields(line); len(f) > 0 && strings.HasSuffix(f[0], ".service") {
					if f[0] == "hd-idle.service" && native.IdleDisabled(read("/etc/default/hd-idle")) {
						continue
					}
					s.Failed = append(s.Failed, strings.TrimSuffix(f[0], ".service"))
				}
			}
		}
	}
	if _, e := os.Stat("/usr/bin/upsc"); e != nil {
		return s
	}
	list, e := exec.CommandContext(ctx, "/usr/bin/upsc", "-l", "127.0.0.1").Output()
	if e != nil || len(strings.Fields(string(list))) != 1 {
		return s
	}
	name := strings.TrimSpace(string(list))
	if strings.HasPrefix(name, "-") || strings.ContainsAny(name, "@:/") {
		return s
	}
	b, e := exec.CommandContext(ctx, "/usr/bin/upsc", name+"@127.0.0.1").Output()
	if e != nil {
		return s
	}
	for _, row := range strings.Split(string(b), "\n") {
		k, v, _ := strings.Cut(row, ": ")
		switch k {
		case "ups.status":
			s.UPS = v
			s.Power = s.Power || v != ""
		case "battery.charge":
			s.Charge = v
		}
	}
	return s
}
