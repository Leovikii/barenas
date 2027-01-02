package docker

import (
	"barenas/internal/monitor"
	"barenas/internal/native"
	"barenas/internal/power"
	"barenas/internal/storage"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
)

type Request struct {
	Action, Template, Disk, Cache, Revision, Subpath string
	Credentials                                      *Credentials
}
type Item struct {
	Name, State, Ports         string
	project, service, file, id string
	HostPort                   string `json:",omitempty"`
	App                        string `json:",omitempty"`
}
type State struct {
	Blocks                                []storage.Block
	Stage                                 string `json:",omitempty"`
	Installed, Running, Failed, ListError bool
	Containers                            []Item
	Presets                               map[string]string
	Settings                              map[string]Settings
	Targets                               []storage.Target
	Space                                 map[string]uint64
	Error                                 string
}

//go:embed docker.asc
var key []byte

func portBusy(value, protocol string) bool {
	port, err := strconv.Atoi(value)
	if err != nil || (protocol != "tcp" && protocol != "udp") {
		return true
	}
	// The helper has a private network. Inspect the host's TCP and UDP ports.
	for _, file := range []string{"/proc/1/net/" + protocol, "/proc/1/net/" + protocol + "6"} {
		data, e := os.ReadFile(file)
		if e != nil {
			continue
		}
		for _, line := range strings.Split(string(data), "\n") {
			fields := strings.Fields(line)
			if len(fields) > 3 && (protocol == "udp" || fields[3] == "0A") && strings.HasSuffix(fields[1], fmt.Sprintf(":%04X", port)) {
				return true
			}
		}
	}
	return false
}
func PrepareSource() error {
	fail := errors.New("无法配置 Docker 软件源")
	data, e := os.ReadFile("/etc/os-release")
	if e != nil || !strings.Contains(string(data), "VERSION_CODENAME=trixie") {
		return fail
	}
	return prepareSource("/etc/apt")
}
func prepareSource(dir string) (err error) {
	fail := errors.New("无法配置 Docker 软件源")
	if os.MkdirAll(dir+"/keyrings", 0755) != nil {
		return fail
	}
	for _, file := range []struct {
		path string
		data []byte
	}{
		{"/keyrings/barenas-docker.asc", key},
		{"/sources.list.d/barenas-docker.sources", []byte("Types: deb\nURIs: https://download.docker.com/linux/debian\nSuites: trixie\nComponents: stable\nSigned-By: /etc/apt/keyrings/barenas-docker.asc\n")},
	} {
		path := dir + file.path
		f, e := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
		if os.IsExist(e) {
			old, e := os.ReadFile(path)
			if e != nil || string(old) != string(file.data) {
				return fail
			}
			continue
		}
		if e != nil {
			return fail
		}
		defer func() {
			if err != nil {
				os.Remove(path)
			}
		}()
		_, e = f.Write(file.data)
		if e == nil {
			e = f.Sync()
		}
		if f.Close() != nil || e != nil {
			return fail
		}
	}
	return nil
}
func Handle(ctx context.Context, r Request, progress func(string)) State {
	var s State
	if err := s.handle(ctx, r, progress); err != nil {
		var d *denied
		if errors.As(err, &d) {
			return State{Error: err.Error(), Blocks: d.blocks}
		}
		return State{Error: err.Error()}
	}
	return s
}
func (s *State) handle(ctx context.Context, r Request, progress func(string)) error {
	if !r.ValidCredentials() {
		return invalid
	}
	if r.Action == "list" || r.Action == "presets" {
		_, err := os.Stat("/usr/bin/dockerd")
		_, pluginErr := os.Stat("/usr/libexec/docker/cli-plugins/docker-compose")
		s.Installed = err == nil && pluginErr == nil
		if s.Installed {
			s.Running, s.Failed = native.ServiceState(ctx, "docker.service")
		}
		s.Containers = []Item{}
		if s.Running {
			s.Containers, err = containers(ctx)
			if err != nil {
				s.ListError = true
				s.Containers = []Item{}
			}
		}
		var needed []Item
		for _, c := range s.Containers {
			if (hostPorts[c.project] != "" && c.State == "running" || r.Action == "presets" && (c.project == "openlist" || c.project == "qbittorrent")) && containerStatus(c.project, s.Containers) == "deployed" {
				needed = append(needed, c)
			}
		}
		details := inspect(ctx, needed)
		s.Presets = map[string]string{}
		var hostZone string
		if r.Action == "presets" {
			tz, _ := power.Timezone(ctx)
			hostZone = tz.Zone
		}
		for _, name := range names {
			if r.Action == "list" {
				if containerStatus(name, s.Containers) != "deployed" {
					continue
				}
				s.Presets[name] = "deployed"
			} else {
				s.Presets[name] = status(name, s.Containers)
			}
			if s.Presets[name] == "retry" {
				_, settings, ok := current(name)
				if !ok || settings.Revision == "" {
					s.Presets[name] = "conflict"
					continue
				}
				settings.Retry = true
				if s.Settings == nil {
					s.Settings = map[string]Settings{}
				}
				s.Settings[name] = settings
				continue
			}
			if s.Presets[name] != "deployed" {
				continue
			}
			old, settings, ok := current(name)
			if !ok {
				s.Presets[name] = "conflict"
				continue
			}
			var detail inspection
			for i, c := range s.Containers {
				if c.project == name && c.service == name {
					detail = details[c.id]
					s.Containers[i].App = name
					if strings.Contains(old.yaml, hostMode) {
						s.Containers[i].Ports = ""
						if port := webPort(name); c.State == "running" && c.hostListener(ctx, port, detail) {
							s.Containers[i].HostPort = port
						}
					}
				}
			}
			if r.Action == "presets" && settings.Revision != "" && (name == "qbittorrent" || name == "openlist") && old.matchesMounts(detail) {
				settings.RefreshZone = hostZone != "" && hostZone != settings.zone
				if s.Settings == nil {
					s.Settings = map[string]Settings{}
				}
				s.Settings[name] = settings
			}
		}
		if r.Action == "list" {
			return nil
		}
		s.Targets, err = storage.Targets(ctx)
		s.Space = map[string]uint64{}
		for _, t := range append(slices.Clone(s.Targets), storage.Target{Path: root}) {
			if c := monitor.Capacity(t.Path); c != nil {
				s.Space[t.Path] = c.Available
			}
		}
		return err
	}
	lock, e := storage.Lock()
	if e != nil {
		return e
	}
	defer lock.Close()
	switch r.Action {
	case "enable", "disable":
		on := r.Action == "enable"
		if !native.Systemctl(ctx, r.Action, "--now", "docker.socket", "docker.service") {
			return errors.New("Docker 服务操作失败")
		}
		for _, unit := range []string{"docker.service", "docker.socket"} {
			if running, failed := native.ServiceState(ctx, unit); failed || running != on {
				return errors.New("服务状态未达到预期")
			}
		}
		return nil
	case "deploy", "redeploy":
	default:
		return invalid
	}
	if running, _ := native.ServiceState(ctx, "docker.service"); !running {
		return errors.New("Docker 已停止")
	}
	targets, e := storage.Targets(ctx)
	if e != nil {
		return e
	}
	if !IsPreset(r.Template) {
		return invalid
	}
	if err := checkUser(appUID[r.Template]); err != nil {
		return err
	}
	var y string
	if r.Action == "deploy" && !vacant(r.Template) {
		_, s, ok := current(r.Template)
		if !ok {
			return conflict
		}
		y, e = preset(r, targets, s.zone)
	} else {
		tz, reason := power.Timezone(ctx)
		if reason != "" {
			return errors.New(reason)
		}
		y, e = preset(r, targets, tz.Zone)
	}
	if e != nil {
		return e
	}
	p := project{name: r.Template, yaml: y}
	items, err := containers(ctx)
	if err != nil {
		return err
	}
	if r.Action == "redeploy" {
		return p.redeploy(ctx, r, targets, items, progress)
	}
	state := status(p.name, items)
	if state == "" && r.Template == "qbittorrent" && r.Credentials == nil {
		return errors.New("WebUI 用户名或密码无效")
	}
	if state != "" && (state != "retry" || r.Credentials != nil) {
		return conflict
	}
	paths, e := p.validate(ctx, targets, nil)
	if e != nil {
		return e
	}
	progress(p.name + " — 部署中")
	if state == "retry" {
		old, _, ok := current(p.name)
		if !ok || old != p {
			return conflict
		}
		for _, path := range paths {
			uid := appUID[p.name]
			if path == root+p.name+"/modcache" {
				uid = 0
			}
			if err := checkDirectory(ctx, path, uid, false, root+p.name, targets); err != nil {
				return err
			}
		}
		return p.launch(ctx)
	}
	return p.deploy(ctx, paths, targets, r.Credentials)
}

