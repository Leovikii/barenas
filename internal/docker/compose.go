package docker

import (
	"barenas/internal/storage"
	templates "barenas/templates/docker"
	"context"
	"encoding/json"
	"errors"
	"os/exec"
	"regexp"
	"slices"
	"strings"
)

const root = "/opt/docker/"

var segment = regexp.MustCompile(`^[\pL\pN_][\pL\pN_ .-]*$`)
var invalid = errors.New("预设无效")
var badPath = errors.New("挂载目录不可用，请核对磁盘、目录及 create_host_path: false")
var names = []string{"dockge", "qbittorrent", "peerbanhelper", "openlist"}

func preset(r Request, targets []storage.Target) (string, error) {
	if r.Subpath != "" && r.Template != "qbittorrent" || !slices.Contains(names, r.Template) || r.Template != "qbittorrent" && (r.Cache != "" || r.Disk != "" && r.Template != "openlist") {
		return "", invalid
	}
	for _, path := range []string{r.Disk, r.Cache} {
		if path != "" && !slices.ContainsFunc(targets, func(t storage.Target) bool { return t.Path == path }) {
			return "", badPath
		}
	}
	data, err := templates.Files.ReadFile(r.Template + "/compose.yml")
	if err != nil {
		return "", invalid
	}
	y := string(data)
	switch r.Template {
	case "qbittorrent":
		if r.Disk == "" {
			return "", badPath
		}
		download := r.Disk
		if r.Subpath != "" {
			for _, part := range strings.Split(r.Subpath, "/") {
				if !segment.MatchString(part) || strings.TrimSpace(part) != part || part == "lost+found" {
					return "", badPath
				}
			}
			download += "/" + r.Subpath
		}
		if r.Cache != "" {
			temp := r.Cache + "/qbittorrent/incomplete"
			if strings.HasPrefix(temp+"/", download+"/") || strings.HasPrefix(download+"/", temp+"/") {
				return "", errors.New("下载缓存与完成目录不能重叠")
			}
		}
		y = strings.Replace(y, "${DOWNLOADS_PATH:?Select a mounted download directory}", download, 1)
		if r.Cache != "" {
			y = strings.Replace(y, "./incomplete", r.Cache+"/qbittorrent/incomplete", 1)
		}
	case "openlist":
		if r.Disk != "" {
			y += `      - type: bind
        source: ` + r.Disk + `/openlist/storage
        target: /storage
        bind:
          create_host_path: false
`
		}
	}
	return y, nil
}

type project struct{ name, yaml string }

func (p project) run(ctx context.Context, args ...string) ([]byte, error) {
	file := "-"
	if args[0] == "up" || args[0] == "exec" {
		if actual, _, ok := current(p.name); !ok || actual != p {
			return nil, conflict
		}
		file = root + p.name + "/compose.yml"
	}
	opts := []string{"compose", "--project-directory", root + p.name, "-p", p.name, "-f", file}
	cmd := exec.CommandContext(ctx, "/usr/bin/docker", append(opts, args...)...)
	if file == "-" {
		cmd.Stdin = strings.NewReader(p.yaml)
	}
	cmd.Env = []string{"PATH=/usr/sbin:/usr/bin:/sbin:/bin", "HOME=/nonexistent", "COMPOSE_DISABLE_ENV_FILE=1"}
	return cmd.Output()
}

func (p project) validate(ctx context.Context, targets []storage.Target, own *Item) ([]string, error) {
	var model struct {
		Services map[string]struct {
			Image   string
			Volumes []struct{ Source, Target string }
			Ports   []struct{ Published, Protocol string }
		}
	}
	out, err := p.run(ctx, "config", "--format", "json")
	if err != nil || json.Unmarshal(out, &model) != nil || len(model.Services) != 1 {
		return nil, invalid
	}
	service := model.Services[p.name]
	if service.Image == "" || len(service.Volumes) == 0 {
		return nil, invalid
	}
	for _, port := range service.Ports {
		if portBusy(port.Published, port.Protocol) && (own == nil || own.State != "running" || !ownsPort(own.Ports, port.Published, port.Protocol)) {
			return nil, errors.New("预设端口已占用")
		}
	}
	var paths []string
	for _, v := range service.Volumes {
		if p.name == "dockge" && v.Source == v.Target && (v.Source == "/var/run/docker.sock" || v.Source == "/opt/docker") {
			continue
		}
		if base, rel := anchor(v.Source, root+p.name, targets); base == "" || rel == "" && (p.name != "qbittorrent" || v.Target != "/storage") {
			return nil, badPath
		}
		paths = append(paths, v.Source)
	}
	return paths, nil
}
