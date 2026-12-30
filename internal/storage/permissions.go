package storage

import (
	"barenas/internal/native"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

type Permissions struct {
	Target
	Subpath string
}

type Progress struct {
	Processed, Changed, Skipped int
	Done                        bool
	Error                       string
}

func (r Permissions) Valid() bool {
	id, ok := strings.CutPrefix(r.Source, "UUID=")
	return ok && uuid.MatchString(id) && mountPoint.MatchString(r.Path) && native.ValidSubpath(r.Subpath) && !slices.Contains(strings.Split(r.Subpath, "/"), "lost+found")
}

func (r Permissions) Apply(ctx context.Context, report func(Progress)) error {
	if !r.Valid() || !native.UsersGroup() {
		return errors.New("请检查子目录和 users 组")
	}
	lock, err := Lock()
	if err != nil {
		return err
	}
	defer lock.Close()
	targets, err := Targets(ctx)
	if err != nil || !slices.Contains(targets, r.Target) {
		return unsafeDisk
	}
	root, err := unix.Openat2(unix.AT_FDCWD, r.Path, &unix.OpenHow{Flags: unix.O_DIRECTORY | unix.O_CLOEXEC, Resolve: unix.RESOLVE_NO_SYMLINKS})
	if err != nil {
		return unsafeDisk
	}
	defer unix.Close(root)
	var volume, dev unix.Stat_t
	if unix.Fstat(root, &volume) != nil || unix.Stat("/dev/disk/by-uuid/"+r.Source[5:], &dev) != nil || dev.Mode&unix.S_IFMT != unix.S_IFBLK || volume.Dev != dev.Rdev || volume.Ino == 0 {
		return unsafeDisk
	}
	path := r.Subpath
	if path == "" {
		path = "."
	}
	var count Progress
	last := time.Now()
	count.visit(ctx, root, path, 100, r.Subpath == "", func() {
		if time.Since(last) >= 500*time.Millisecond {
			report(count)
			last = time.Now()
		}
	})
	report(count)
	if ctx.Err() != nil {
		return errors.New("统一权限已中断，部分项目可能已修改")
	}
	if count.Processed == count.Skipped {
		return errors.New("无法处理所选目录，请检查挂载、权限和 ACL")
	}
	return nil
}

func (p *Progress) visit(ctx context.Context, parent int, name string, gid int, whole bool, tick func()) {
	if ctx.Err() != nil {
		return
	}
	p.Processed++
	tick()
	if name == "lost+found" {
		p.Skipped++
		return
	}
	fd, err := unix.Openat2(parent, name, &unix.OpenHow{Flags: unix.O_PATH | unix.O_CLOEXEC, Resolve: unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_XDEV | unix.RESOLVE_BENEATH})
	if err != nil {
		p.Skipped++
		return
	}
	var st unix.Stat_t
	err = unix.Fstat(fd, &st)
	dir := st.Mode&unix.S_IFMT == unix.S_IFDIR
	if err != nil || p.Processed == 1 && !dir || st.Mode&05000 != 0 || !dir && (st.Mode&unix.S_IFMT != unix.S_IFREG || st.Nlink != 1 && !whole || st.Mode&02000 != 0) {
		unix.Close(fd)
		p.Skipped++
		return
	}
	// Reopen the pinned inode only after excluding devices, sockets and FIFOs.
	f, err := os.Open(fmt.Sprintf("/proc/self/fd/%d", fd))
	unix.Close(fd)
	if err != nil {
		p.Skipped++
		return
	}
	defer f.Close()
	fd = int(f.Fd())
	for _, key := range []string{"system.posix_acl_access", "system.posix_acl_default", "security.capability"} {
		if _, err := unix.Fgetxattr(fd, key, nil); err != unix.ENODATA && err != unix.ENOTSUP {
			p.Skipped++
			return
		}
	}
	mode := st.Mode&07777 | 0060
	if dir {
		mode |= 02070
	}
	if int(st.Gid) != gid || mode != st.Mode&07777 {
		if int(st.Gid) != gid && f.Chown(-1, gid) != nil {
			p.Skipped++
			return
		}
		p.Changed++
		if unix.Fchmod(fd, mode) != nil {
			p.Skipped++
			return
		}
	}
	if !dir {
		return
	}
	for ctx.Err() == nil {
		names, err := f.Readdirnames(128)
		for _, child := range names {
			p.visit(ctx, fd, child, gid, whole, tick)
		}
		if err != nil {
			if err != io.EOF {
				p.Skipped++
			}
			return
		}
	}
}
