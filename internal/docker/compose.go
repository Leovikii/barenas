package docker

import (
	"barenas/internal/native"
	"barenas/internal/storage"
	templates "barenas/templates/docker"
	"context"
	"encoding/json"
	"errors"
	"os/exec"
	"regexp"
	"slices"
	"strings"
	"time"
)

const root = "/opt/docker/"

var segment = regexp.MustCompile(`^[\pL\pN_][\pL\pN_ .-]*$`)
var invalid = errors.New("预设无效")
var badPath = errors.New("挂载目录不可用，请核对磁盘、目录及 create_host_path: false")
var names = []string{"dockge", "qbittorrent", "peerbanhelper", "openlist"}

func IsPreset(name string) bool { return slices.Contains(names, name) }

var zoneID = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_+/-]*$`)

func preset(r Request, targets []storage.Target, zone string) (string, error) {
	if !zoneID.MatchString(zone) || zone == "Local" {
		return "", invalid
	}
	if _, err := time.LoadLocation(zone); err != nil {
		return "", invalid
	}
	if r.Subpath != "" && r.Disk == "" || !IsPreset(r.Template) || r.Template != "qbittorrent" && (r.Cache != "" || r.Disk != "" && r.Template != "openlist") {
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
	y := strings.Replace(string(data), "${TZ:?Select the NAS time zone}", zone, 1)
	location := r.Disk
	if r.Subpath != "" {
		if !native.ValidSubpath(r.Subpath) {
			return "", badPath
		}
		for _, part := range strings.Split(r.Subpath, "/") {
			if !segment.MatchString(part) || part == "lost+found" {
				return "", badPath
			}
		}
		location += "/" + r.Subpath
	}
	switch r.Template {
	case "qbittorrent":
		if r.Disk == "" {
			return "", badPath
		}
		if r.Cache != "" {
			temp := r.Cache + "/qbittorrent/incomplete"
			if strings.HasPrefix(temp+"/", location+"/") || strings.HasPrefix(location+"/", temp+"/") {
				return "", errors.New("下载缓存与完成目录不能重叠")
			}
		}
		y = strings.Replace(y, "${DOWNLOADS_PATH:?Select a mounted download directory}", location, 1)
		if r.Cache != "" {
			y = strings.Replace(y, "./incomplete", r.Cache+"/qbittorrent/incomplete", 1)
		}
	case "openlist":
		if r.Disk != "" {
			y += `      - type: bind
        source: ` + location + `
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
	out, err := cmd.Output()
	if err != nil && args[0] == "up" {
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			return nil, diagnosis(string(exit.Stderr))
		}
		return nil, diagnosis("")
	}
	return out, err
}

// Only return fixed summaries. Compose stderr may contain registry credentials and signed URLs.
func diagnosis(stderr string) error {
	s := strings.ToLower(stderr)
	for _, d := range []struct{ match, reason string }{
		{"port is already allocated", "容器启动失败，端口已占用"},
		{"address already in use", "容器启动失败，端口已占用"},
		{"pull access denied", "镜像拉取失败，请检查镜像访问权限"},
		{"manifest unknown", "镜像拉取失败，请检查镜像标签"},
		{"failed to resolve reference", "镜像拉取失败，请检查仓库和网络"},
		{"failed to create task", "容器启动失败，请检查 Docker 日志"},
		{"failed to create container", "容器创建失败，请检查 Docker 日志"},
		{"failed to pull", "镜像拉取失败，请检查 Docker 日志"},
	} {
		if strings.Contains(s, d.match) {
			return errors.New(d.reason)
		}
	}
	return errors.New("Compose 部署失败，原因未确认，请查看日志")
}
func (p project) validate(ctx context.Context, targets []storage.Target, own *Item) ([]string, error) {
	var model struct {
		Services map[string]struct {
			Image       string
			NetworkMode string `json:"network_mode"`
			Networks    map[string]any
			Volumes     []struct{ Source, Target string }
			Ports       []struct{ Published, Protocol string }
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
	if hostPorts[p.name] != "" {
		port := webPort(p.name)
		if port == "" {
			return nil, errors.New("无法确认 WebUI 端口，请检查应用配置")
		}
		if service.NetworkMode != "host" || len(service.Ports)+len(service.Networks) != 0 {
			return nil, invalid
		}
		if portBusy(port, "tcp") && (own == nil || own.State != "running" || !(ownsPort(own.Ports, port, "tcp") || own.hostListener(ctx, port, inspect(ctx, []Item{*own})[own.id]))) {
			return nil, errors.New("预设端口已占用")
		}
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
		if base, rel := anchor(v.Source, root+p.name, targets); base == "" || rel == "" && (v.Target != "/storage" || p.name != "qbittorrent" && p.name != "openlist") {
			return nil, badPath
		}
		paths = append(paths, v.Source)
	}
	return paths, nil
}
func (r Request) MountResources() ([]string, error) {
	keys, err := storage.Resources(storage.Target{Path: r.Disk}, storage.Target{Path: r.Cache})
	if err != nil {
		return nil, badPath
	}
	return keys, nil
}
