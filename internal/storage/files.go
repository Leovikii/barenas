package storage

import (
	"barenas/internal/native"
	"context"
	"errors"
	"fmt"
	"golang.org/x/sys/unix"
	"log"
	"os"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

type Folder struct {
	Target
	Dir string
}
type Files struct {
	Resources []string
	Action    string
	From, To  Folder
	Names     []string
	Replace   bool
}
type Entry struct {
	Name      string
	Directory bool
	Size      int64
}
type Listing struct {
	Targets []Target
	Entries []Entry
	Skipped int
	Error   string
}

var badFolder = errors.New("目录或挂载已变化，请刷新")
var badTransfer = errors.New("请检查来源、目标和所选项目")

func (r Files) Audit(start time.Time, reason string) {
	if !r.Valid() || r.Action == "list" || r.Action == "roots" {
		return
	}
	to := ""
	if r.Action != "mkdir" {
		to = r.To.Path
	}
	log.Printf("module=files action=%s from=%q to=%q duration=%s failed=%t", r.Action, r.From.Path, to, time.Since(start), reason != "")
}
func dataDevice(d Device, all []Device) bool {
	name := d.Name
	if d.Type == "part" {
		name = d.Parent
	}
	return slices.ContainsFunc(all, func(x Device) bool { return x.Name == name && x.Type == "disk" && !x.SystemDisk(all) })
}
func (p Folder) valid() bool {
	return mountPoint.MatchString(p.Path) && p.Source != "" && native.ValidSubpath(p.Dir) && !slices.Contains(strings.Split(p.Dir, "/"), "lost+found")
}
func leaf(s string) bool {
	return s != "" && len(s) <= 255 && utf8.ValidString(s) && s != "lost+found" && !strings.Contains(s, "/") && native.ValidSubpath(s)
}
func (r Files) Valid() bool {
	if r.Action == "roots" {
		return r.From == (Folder{}) && len(r.Names) == 0
	}
	if !r.From.valid() {
		return false
	}
	if r.Action == "list" {
		return len(r.Names) == 0
	}
	if len(r.Names) == 0 {
		return false
	}
	seen := map[string]bool{}
	for _, n := range r.Names {
		if !leaf(n) || seen[n] {
			return false
		}
		seen[n] = true
	}
	if r.Action == "mkdir" {
		return len(r.Names) == 1
	}
	if (r.Action != "move" && r.Action != "copy") || !r.To.valid() {
		return false
	}
	if r.From.Path == r.To.Path {
		if r.From.Dir == r.To.Dir {
			return false
		}
		for _, name := range r.Names {
			if under(r.To.Dir, strings.TrimPrefix(r.From.Dir+"/"+name, "/")) || under(r.From.Dir, strings.TrimPrefix(r.To.Dir+"/"+name, "/")) {
				return false
			}
		}
	}
	return true
}

func overlap(a, b string, pools []Pool) bool {
	if a == b {
		return false
	}
	members := func(path string) []string {
		for _, p := range pools {
			if p.Target == path {
				return p.Members
			}
		}
		return []string{path}
	}
	x, y := members(a), members(b)
	return slices.ContainsFunc(x, func(s string) bool { return slices.Contains(y, s) })
}

func (p Folder) open(volumes []Target) (*os.File, error) {
	if !p.valid() || !slices.Contains(volumes, p.Target) {
		return nil, badFolder
	}
	root, err := unix.Openat2(unix.AT_FDCWD, p.Path, &unix.OpenHow{Flags: unix.O_DIRECTORY | unix.O_CLOEXEC, Resolve: unix.RESOLVE_NO_SYMLINKS})
	if err != nil {
		return nil, badFolder
	}
	defer unix.Close(root)
	var st, dev unix.Stat_t
	if unix.Fstat(root, &st) != nil || unix.Stat("/", &dev) != nil || st.Dev == dev.Dev {
		return nil, badFolder
	}
	if id, ok := strings.CutPrefix(p.Source, "UUID="); ok {
		if !uuid.MatchString(id) || unix.Stat("/dev/disk/by-uuid/"+id, &dev) != nil || dev.Mode&unix.S_IFMT != unix.S_IFBLK || st.Dev != dev.Rdev {
			return nil, badFolder
		}
	} else {
		var fs unix.Statfs_t
		if unix.Fstatfs(root, &fs) != nil || fs.Type != unix.FUSE_SUPER_MAGIC {
			return nil, badFolder
		}
	}
	dir := p.Dir
	if dir == "" {
		dir = "."
	}
	f, s, e := child(root, dir, true)
	if e != nil || s.Mode&unix.S_IFMT != unix.S_IFDIR {
		if f != nil {
			f.Close()
		}
		return nil, badFolder
	}
	return f, nil
}

// Inspect the inode before opening it for I/O. Never follow a user link or cross a mount.
func child(parent int, name string, read bool) (*os.File, unix.Stat_t, error) {
	var st unix.Stat_t
	fd, err := unix.Openat2(parent, name, &unix.OpenHow{Flags: unix.O_PATH | unix.O_CLOEXEC, Resolve: unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_XDEV | unix.RESOLVE_BENEATH})
	if err != nil {
		return nil, st, err
	}
	defer unix.Close(fd)
	if unix.Fstat(fd, &st) != nil || (st.Mode&unix.S_IFMT != unix.S_IFDIR && st.Mode&unix.S_IFMT != unix.S_IFREG) {
		return nil, st, badFolder
	}
	if !read {
		return nil, st, nil
	}
	f, err := os.Open(fmt.Sprintf("/proc/self/fd/%d", fd))
	return f, st, err
}
func folderAt(parent int, name string) (*os.File, error) {
	if unix.Mkdirat(parent, name, 0700) != nil {
		return nil, badFolder
	}
	f, st, e := child(parent, name, true)
	if e != nil {
		return nil, badFolder
	}
	if st.Mode&unix.S_IFMT != unix.S_IFDIR || st.Uid != uint32(os.Geteuid()) || f.Chown(-1, 100) != nil || unix.Fchmod(int(f.Fd()), 02770) != nil {
		f.Close()
		return nil, badFolder
	}
	return f, nil
}
func (r Files) Browse(ctx context.Context) (out Listing) {
	out.Error = badFolder.Error()
	if !r.Valid() {
		return
	}
	if r.Action == "mkdir" {
		keys, err := Resources(r.From.Target)
		if err != nil {
			return
		}
		lock, e := Shared("mkdir", keys)
		if e != nil {
			out.Error = e.Error()
			return
		}
		defer lock.Close()
		if !native.UsersGroup() {
			return
		}
	}
	volumes, e := targets(ctx, true)
	if e != nil {
		return
	}
	if r.Action == "roots" {
		return Listing{Targets: volumes}
	}
	dir, e := r.From.open(volumes)
	if e != nil {
		return
	}
	defer dir.Close()
	fd := int(dir.Fd())
	if r.Action == "mkdir" {
		f, e := folderAt(fd, r.Names[0])
		if e != nil {
			out.Error = "无法新建文件夹，请检查名称和权限"
			return
		}
		f.Close()
	} else if r.Action == "list" {
		out.Entries = []Entry{}
		names, e := dir.Readdirnames(-1)
		if e != nil {
			return
		}
		for _, n := range names {
			if ctx.Err() != nil {
				return
			}
			_, s, e := child(fd, n, false)
			if e != nil || !leaf(n) {
				out.Skipped++
				continue
			}
			out.Entries = append(out.Entries, Entry{n, s.Mode&unix.S_IFMT == unix.S_IFDIR, s.Size})
		}
	} else {
		return
	}
	out.Error = ""
	return
}
