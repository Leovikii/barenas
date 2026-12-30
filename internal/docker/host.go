package docker

import (
	"context"
	"golang.org/x/sys/unix"
	"io"
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
)

var hostPorts = map[string]string{"qbittorrent": "8080", "peerbanhelper": "9898"}

// The helper has a private network. Ask host ss for just the configured
// listener and match its kernel cgroup to the running container.
func (c Item) hostListener(ctx context.Context, port string) bool {
	if port == "" || c.project != c.service || hostPorts[c.project] == "" {
		return false
	}
	out, err := exec.CommandContext(ctx, "/usr/bin/docker", "inspect", "--type", "container", "--format", "{{.Id}} {{.HostConfig.NetworkMode}} {{.State.Running}} {{.Config.Image}}", "--", c.Name).Output()
	fields := strings.Fields(string(out))
	if err != nil || len(fields) != 4 || len(fields[0]) != 64 || fields[1] != "host" || fields[2] != "true" {
		return false
	}
	p, _, ok := current(c.project)
	if !ok || !strings.Contains(p.yaml, hostMode) || !strings.Contains(p.yaml, "    image: "+fields[3]+"\n") {
		return false
	}
	out, err = exec.CommandContext(ctx, "/usr/bin/systemd-run", "--quiet", "--collect", "--wait", "--pipe", "--property=RuntimeMaxSec=5", "/usr/bin/ss", "-Hlnte", "--cgroup", "sport", "=", ":"+port).Output()
	return err == nil && listenerOwned(string(out), fields[0], port)
}
func listenerOwned(out, id, port string) bool {
	found := false
	for line := range strings.Lines(out) {
		f := strings.Fields(line)
		if len(f) < 6 || !slices.Contains(f, "cgroup:/system.slice/docker-"+id+".scope") {
			return false
		}
		if f[3] == "0.0.0.0:"+port || f[3] == "*:"+port || f[3] == "[::]:"+port {
			found = true
		}
	}
	return found
}

// Read only the application's WebUI setting. A BT listener may belong
// to the same container, so socket ownership alone is insufficient.
func webPort(name string) string {
	path := "data/config/config.yml"
	if name == "qbittorrent" {
		path = "config/qBittorrent/qBittorrent.conf"
	}
	fd, err := unix.Openat2(unix.AT_FDCWD, root+name+"/"+path, &unix.OpenHow{Flags: unix.O_RDONLY | unix.O_CLOEXEC | unix.O_NONBLOCK, Resolve: unix.RESOLVE_NO_SYMLINKS})
	if err == unix.ENOENT {
		return hostPorts[name]
	}
	if err != nil {
		return ""
	}
	f := os.NewFile(uintptr(fd), path)
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() || st.Size() > 1<<20 {
		return ""
	}
	data, err := io.ReadAll(io.LimitReader(f, 1<<20+1))
	if err != nil || len(data) > 1<<20 {
		return ""
	}
	return configuredPort(name, string(data))
}
func configuredPort(name, data string) string {
	port := ""
	section := false
	for line := range strings.Lines(data) {
		key := "WebUI\\Port="
		text := strings.TrimSpace(line)
		if name == "peerbanhelper" {
			key = "http:"
			if text != "" && !strings.HasPrefix(text, "#") && !strings.HasPrefix(line, " ") {
				section = text == "server:"
			}
		} else if strings.HasPrefix(text, "[") {
			section = text == "[Preferences]"
		}
		if !section {
			continue
		}
		if name == "qbittorrent" && strings.EqualFold(text, "WebUI\\HTTPS\\Enabled=true") {
			return ""
		}
		if raw, ok := strings.CutPrefix(text, key); ok {
			raw, _, _ = strings.Cut(raw, "#")
			raw = strings.TrimSpace(raw)
			n, err := strconv.ParseUint(raw, 10, 16)
			if port != "" || err != nil || n == 0 {
				return ""
			}
			port = strconv.Itoa(int(n))
		}
	}
	if port == "" {
		return hostPorts[name]
	}
	return port
}

func (p project) listening(ctx context.Context, port string) bool {
	items, err := containers(ctx)
	if err != nil || containerStatus(p.name, items) != "deployed" {
		return false
	}
	for _, item := range items {
		if item.project == p.name {
			return item.hostListener(ctx, port)
		}
	}
	return false
}
