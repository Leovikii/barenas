package docker

import (
	"barenas/internal/storage"
	"os"
	"strings"
	"testing"
)

func TestPresets(t *testing.T) {
	targets := []storage.Target{{Path: "/srv/data"}, {Path: "/srv/ssd"}}
	for _, r := range []Request{{Template: "../dockge"}, {Template: "qbittorrent"}, {Template: "dockge", Disk: "/srv/data"}, {Template: "openlist", Cache: "/srv/data"}, {Template: "qbittorrent", Disk: "/srv/data", Cache: "/srv/missing"}} {
		if _, e := preset(r, targets); e == nil {
			t.Fatal(r)
		}
	}
	for _, name := range names {
		r := Request{Template: name}
		if name == "qbittorrent" {
			r.Disk = "/srv/data"
			r.Cache = "/srv/ssd"
		}
		y, e := preset(r, targets)
		if e != nil || strings.Contains(y, "docker.sock") != (name == "dockge") {
			t.Fatal(name, e)
		}
		if s, ok := recognize(name, y); !ok || s.Disk != r.Disk || s.Cache != r.Cache || s.Revision == "" {
			t.Fatal(name, s)
		}
		if _, ok := recognize(name, y+"#external"); ok {
			t.Fatal("unexpected external edit")
		}
		if name == "qbittorrent" {
			if s, ok := recognize(name, strings.Replace(y, "6881:6881/udp", "16881:6881/udp", 1)); !ok || s.Revision != "" {
				t.Fatal("custom UDP port must stay read-only")
			}
			s, ok := recognize(name, strings.Replace(y, "8080:8080", "18080:8080", 1))
			if !ok || s.Revision != "" {
				t.Fatal("port change must remain read only")
			}
		}
		if name == "qbittorrent" && (!strings.Contains(y, "/srv/data/Downloads") || !strings.Contains(y, "/srv/ssd/qbittorrent/incomplete")) {
			t.Fatal(y)
		}
		if name == "openlist" {
			if strings.Contains(y, "/storage") {
				t.Fatal(y)
			}
			r.Disk = "/srv/data"
			y, e = preset(r, targets)
			if e != nil || !strings.Contains(y, "/srv/data/openlist/storage") {
				t.Fatal(y, e)
			}
		}
	}
}
func TestContainers(t *testing.T) {
	items, e := parseContainers(`["z","exited","","","",""]
["a","running","80/tcp, 0.0.0.0:5001->5001/tcp","dockge","dockge","/opt/docker/dockge/compose.yml"]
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
func TestFailedDeployment(t *testing.T) {
	base := t.TempDir()
	dir, backup := base+"/app", base+"/.backup"
	p := project{name: "dockge", yaml: "original"}
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	original, err := os.Stat(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, content := range []string{"external", "original"} {
		if err = os.WriteFile(dir+"/compose.yml", []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
		if p.backup(dir, backup, original) != (content == p.yaml) {
			t.Fatal(content)
		}
	}
	if data, err := os.ReadFile(backup + "/compose.yml"); err != nil || string(data) != p.yaml {
		t.Fatal(err)
	}
	if err = os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(dir+"/compose.yml", []byte(p.yaml), 0600); err != nil {
		t.Fatal(err)
	}
	if p.backup(dir, base+"/.other", original) {
		t.Fatal("moved replacement")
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
