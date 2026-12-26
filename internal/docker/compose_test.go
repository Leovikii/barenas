package docker

import (
	"barenas/internal/storage"
	templates "barenas/templates/docker"
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestScreen(t *testing.T) {
	for _, name := range []string{"openlist", "peerbanhelper", "qbittorrent"} {
		data, err := templates.Files.ReadFile(name + "/compose.yml")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := screen(Config{string(data), "TAG=latest"}); err != nil {
			t.Fatal(name, err)
		}
	}
	const base = "services:\n  demo:\n    image: alpine\n"
	for _, bad := range []string{"include: /etc/passwd", "---\n" + base, "    privileged: true", "    env_file: /etc/passwd", "    build: .", "    volumes: [/run/docker.sock:/socket]", "    network_mode: host", "    extends: other"} {
		if _, err := screen(Config{base + bad, ""}); err == nil {
			t.Error(bad)
		}
	}
	for _, bad := range []string{"COMPOSE_FILE=/tmp/test", "DOCKER_HOST=s", "A='foo\nCOMPOSE_FILE=x"} {
		if _, err := screen(Config{base, bad}); err == nil {
			t.Error(bad)
		}
	}
}
func TestMounts(t *testing.T) {
	for _, path := range []string{"/run/docker.sock", "/opt/docker/other/data", "/opt/docker/demo/../etc", "/opt/docker/demo/.env", "/opt/docker/demo/data"} {
		var p project
		p.name = "demo"
		err := json.Unmarshal([]byte(strings.ReplaceAll(`{"services":{"demo":{"image":"alpine","volumes":[{"source":"PATH","type":"bind","bind":{"create_host_path":false}}]}}}`, "PATH", path)), &p.model)
		if err != nil {
			t.Fatal(err)
		}
		_, err = p.mounts(nil)
		if (err == nil) != (path == "/opt/docker/demo/data") {
			t.Error(path, err)
		}
	}
}
func TestPreset(t *testing.T) {
	r := Request{Name: "qbit", Template: "qbittorrent"}
	targets := []storage.Target{{Path: "/srv/data"}, {Path: "/srv/ssd"}}
	if _, e := preset(r, targets); e == nil {
		t.Fatal("missing disk")
	}
	r.Disk = "/srv/data"
	r.Cache = "/srv/ssd"
	r.Alternate = true
	y, e := preset(r, targets)
	if e != nil {
		t.Fatal(e)
	}
	for _, want := range []string{"WEBUI_PORT: \"8081\"", "8081:8081", "/srv/data/Downloads", "/srv/ssd/qbit/incomplete"} {
		if !strings.Contains(y, want) {
			t.Error(want)
		}
	}
	if _, e := preset(r, targets[:1]); e == nil {
		t.Fatal("missing cache")
	}
	if _, e := screen(Config{YAML: y}); e != nil {
		t.Fatal(e)
	}
}
func TestDirectories(t *testing.T) {
	for _, v := range []string{"../escape", "/etc", "one//two", "bad: field", "data #", "a\nb", "./x", "a/../b"} {
		if _, err := subdirectory(v); err == nil {
			t.Error(v)
		}
	}
	if !overlaps("/srv/a/cache", "/srv/a") || overlaps("/srv/a", "/srv/abc") {
		t.Fatal("path boundary")
	}
	base := t.TempDir()
	dest := base + "/目录/TV Show"
	if err := checkDirectory(t.Context(), dest, os.Getuid(), false, base, nil); err == nil {
		t.Fatal("missing data")
	}
	if err := checkDirectory(t.Context(), dest, os.Getuid(), true, base, nil); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(dest, base+"/alias"); err != nil {
		t.Fatal(err)
	}
	if err := checkDirectory(t.Context(), base+"/alias/escape", os.Getuid(), true, base, nil); err == nil {
		t.Fatal("symlink")
	}
	if _, err := os.Stat(dest + "/escape"); !os.IsNotExist(err) {
		t.Fatal("unexpected write")
	}
	if err := checkDirectory(t.Context(), base+"/offline/d", os.Getuid(), true, base+"/offline", nil); err == nil {
		t.Fatal("missing base")
	}
}
func TestDeployment(t *testing.T) {
	const expected = "a abc\nb def\n"
	for _, bad := range []string{"", "a abc", "a changed\nb def", "a abc\nb def\nc unknown"} {
		if matchesDeployment(expected, bad) {
			t.Fatal(bad)
		}
	}
	if !matchesDeployment(expected, "b def\na abc\na abc") {
		t.Fatal("replicas")
	}
}
