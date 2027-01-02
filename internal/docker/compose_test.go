package docker

import (
	"barenas/internal/storage"
	"os"
	"strings"
	"testing"
)

func TestPresetZone(t *testing.T) {
	for _, z := range []string{"", "Local", "No/Such", "../etc", "UTC\n    privileged: true", "$TZ"} {
		if _, err := preset(Request{Template: "dockge"}, nil, z); err == nil {
			t.Fatal(z)
		}
	}
}

func TestPresets(t *testing.T) {
	targets := []storage.Target{{Path: "/srv/data"}, {Path: "/srv/ssd"}}
	for _, r := range []Request{{Template: "../dockge"}, {Template: "qbittorrent"}, {Template: "dockge", Disk: "/srv/data"}, {Template: "openlist", Cache: "/srv/data"}, {Template: "qbittorrent", Disk: "/srv/data", Cache: "/srv/missing"}} {
		if _, e := preset(r, targets, "Asia/Shanghai"); e == nil {
			t.Fatal(r)
		}
	}
	for _, name := range names {
		r := Request{Template: name}
		if name == "qbittorrent" {
			r.Disk = "/srv/data"
			r.Cache = "/srv/ssd"
		}
		y, e := preset(r, targets, "Asia/Shanghai")
		if e != nil || strings.Contains(y, "docker.sock") != (name == "dockge") {
			t.Fatal(name, e)
		}
		if s, ok := recognize(name, y); !ok || s.Disk != r.Disk || s.Cache != r.Cache || s.Revision == "" {
			t.Fatal(name, s)
		}
		if !strings.Contains(y, "      TZ: Asia/Shanghai\n") || name == "qbittorrent" && !strings.Contains(y, "    stop_grace_period: 30s\n") {
			t.Fatal(y)
		}
		if _, ok := recognize(name, strings.Replace(y, "      TZ: Asia/Shanghai\n", "", 1)); ok {
			t.Fatal(name, "missing timezone")
		}
		if name == "qbittorrent" {
			if _, ok := recognize(name, strings.Replace(y, "    stop_grace_period: 30s\n", "", 1)); ok {
				t.Fatal("missing stop grace period")
			}
		}
		if _, ok := recognize(name, y+"#external"); ok {
			t.Fatal("unexpected external edit")
		}
		if name == "qbittorrent" && (!strings.Contains(y, "source: /srv/data\n") || !strings.Contains(y, "/srv/ssd/qbittorrent/incomplete")) {
			t.Fatal(y)
		}
		if name == "openlist" {
			if strings.Contains(y, "/storage") {
				t.Fatal(y)
			}
			r.Disk = "/srv/data"
			y, e = preset(r, targets, "Asia/Shanghai")
			if e != nil || !strings.Contains(y, "source: /srv/data\n        target: /storage\n        bind:\n          create_host_path: false") {
				t.Fatal(y, e)
			}
		}
	}
}
func TestContainers(t *testing.T) {
	items, e := parseContainers(`["z","exited","","","","","aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"]
["a","running","80/tcp, 0.0.0.0:5001->5001/tcp","dockge","dockge","/opt/docker/dockge/compose.yml","bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"]
`)
	if e != nil || len(items) != 2 || items[0].Name != "a" || items[0].Ports != "0.0.0.0:5001->5001/tcp" || status("dockge", items) != "deployed" || status("z", items) != "conflict" {
		t.Fatal(items, e)
	}
	if containerStatus("dockge", append(items, Item{Name: "dockge"})) != "conflict" || !ownsPort(items[0].Ports, "5001", "tcp") || ownsPort(items[0].Ports, "5001", "udp") {
		t.Fatal("ambiguous ownership")
	}
	if _, e = parseContainers("bad"); e == nil {
		t.Fatal("invalid list")
	}
}
func TestDiagnosis(t *testing.T) {
	for s, want := range map[string]string{"pull access denied": "镜像拉取", "address already in use": "端口", "failed to create container": "容器创建", "canceled": "原因未确认"} {
		got := diagnosis(s + " https://user:secret@registry/?token=secret").Error()
		if strings.Contains(got, "secret") || !strings.Contains(got, want) {
			t.Fatal(got)
		}
	}
}
func TestDirectories(t *testing.T) {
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

func TestDownloadPaths(t *testing.T) {
	targets := []storage.Target{{Path: "/srv/data"}}
	for _, name := range []string{"qbittorrent", "openlist"} {
		r := Request{Template: name, Disk: "/srv/data"}
		for _, sub := range []string{"", "TV Show", "Movies/动画", "openlist/storage", "qbittorrent/incomplete"} {
			r.Subpath = sub
			y, err := preset(r, targets, "Asia/Shanghai")
			settings, ok := recognize(r.Template, y)
			if err != nil || !ok || settings.Subpath != sub || settings.Disk != r.Disk {
				t.Fatal(sub, err, settings)
			}
		}
		for _, r.Subpath = range []string{"../etc", "/tmp", "a//b", "abc\n    privileged: true", "lost+found", "Downloads ", "a #1", "$HOME", "a/lost+found"} {
			if _, err := preset(r, targets, "Asia/Shanghai"); err == nil {
				t.Fatal(r)
			}
		}
	}
	r := Request{Template: "openlist", Subpath: "data"}
	if _, err := preset(r, targets, "Asia/Shanghai"); err == nil {
		t.Fatal("subpath without disk")
	}
	r = Request{Template: "qbittorrent", Disk: "/srv/data", Cache: "/srv/data"}
	if _, err := preset(r, targets, "Asia/Shanghai"); err == nil {
		t.Fatal("cache overlap")
	}
}

func TestPublishedOpenList(t *testing.T) {
	y, err := preset(Request{Template: "openlist"}, nil, "UTC")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := recognize("openlist", strings.Replace(y, "912:100", "0:0", 1)); ok {
		t.Fatal("untrusted identity")
	}
}

func TestHostListener(t *testing.T) {
	line := "LISTEN 0 50 *:8080 *:* cgroup:/system.slice/docker-abc.scope\n"
	if !listenerOwned(line, "abc", "8080") || listenerOwned(line, "other", "8080") || listenerOwned(line, "abc", "9898") || listenerOwned(line+"LISTEN 0 50 *:8080 *:*\n", "abc", "8080") {
		t.Fatal("listener ownership")
	}
}

func TestConfiguredPort(t *testing.T) {
	for _, tc := range []struct{ name, data, want string }{{"qbittorrent", "[Preferences]\nWebUI\\Port=18080\n", "18080"}, {"qbittorrent", "[Preferences]\nWebUI\\Port=0", ""}, {"peerbanhelper", "server:\n  http: 19090 # ui\n", "19090"}, {"peerbanhelper", "server:\n  http: 65536", ""}, {"qbittorrent", "[BitTorrent]\nSession\\Port=1234", "8080"}} {
		if got := configuredPort(tc.name, tc.data); got != tc.want {
			t.Fatal(tc, got)
		}
	}
}
func TestInspections(t *testing.T) {
	items := []Item{{Name: "first", id: "1"}, {Name: "second", id: "2"}}
	got := inspections(items, `{"ID":"2","Name":"/second","Mode":"host","Running":true}
{"ID":"1","Name":"/replacement"}
{"ID":"3","Name":"/first"}
bad`)
	if len(got) != 1 || !got["2"].Running || got["2"].Mode != "host" {
		t.Fatal(got)
	}
}
