package storage

import (
	"barenas/internal/native"
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"strings"
)

type Target struct {
	Path   string `json:"path"`
	Source string `json:"source"`
}

func Targets(ctx context.Context) ([]Target, error) { return targets(ctx, false) }
func targets(ctx context.Context, files bool) ([]Target, error) {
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
		if len(d.Mounts) == 0 || files && !dataDevice(d, devices) {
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

type Block struct {
	Code string `json:"code"`
	Name string `json:"name"`
	Path string `json:"path"`
}

func consumers(ctx context.Context, target string) []Block {
	var blocks []Block
	_, engine := os.Stat("/usr/bin/dockerd")
	_, socket := os.Stat("/run/docker.sock")
	if !os.IsNotExist(engine) || !os.IsNotExist(socket) {
		if socket != nil || !native.Systemctl(ctx, "is-active", "--quiet", "docker.service") {
			blocks = append(blocks, Block{Code: "engine"})
		} else {
			ids, err := exec.CommandContext(ctx, "/usr/bin/docker", "ps", "-aq").Output()
			if list := strings.Fields(string(ids)); err == nil && len(list) > 0 {
				args := append([]string{"inspect", "--type", "container", "--format", `{{range .Mounts}}[{{json $.Name}},{{json .Source}}]{{println}}{{end}}`}, list...)
				var data []byte
				data, err = exec.CommandContext(ctx, "/usr/bin/docker", args...).Output()
				if err == nil {
					for _, row := range strings.Split(string(data), "\n") {
						if row == "" {
							continue
						}
						var pair [2]string
						if err = json.Unmarshal([]byte(row), &pair); err != nil {
							break
						}
						if under(pair[1], target) {
							blocks = append(blocks, Block{"container", strings.TrimPrefix(pair[0], "/"), pair[1]})
						}
					}
				}
			}
			if err != nil {
				blocks = append(blocks, Block{Code: "docker"})
			}
		}
	}
	if _, err := os.Stat("/usr/sbin/smbd"); !os.IsNotExist(err) {
		out, err := exec.CommandContext(ctx, "/usr/bin/testparm", "-s").Output()
		if err != nil {
			return append(blocks, Block{Code: "samba"})
		}
		blocks = append(blocks, shareBlocks(string(out), target)...)
	}
	return blocks
}
func under(path, target string) bool { return path == target || strings.HasPrefix(path, target+"/") }
func shareBlocks(config, target string) []Block {
	var blocks []Block
	var share string
	for _, row := range strings.Split(config, "\n") {
		row = strings.TrimSpace(row)
		if strings.HasPrefix(row, "[") && strings.HasSuffix(row, "]") {
			share = row[1 : len(row)-1]
			continue
		}
		key, path, _ := strings.Cut(row, "=")
		path = strings.TrimSpace(path)
		if strings.TrimSpace(key) == "path" && under(path, target) {
			blocks = append(blocks, Block{"share", share, path})
		}
	}
	return blocks
}
