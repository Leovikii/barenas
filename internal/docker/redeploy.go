package docker

import (
	"barenas/internal/native"
	"barenas/internal/storage"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type Settings struct{ Disk, Cache, Revision, Subpath string }

var sources = regexp.MustCompile(`(?m)^        source: (/srv/[a-zA-Z0-9][a-zA-Z0-9_]{0,47})(?:/(.+))?\n        target: (/storage|/downloads_temp)$`)

var published = regexp.MustCompile(`(?m)^      - "([0-9]{1,5}):([0-9]{1,5})(/(tcp|udp))?"$`)

// Only a host port override may differ, and makes the project read-only.
func recognize(name, y string) (Settings, bool) {
	r := Request{Template: name}
	var targets []storage.Target
	for _, m := range sources.FindAllStringSubmatch(y, -1) {
		if m[3] == "/downloads_temp" {
			r.Cache = m[1]
		} else {
			r.Disk = m[1]
			if name == "qbittorrent" {
				r.Subpath = m[2]
			}
		}
		targets = append(targets, storage.Target{Path: m[1]})
	}
	expected, err := preset(r, targets)
	if err != nil {
		return Settings{}, false
	}
	// Recognize the published presets without rewriting their configuration on discovery.
	if name == "openlist" && !strings.Contains(y, "    user: ") {
		expected = strings.Replace(expected, "    user: \"912:100\"\n    environment:\n      UMASK: \"002\"\n", "", 1)
	}
	if name == "qbittorrent" && r.Subpath == "Downloads" && !strings.Contains(y, "      PUID: ") {
		expected = strings.Replace(expected, "      PUID: \"911\"\n      PGID: \"100\"\n      UMASK: \"002\"\n", "", 1)
	}
	if expected != y {
		normalized := published.ReplaceAllStringFunc(y, func(line string) string {
			m := published.FindStringSubmatch(line)
			n, _ := strconv.Atoi(m[1])
			if n < 1 || n > 65535 {
				return line
			}
			return strings.Replace(line, m[1]+":", m[2]+":", 1)
		})
		if expected == normalized {
			return Settings{}, true
		}
		return Settings{}, false
	}
	return Settings{r.Disk, r.Cache, fmt.Sprintf("%x", sha256.Sum256([]byte(y))), r.Subpath}, true
}
func current(name string) (project, Settings, bool) {
	dir := root + name
	file := dir + "/compose.yml"
	for _, path := range []string{strings.TrimSuffix(root, "/"), dir, file} {
		st, e := os.Lstat(path)
		if e != nil || st.Sys().(*syscall.Stat_t).Uid != 0 || st.Mode().Perm()&0022 != 0 || (path == file && (!st.Mode().IsRegular() || st.Size() > 65536)) || (path != file && !st.IsDir()) {
			return project{}, Settings{}, false
		}
	}
	data, e := os.ReadFile(file)
	if e != nil {
		return project{}, Settings{}, false
	}
	s, ok := recognize(name, string(data))
	return project{name, string(data)}, s, ok
}
func ownsPort(ports, port, proto string) bool {
	for _, mapping := range strings.Split(ports, ", ") {
		if strings.HasSuffix(mapping, ":"+port+"->"+port+"/"+proto) {
			return true
		}
	}
	return false
}

var bindings = regexp.MustCompile(`(?m)^        source: (.+)\n        target: (.+)$`)

func (p project) matchesMounts(ctx context.Context, items []Item) bool {
	for _, c := range items {
		if c.project != p.name {
			continue
		}
		out, err := exec.CommandContext(ctx, "/usr/bin/docker", "inspect", "--type", "container", "--format", "{{json .Mounts}}", "--", c.Name).Output()
		var mounts []struct {
			Source, Destination, Type string
			RW                        bool
		}
		if err != nil || json.Unmarshal(out, &mounts) != nil {
			return false
		}
		expected := bindings.FindAllStringSubmatch(p.yaml, -1)
		if len(expected) != len(mounts) || len(expected) == 0 {
			return false
		}
		paths := map[string]string{}
		for _, b := range expected {
			path := b[1]
			if !filepath.IsAbs(path) {
				path = filepath.Join(root, p.name, path)
			}
			paths[b[2]] = path
		}
		for _, m := range mounts {
			if !m.RW || m.Type != "bind" || paths[m.Destination] != m.Source {
				return false
			}
			delete(paths, m.Destination)
		}
		return true
	}
	return false
}
func (p project) redeploy(ctx context.Context, r Request, targets []storage.Target, items []Item, progress func(string)) error {
	if p.name != "qbittorrent" && p.name != "openlist" || containerStatus(p.name, items) != "deployed" {
		return conflict
	}
	old, s, ok := current(p.name)
	if !ok || s.Revision == "" || s.Revision != r.Revision || p.yaml == old.yaml || !old.matchesMounts(ctx, items) {
		return conflict
	}
	var own *Item
	for i, c := range items {
		if c.project == p.name {
			if own != nil || c.service != p.name {
				return conflict
			}
			own = &items[i]
		}
	}
	paths, err := p.validate(ctx, targets, own)
	if err != nil {
		return err
	}
	dir := root + p.name
	for _, path := range paths {
		uid := appUID[p.name]
		if path == dir+"/modcache" {
			uid = 0
		}
		if err = checkDirectory(ctx, path, uid, path != dir+"/config" && path != dir+"/data", dir, targets); err != nil {
			return err
		}
	}
	file := dir + "/compose.yml"
	replace := func(from, to project) error {
		return native.WriteFile(file, []byte(to.yaml), 0600, func(string) error {
			actual, _, ok := current(p.name)
			if !ok || actual != from {
				return conflict
			}
			return nil
		})
	}
	if err = native.WriteFile(file+".bak", []byte(old.yaml), 0600, nil); err != nil {
		return conflict
	}
	if err = replace(old, p); err != nil {
		return conflict
	}
	progress(p.name + " — 部署中")
	up, cancel := context.WithTimeout(ctx, 160*time.Second)
	defer cancel()
	if _, err = p.run(up, "up", "-d", "--wait"); err == nil {
		return p.checkUI(ctx)
	}
	if replace(p, old) != nil {
		return errors.New("重新部署失败，请检查项目和备份")
	}
	rollback, stop := native.Rollback()
	defer stop()
	if _, err = old.run(rollback, "up", "-d", "--wait"); err != nil {
		return errors.New("配置已恢复，请检查容器状态")
	}
	return errors.New("重新部署失败，已恢复原配置")
}
func (p project) checkUI(ctx context.Context) error {
	if p.name != "qbittorrent" {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 65*time.Second)
	defer cancel()
	for {
		if _, err := p.run(ctx, "exec", "-T", p.name, "test", "-r", "/vuetorrent/public/index.html"); err == nil {
			return nil
		}
		select {
		case <-ctx.Done():
			return errors.New("容器已创建，VueTorrent 未就绪，请检查 GHCR 连接和容器日志")
		case <-time.After(2 * time.Second):
		}
	}
}
