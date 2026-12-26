package docker

import (
	"barenas/internal/maintenance"
	"barenas/internal/monitor"
	"barenas/internal/native"
	"barenas/internal/storage"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"slices"
	"strings"
)

type Request struct {
	Preview *native.Changes `json:"-"`
	Config
	Action, Name, Revision, Template, Disk, Cache, Directory, CacheDirectory string
	Alternate                                                                bool
}
type Item struct {
	Name, Revision, Status string
}
type State struct {
	Stage string `json:",omitempty"`
	Space map[string]uint64
	Config
	Version, Compose, Error                   string
	Enabled, Running, PortBusy, AlternateBusy bool
	Projects                                  []Item
	Targets                                   []storage.Target
}

//go:embed docker.asc
var key []byte

func run(ctx context.Context, bin string, args ...string) string {
	out, e := exec.CommandContext(ctx, "/usr/bin/"+bin, args...).Output()
	if e != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}
func portBusy(port int) bool {
	// The helper has a private network. Inspect the host's TCP listeners.
	for _, file := range []string{"/proc/1/net/tcp", "/proc/1/net/tcp6"} {
		data, e := os.ReadFile(file)
		if e != nil {
			continue
		}
		for _, line := range strings.Split(string(data), "\n") {
			fields := strings.Fields(line)
			if len(fields) > 3 && fields[3] == "0A" && strings.HasSuffix(fields[1], fmt.Sprintf(":%04X", port)) {
				return true
			}
		}
	}
	return false
}
func PrepareSource() error {
	fail := errors.New("Docker 安装失败，请检查 Debian 13 软件源和 APT 日志")
	data, e := os.ReadFile("/etc/os-release")
	if e != nil || !strings.Contains(string(data), "VERSION_CODENAME=trixie") {
		return fail
	}
	for path, b := range map[string][]byte{
		"/etc/apt/keyrings/barenas-docker.asc":           key,
		"/etc/apt/sources.list.d/barenas-docker.sources": []byte("Types: deb\nURIs: https://download.docker.com/linux/debian\nSuites: trixie\nComponents: stable\nSigned-By: /etc/apt/keyrings/barenas-docker.asc\n"),
	} {
		f, e := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
		if os.IsExist(e) {
			old, e := os.ReadFile(path)
			if e != nil || string(old) != string(b) {
				return fail
			}
			continue
		}
		if e != nil {
			return fail
		}
		_, e = f.Write(b)
		if f.Close() != nil || e != nil {
			return fail
		}
	}

	return nil
}
func Handle(ctx context.Context, r Request, progress func(string)) State {
	var s State
	if err := s.handle(ctx, r, progress); err != nil {
		return State{Error: err.Error()}
	}
	return s
}
func (s *State) handle(ctx context.Context, r Request, progress func(string)) error {
	if r.Action == "list" {
		s.Version = run(ctx, "docker", "--version")
		s.Compose = run(ctx, "docker", "compose", "version", "--short")
		s.Running = run(ctx, "systemctl", "is-active", "docker.service") == "active"
		s.Enabled = run(ctx, "systemctl", "is-enabled", "docker.service") == "enabled"
		s.PortBusy, s.AlternateBusy = portBusy(8080), portBusy(8081)
		s.Projects = []Item{}
		entries, e := os.ReadDir(root)
		if e != nil {
			return conflict
		}
		statuses := map[string][]string{}
		if s.Running {
			for _, line := range strings.Split(run(ctx, "docker", "ps", "-a", "--format", "{{.Label \"com.docker.compose.project\"}}|{{.Label \"com.docker.compose.service\"}} — {{.State}} {{.Ports}}"), "\n") {
				name, status, ok := strings.Cut(line, "|")
				if ok {
					statuses[name] = append(statuses[name], status)
				}
			}
		}
		for _, d := range entries {
			if !d.IsDir() || !nameOK.MatchString(d.Name()) {
				continue
			}
			_, rev, err := read(d.Name())
			if err != nil {
				continue
			}
			s.Projects = append(s.Projects, Item{d.Name(), rev, strings.Join(statuses[d.Name()], "\n")})
		}
		var err error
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
	case "enable", "disable", "start-engine", "stop-engine":
		args := []string{r.Action, "docker.service"}
		if r.Action == "start-engine" {
			args[0] = "start"
		}
		if r.Action == "stop-engine" {
			args = []string{"stop", "docker.socket", "docker.service"}
		}
		if exec.CommandContext(ctx, "/usr/bin/systemctl", args...).Run() != nil {
			return errors.New("Docker 服务操作失败")
		}
		return nil
	}
	if !nameOK.MatchString(r.Name) {
		return errors.New("项目名仅限小写字母、数字、下划线与短横线")
	}
	var previous Config
	saving := r.Action == "save" || r.Action == "deploy"
	if r.Revision != "" {
		c, rev, e := read(r.Name)
		if e != nil || r.Revision != rev {
			return conflict
		}
		previous = c
		if r.Action == "edit" {
			s.Config = c
			return nil
		}
		if !saving {
			r.Config = c
		}
	} else if !saving {
		return conflict
	} else if _, e := os.Lstat(root + r.Name); !os.IsNotExist(e) {
		return conflict
	}
	var targets []storage.Target
	if r.Action == "stop" || r.Action == "down" {
		targets, e = storage.ConfiguredTargets()
	} else {
		targets, e = storage.Targets(ctx)
	}
	if e != nil {
		return e
	}
	if r.Template != "" {
		if !saving || r.Revision != "" {
			return conflict
		}
		if r.Template == "qbittorrent" && ((!r.Alternate && portBusy(8080)) || (r.Alternate && portBusy(8081))) {
			return errors.New("WebUI 端口已占用，请刷新或修改 YAML")
		}
		y, e := preset(r, targets)
		if e != nil {
			return e
		}
		r.Config = Config{YAML: y}
	}
	temp, e := os.MkdirTemp("", "compose-")
	if e != nil {
		return e
	}
	defer os.RemoveAll(temp)
	p := project{name: r.Name, envFile: temp + "/env"}
	if e = p.validate(ctx, r.Config); e != nil {
		return e
	}
	paths, e := p.mounts(targets)
	if e != nil {
		return e
	}
	if c := r.Preview; c != nil {
		dir := root + r.Name + "/"
		kind := "修改"
		if r.Revision == "" {
			kind = "创建"
		}
		if r.Action == "delete" {
			kind = "删除"
			c.Actions = []string{"docker compose down"}
		}
		if saving && r.Template != "" {
			c.Diff(dir+"compose.yml", "", r.YAML)
		} else if previous.YAML != r.YAML || kind == "删除" {
			c.Masked(dir+"compose.yml", kind)
		}
		if _, e := os.Stat(dir + ".env"); e == nil {
			if previous.Env != r.Env || kind == "删除" {
				c.Masked(dir+".env", kind)
			}
		} else if saving {
			c.Masked(dir+".env", "创建")
		}
		if r.Action == "deploy" || r.Action == "update" {
			if err := prepare(ctx, p, paths, targets, r.Config, true, c); err != nil {
				return err
			}
			c.Actions = append(c.Actions, "docker compose pull", "docker compose up -d --no-build --wait")
		}
		return nil
	}
	if saving {
		if e = save(r); e != nil {
			return e
		}
		if r.Action == "save" {
			return nil
		}
	}
	switch r.Action {
	case "deploy", "update":
		progress(r.Name + " — 检查挂载")
		if e = prepare(ctx, p, paths, targets, r.Config, true, nil); e != nil {
			return e
		}
		progress(r.Name + " — 拉取镜像")
		if _, e = p.run(ctx, "pull"); e != nil {
			return errors.New("配置已保存，镜像拉取失败")
		}
		current, _, err := read(r.Name)
		if err != nil || current != r.Config {
			return conflict
		}
		latest, err := storage.Targets(ctx)
		if err != nil {
			return badPath
		}
		for _, path := range paths {
			for _, t := range targets {
				if strings.HasPrefix(path, t.Path+"/") && !slices.Contains(latest, t) {
					return badPath
				}
			}
		}
		if _, err = p.mounts(latest); err != nil {
			return err
		}
		if err = prepare(ctx, p, paths, latest, r.Config, false, nil); err != nil {
			return err
		}
		progress(r.Name + " — 启动并检查服务")
		if _, e = p.run(ctx, "up", "-d", "--no-build", "--wait"); e != nil {
			return errors.New("启动失败，请检查端口、挂载和容器状态")
		}
	case "start", "stop", "restart":
		if r.Action != "stop" {
			hashes, err := p.run(ctx, "config", "--hash", "*")
			live := run(ctx, "docker", "ps", "-a", "--filter", "label=com.docker.compose.project="+p.name, "--format", `{{.Label "com.docker.compose.service"}} {{.Label "com.docker.compose.config-hash"}}`)
			if err != nil || !matchesDeployment(string(hashes), live) {
				return errors.New("部署与配置不一致，请先部署或更新")
			}
			if e = prepare(ctx, p, paths, targets, r.Config, false, nil); e != nil {
				return e
			}
		}
		if _, e = p.run(ctx, r.Action); e != nil {
			return errors.New("容器操作失败")
		}
	case "down", "delete":
		if _, e = p.run(ctx, "down"); e != nil {
			return errors.New("移除部署失败，配置已保留")
		}
		if r.Action == "delete" {
			_, rev, e := read(r.Name)
			if e != nil || rev != r.Revision {
				return conflict
			}
			dir := root + r.Name
			if e = os.Remove(dir + "/.env"); e != nil && !os.IsNotExist(e) {
				return e
			}
			if e = os.Remove(dir + "/compose.yml"); e != nil {
				return e
			}
			os.Remove(dir)
		}
	default:
		return invalid
	}
	return nil
}
func Logs(ctx context.Context, r maintenance.Request, w io.Writer) {
	fail := func() { json.NewEncoder(w).Encode(maintenance.Batch{Error: "无法核对项目配置或读取日志"}) }
	c, _, e := read(r.Project)
	if e != nil {
		fail()
		return
	}
	temp, e := os.MkdirTemp("", "compose-")
	if e != nil {
		fail()
		return
	}
	defer os.RemoveAll(temp)
	p := project{name: r.Project, envFile: temp + "/env"}
	if p.validate(ctx, c) != nil {
		fail()
		return
	}
	targets, e := storage.ConfiguredTargets()
	if e != nil {
		fail()
		return
	}
	if _, e = p.mounts(targets); e != nil {
		fail()
		return
	}
	args := []string{"logs", "--no-color", "--tail", "100"}
	if r.Follow {
		args = append(args, "--follow")
	}
	maintenance.Stream(ctx, w, p.command(ctx, args...), r.Follow)
}
func matchesDeployment(expected, live string) bool {
	pending := map[string]bool{}
	for _, line := range strings.Split(strings.TrimSpace(expected), "\n") {
		if len(strings.Fields(line)) != 2 {
			return false
		}
		pending[line] = true
	}
	for _, line := range strings.Split(live, "\n") {
		if _, ok := pending[line]; !ok {
			return false
		}
		pending[line] = false
	}
	for _, missing := range pending {
		if missing {
			return false
		}
	}
	return true
}
