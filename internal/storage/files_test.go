package storage

import (
	"bytes"
	"context"
	"golang.org/x/sys/unix"
	"log"
	"os"
	"os/exec"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestFileBounds(t *testing.T) {
	devices := []Device{{Name: "sda", Type: "disk"}, {Name: "sda1", Parent: "sda", Type: "part", Mounts: []string{"/"}}, {Name: "sda2", Parent: "sda", Type: "part"}}
	if dataDevice(devices[2], devices) {
		t.Fatal("system disk")
	}
	a := Folder{Target{"/srv/a", "UUID=x"}, "private"}
	b := Folder{a.Target, "dest"}
	r := Files{nil, "move", a, b, []string{"secret"}, false}
	if !r.Valid() {
		t.Fatal(r)
	}
	for _, dir := range []string{"private", "private/secret", "private/secret/sub", "../etc", "/etc", "lost+found"} {
		bad := r
		bad.To.Dir = dir
		if bad.Valid() {
			t.Fatal(dir)
		}
	}
	nested := r
	nested.From.Dir = "secret/sub"
	nested.To.Dir = ""
	if nested.Valid() {
		t.Fatal("recursive merge into parent")
	}
	bad := a
	bad.Path = "/etc"
	if bad.valid() {
		t.Fatal(bad)
	}
	if _, err := a.open(nil); err == nil {
		t.Fatal("unmounted")
	}
	p := []Pool{{Target: "/srv/p", Members: []string{"/srv/a", "/srv/b"}}}
	if !overlap("/srv/p", "/srv/b", p) || !overlap("/srv/a", "/srv/p", p) || overlap("/srv/p", "/srv/c", p) {
		t.Fatal(p)
	}
	var out bytes.Buffer
	old := log.Writer()
	defer log.SetOutput(old)
	log.SetOutput(&out)
	r.Audit(time.Now(), "secret")
	if !strings.Contains(out.String(), "/srv/a") || strings.Contains(out.String(), "secret") || strings.Contains(out.String(), "private") || strings.Contains(out.String(), "dest") {
		t.Fatal(out.String())
	}
}
func TestFileOperations(t *testing.T) {
	d := t.TempDir()
	check := func(e error) {
		t.Helper()
		if e != nil {
			t.Fatal(e)
		}
	}
	for _, n := range []string{"a", "b", "a/tree", "b/tree"} {
		check(os.Mkdir(d+"/"+n, 0700))
	}
	for _, n := range []string{"a/item", "b/item", "a/tree/new", "b/tree/old"} {
		check(os.WriteFile(d+"/"+n, []byte(n), 0600))
	}
	check(os.Symlink("/", d+"/a/link"))
	src, e := os.Open(d + "/a")
	check(e)
	defer src.Close()
	dst, e := os.Open(d + "/b")
	check(e)
	defer dst.Close()
	for _, path := range []string{"link", "link/etc", "../b"} {
		if _, _, err := child(int(src.Fd()), path, false); err == nil {
			t.Fatal(path)
		}
	}
	r := Files{Action: "move", Names: []string{"item", "link", "tree"}}
	run := func(ctx context.Context) TransferProgress {
		tr := transfer{Files: r, ctx: ctx, report: func(TransferProgress) {}}
		return tr.run(src, dst)
	}
	if p := run(t.Context()); p.Skipped != 2 || p.Changed != 1 || p.Error != "" {
		t.Fatal(p)
	}
	r.Names = []string{"link", "item"}
	data, e := os.ReadFile(d + "/b/item")
	check(e)
	if string(data) != "b/item" {
		t.Fatal(string(data))
	}
	r.Replace = true
	if p := run(t.Context()); p.Skipped != 1 || p.Error != "" {
		t.Fatal(p)
	}
	for _, n := range []string{"b/tree/new", "b/tree/old", "a/link"} {
		_, e := os.Lstat(d + "/" + n)
		check(e)
	}
	data, e = os.ReadFile(d + "/b/item")
	check(e)
	if string(data) != "a/item" {
		t.Fatal(string(data))
	}
	if _, e := exec.LookPath("rsync"); e != nil {
		t.Skip("rsync unavailable")
	}
	r.From.Path = "/srv/a"
	r.To.Path = "/srv/b"
	r.Names = []string{"big"}
	file, e := os.Create(d + "/a/big")
	check(e)
	check(file.Truncate(128 << 20))
	check(file.Close())
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	go func() {
		for ctx.Err() == nil {
			names, _ := os.ReadDir(d + "/b")
			if len(names) > 2 {
				cancel()
				return
			}
			time.Sleep(time.Millisecond)
		}
	}()
	if p := run(ctx); p.Error != canceled.Error() {
		t.Fatal(p)
	}
	names, e := os.ReadDir(d + "/b")
	check(e)
	if len(names) != 2 {
		t.Fatal(names)
	}
	groups, err := os.Getgroups()
	check(err)
	if os.Geteuid() != 0 && !slices.Contains(groups, 100) {
		t.Log("guest tests verify GID 100 on Debian")
		return
	}
	check(os.Truncate(d+"/a/big", 16))
	if p := run(t.Context()); p.Error != "" || p.Changed != 1 {
		t.Fatal(p)
	}
	if _, err := os.Stat(d + "/a/big"); !os.IsNotExist(err) {
		t.Fatal(err)
	}
	var st unix.Stat_t
	check(unix.Stat(d+"/b/big", &st))
	if st.Size != 16 || st.Gid != 100 || st.Mode&0660 != 0660 {
		t.Fatal(st)
	}
}
