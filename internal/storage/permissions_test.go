package storage

import (
	"encoding/binary"
	"golang.org/x/sys/unix"
	"os"
	"syscall"
	"testing"
)

func TestPermissions(t *testing.T) {
	r := Permissions{Target: Target{"/srv/data", "UUID=11111111-1111-1111-1111-111111111111"}}
	if !r.Valid() {
		t.Fatal(r)
	}
	for _, r.Subpath = range []string{"/etc", "..", "a/../b", "lost+found/x", "x/lost+found"} {
		if r.Valid() {
			t.Fatal(r)
		}
	}
	root := t.TempDir()
	if err := os.Chmod(root, 0700); err != nil {
		t.Fatal(err)
	}
	d, err := os.Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	for name, mode := range map[string]os.FileMode{"private": 0600, "run": 0755, "linked": 0600} {
		if err := os.WriteFile(root+"/"+name, []byte("fixture"), mode); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(root+"/"+name, mode); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Link(root+"/linked", root+"/other"); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("/etc", root+"/link"); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(root+"/lost+found", 0700); err != nil {
		t.Fatal(err)
	}
	if err := syscall.Mkfifo(root+"/pipe", 0600); err != nil {
		t.Fatal(err)
	}
	var direct Progress
	direct.visit(t.Context(), int(d.Fd()), "private", os.Getgid(), false, func() {})
	if direct.Skipped != 1 || direct.Changed != 0 {
		t.Fatal(direct)
	}
	for _, want := range []int{3, 0} {
		var count Progress
		count.visit(t.Context(), int(d.Fd()), ".", os.Getgid(), false, func() {})
		if count.Changed != want || count.Skipped != 5 || count.Processed != 8 {
			t.Fatal(count)
		}
	}
	for name, mode := range map[string]os.FileMode{".": os.ModeSetgid | 0770, "private": 0660, "run": 0775, "linked": 0600, "lost+found": 0700} {
		st, err := os.Stat(root + "/" + name)
		if err != nil || st.Mode()&(os.ModeSetgid|0777) != mode {
			t.Fatal(name, st, err)
		}
	}
	var whole Progress
	whole.visit(t.Context(), int(d.Fd()), ".", os.Getgid(), true, func() {})
	st, err := os.Stat(root + "/other")
	if err != nil || st.Mode().Perm() != 0660 || whole.Skipped != 3 || whole.Changed != 1 {
		t.Fatal(whole, err)
	}
}

func TestSkipACL(t *testing.T) {
	root := t.TempDir()
	path := root + "/restricted"
	if err := os.WriteFile(path, []byte("original"), 0600); err != nil {
		t.Fatal(err)
	}
	acl := binary.LittleEndian.AppendUint32(nil, 2)
	for _, entry := range [][3]uint32{{1, 6, 0xffffffff}, {2, 4, 12345}, {4, 0, 0xffffffff}, {16, 0, 0xffffffff}, {32, 0, 0xffffffff}} {
		acl = binary.LittleEndian.AppendUint16(acl, uint16(entry[0]))
		acl = binary.LittleEndian.AppendUint16(acl, uint16(entry[1]))
		acl = binary.LittleEndian.AppendUint32(acl, entry[2])
	}
	if err := unix.Setxattr(path, "system.posix_acl_access", acl, 0); err != nil {
		if err == unix.ENOTSUP {
			t.Skip(err)
		}
		t.Fatal(err)
	}
	d, err := os.Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	var p Progress
	p.visit(t.Context(), int(d.Fd()), ".", os.Getgid(), false, func() {})
	st, err := os.Stat(path)
	if err != nil || p.Processed != 2 || p.Skipped != 1 || st.Mode().Perm() != 0600 {
		t.Fatal(p, st, err)
	}
}
