package storage

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"strings"
)

type Target struct {
	Path   string `json:"path"`
	Source string `json:"source"`
}

func Targets(ctx context.Context) ([]Target, error) {
	data, err := os.ReadFile("/etc/fstab")
	if err != nil {
		return nil, err
	}
	table := string(data)
	devices, err := Devices(ctx)
	if err != nil {
		return nil, err
	}
	targets := []Target{}
	for _, d := range devices {
		if len(d.Mounts) == 0 {
			continue
		}
		v := Volume{Action: "unmount", Name: d.Name, ID: d.UUID, Size: d.Size, FS: d.FileSystem, Target: d.Mounts[0]}
		if _, err := selectDevice(devices, v); err == nil && mounted(v) && strings.Contains("\n"+table+"\n", "\n"+line(v)+"\n") {
			targets = append(targets, Target{v.Target, "UUID=" + v.ID})
		}
	}
	for _, p := range parsePools(table) {
		if !mounted(Volume{Target: p.Target, FS: "mergerfs"}) {
			continue
		}
		complete := true
		for _, path := range p.Members {
			found := false
			for _, t := range targets {
				if t.Path == path && strings.HasPrefix(t.Source, "UUID=") {
					found = true
					break
				}
			}
			if !found {
				complete = false
				break
			}
		}
		if complete {
			targets = append(targets, Target{p.Target, strings.TrimPrefix(p.Target, "/srv/")})
		}
	}
	return targets, nil
}

// ConfiguredTargets includes offline volumes. Never use it to authorize writes or startup.
func ConfiguredTargets() ([]Target, error) {
	data, err := os.ReadFile("/etc/fstab")
	if err != nil {
		return nil, err
	}
	return configuredTargets(string(data)), nil
}

func configuredTargets(table string) []Target {
	var targets []Target
	for _, row := range strings.Split(table, "\n") {
		f := strings.Fields(row)
		if len(f) != 6 || !mountPoint.MatchString(f[1]) || f[2] != "ext4" && f[2] != "xfs" {
			continue
		}
		v := Volume{ID: strings.TrimPrefix(f[0], "UUID="), Target: f[1], FS: f[2]}
		if uuid.MatchString(v.ID) && line(v) == row {
			targets = append(targets, Target{v.Target, f[0]})
		}
	}
	for _, p := range parsePools(table) {
		targets = append(targets, Target{p.Target, strings.TrimPrefix(p.Target, "/srv/")})
	}
	return targets
}

func checkConsumers(ctx context.Context, target string) error {
	_, engine := os.Stat("/usr/bin/dockerd")
	_, socket := os.Stat("/run/docker.sock")
	if !os.IsNotExist(engine) || !os.IsNotExist(socket) {
		if socket != nil || exec.CommandContext(ctx, "/usr/bin/systemctl", "is-active", "--quiet", "docker.service").Run() != nil {
			return errors.New("无法核对容器挂载，请先启动 Docker")
		}
		ids, err := exec.CommandContext(ctx, "/usr/bin/docker", "ps", "-aq").Output()
		if err != nil {
			return errors.New("无法核对容器挂载")
		}
		if list := strings.Fields(string(ids)); len(list) > 0 {
			args := append([]string{"inspect", "--format", "{{range .Mounts}}{{println .Source}}{{end}}"}, list...)
			data, err := exec.CommandContext(ctx, "/usr/bin/docker", args...).Output()
			if err != nil {
				return errors.New("无法核对容器挂载")
			}
			for _, path := range strings.Split(string(data), "\n") {
				if path == target || strings.HasPrefix(path, target+"/") {
					return errors.New("请先移除相关容器部署")
				}
			}
		}
	}
	if _, err := os.Stat("/etc/samba/smb.conf"); os.IsNotExist(err) {
		return nil
	}
	out, err := exec.CommandContext(ctx, "/usr/bin/testparm", "-s").Output()
	if err != nil {
		return errors.New("无法核对 Samba 共享，已停止")
	}
	for _, row := range strings.Split(string(out), "\n") {
		key, path, _ := strings.Cut(row, "=")
		path = strings.TrimSpace(path)
		if strings.TrimSpace(key) == "path" && (path == target || strings.HasPrefix(path, target+"/")) {
			return errors.New("请先解除文件共享")
		}
	}
	return nil
}