func status(name string, items []Item) string {
	if state := containerStatus(name, items); state != "" {
		return state
	}
	if !vacant(name) {
		if _, s, ok := current(name); ok && s.Revision != "" {
			return "retry"
		}
		return "conflict"
	}
	return ""
}
func containerStatus(name string, items []Item) string {
	state := ""
	for _, item := range items {
		if item.project == name || item.Name == name || item.Name == name+"-"+name+"-1" {
			if state == "" && item.project == name && item.service == name && item.file == root+name+"/compose.yml" {
				state = "deployed"
				continue
			}
			return "conflict"
		}
	}
	return state
}
func containers(ctx context.Context) ([]Item, error) {
	out, err := exec.CommandContext(ctx, "/usr/bin/docker", "ps", "-a", "--no-trunc", "--format", `[{{json .Names}},{{json .State}},{{json .Ports}},{{json (.Label "com.docker.compose.project")}},{{json (.Label "com.docker.compose.service")}},{{json (.Label "com.docker.compose.project.config_files")}},{{json .ID}}]`).Output()
	if err != nil {
		return nil, errors.New("无法读取容器列表")
	}
	return parseContainers(string(out))
}
func parseContainers(out string) ([]Item, error) {
	items := []Item{}
	for line := range strings.Lines(out) {
		var row []string
		if json.Unmarshal([]byte(line), &row) != nil || len(row) != 7 || len(row[6]) != 64 || row[0] == "" {
			return nil, errors.New("无法读取容器列表")
		}
		var ports []string
		for port := range strings.SplitSeq(row[2], ", ") {
			if strings.Contains(port, "->") {
				ports = append(ports, port)
			}
		}
		items = append(items, Item{row[0], row[1], strings.Join(ports, ", "), row[3], row[4], row[5], row[6], "", ""})
	}
	slices.SortFunc(items, func(a, b Item) int { return strings.Compare(a.Name, b.Name) })
	return items, nil
}

