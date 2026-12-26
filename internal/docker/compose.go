package docker

import (
	"barenas/internal/storage"
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"

	"go.yaml.in/yaml/v4"
)

const root = "/opt/docker/"

var nameOK = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,47}$`)
var envOK = regexp.MustCompile(`^[A-Za-z_][A-Za-z_0-9]*=[^\r\n]*$`)
var unsafe = errors.New("仅支持镜像、端口、环境变量、启动命令和受限目录挂载，请检查 Compose 配置")
var invalid = errors.New("Compose 校验失败，请检查 YAML 与环境变量")
var badPath = errors.New("挂载目录不可用，请核对磁盘、目录及 create_host_path: false")

type Config struct {
	YAML string `json:"yaml"`
	Env  string `json:"env"`
}
type model struct {
	Name     string
	Services map[string]struct {
		Image   string
		Ports   []struct{ Published, Protocol string }
		Volumes []struct {
			Type, Source, Target string
			Bind                 struct {
				Create *bool `json:"create_host_path"`
			}
		}
	}
}

// Pass only the screened document to Compose. Even config can read host files.
func screen(c Config) ([]byte, error) {
	var docs []struct{ Services map[string]map[string]any }
	if len(c.YAML) > 32768 || len(c.Env) > 8192 || yaml.Load([]byte(c.YAML), &docs, yaml.WithAllDocuments(), yaml.WithKnownFields()) != nil || len(docs) != 1 || len(docs[0].Services) == 0 {
		return nil, invalid
	}
	for _, line := range strings.Split(c.Env, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, val, _ := strings.Cut(line, "=")
		if !envOK.MatchString(line) || strings.HasPrefix(key, "COMPOSE_") || strings.HasPrefix(key, "DOCKER_") || strings.ContainsAny(val, "\"'\x60\\") {
			return nil, errors.New(".env 仅支持普通 KEY=value")
		}
	}
	for name, service := range docs[0].Services {
		if !nameOK.MatchString(name) {
			return nil, invalid
		}
		for key, v := range service {
			switch key {
			case "image", "ports", "restart", "stop_grace_period", "environment", "command", "entrypoint", "depends_on", "user", "working_dir", "read_only", "init":
			case "volumes":
				vols, ok := v.([]any)
				if !ok {
					return nil, unsafe
				}
				for _, item := range vols {
					vol, ok := item.(map[string]any)
					if !ok || vol["type"] != "bind" {
						return nil, badPath
					}
					for k := range vol {
						switch k {
						case "type", "source", "target", "read_only", "bind":
						default:
							return nil, unsafe
						}
					}
					bind, ok := vol["bind"].(map[string]any)
					if !ok || len(bind) != 1 || bind["create_host_path"] != false {
						return nil, badPath
					}
				}
			default:
				return nil, unsafe
			}
		}
	}
	data, err := json.Marshal(map[string]any{"services": docs[0].Services})
	if err != nil {
		return nil, invalid
	}
	return data, nil
}

type project struct {
	name, envFile string
	data          []byte
	model         model
}

func (p project) run(ctx context.Context, args ...string) ([]byte, error) {
	return p.command(ctx, args...).Output()
}
func (p project) command(ctx context.Context, args ...string) *exec.Cmd {
	opts := []string{"compose", "--project-directory", root + p.name, "--env-file", p.envFile, "-p", p.name, "-f", "-"}
	cmd := exec.CommandContext(ctx, "/usr/bin/docker", append(opts, args...)...)
	cmd.Stdin = strings.NewReader(string(p.data))
	cmd.Env = []string{"PATH=/usr/sbin:/usr/bin:/sbin:/bin", "HOME=/nonexistent", "COMPOSE_DISABLE_ENV_FILE=1"}
	return cmd
}
func (p *project) validate(ctx context.Context, c Config) error {
	data, err := screen(c)
	if err != nil {
		return err
	}
	p.data = data
	if err = os.WriteFile(p.envFile, []byte(c.Env), 0600); err != nil {
		return err
	}
	out, err := p.run(ctx, "config", "--format", "json")
	if err != nil || json.Unmarshal(out, &p.model) != nil || p.model.Name != p.name || len(p.model.Services) == 0 {
		return invalid
	}
	return nil
}
func (p project) mounts(targets []storage.Target) ([]string, error) {
	var paths []string
	ports := map[string]bool{"80/tcp": true}
	for _, s := range p.model.Services {
		if s.Image == "" {
			return nil, invalid
		}
		for _, port := range s.Ports {
			if port.Published == "" {
				continue
			}
			k := port.Published + "/" + port.Protocol
			if ports[k] || strings.Contains(k, "-") {
				return nil, errors.New("端口重复、占用管理端口或使用了端口范围")
			}
			ports[k] = true
		}
		var qbitPaths []string
		for _, v := range s.Volumes {
			if v.Type != "bind" || v.Bind.Create == nil || *v.Bind.Create || filepath.Clean(v.Source) != v.Source {
				return nil, badPath
			}
			base, rel := anchor(v.Source, root+p.name, targets)
			if rel == "" {
				return nil, badPath
			}
			for _, part := range strings.Split(rel, "/") {
				if strings.HasPrefix(part, ".") || part == "compose.yml" {
					return nil, badPath
				}
				base += "/" + part
				info, err := os.Lstat(base)
				if err == nil && !info.IsDir() || err != nil && !os.IsNotExist(err) {
					return nil, badPath
				}
			}
			if strings.HasPrefix(s.Image, "lscr.io/linuxserver/qbittorrent:") && (v.Target == "/storage" || v.Target == "/downloads_temp" || v.Target == "/config") {
				for _, other := range qbitPaths {
					if overlaps(v.Source, other) {
						return nil, errors.New("挂载目录不能重叠")
					}
				}
				qbitPaths = append(qbitPaths, v.Source)
			}
			paths = append(paths, v.Source)
		}
	}
	return paths, nil
}