type inspection struct {
	ID, Name, Mode, Image string
	Running               bool
	Mounts                []struct {
		Source, Destination, Type string
		RW                        bool
	}
}

func inspect(ctx context.Context, items []Item) map[string]inspection {
	if len(items) == 0 {
		return nil
	}
	args := []string{"inspect", "--type", "container", "--format", `{"ID":{{json .Id}},"Name":{{json .Name}},"Mode":{{json .HostConfig.NetworkMode}},"Image":{{json .Config.Image}},"Running":{{json .State.Running}},"Mounts":{{json .Mounts}}}`, "--"}
	for _, item := range items {
		args = append(args, item.id)
	}
	out, err := exec.CommandContext(ctx, "/usr/bin/docker", args...).Output()
	// Docker still prints surviving containers when one disappeared during a list.
	if err != nil && (len(items) == 1 || ctx.Err() != nil) {
		return nil
	}
	return inspections(items, string(out))
}

func inspections(items []Item, out string) map[string]inspection {
	result := map[string]inspection{}
	for line := range strings.Lines(out) {
		var d inspection
		if json.Unmarshal([]byte(line), &d) != nil {
			continue
		}
		for _, c := range items {
			if d.ID == c.id && d.Name == "/"+c.Name {
				result[c.id] = d
				break
			}
		}
	}
	return result
}
