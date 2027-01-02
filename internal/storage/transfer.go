package storage

import (
	"barenas/internal/native"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"golang.org/x/sys/unix"
	"os"
	"os/exec"
	"slices"
	"syscall"
	"time"
)

type TransferProgress struct {
	Percent, Changed, Skipped int
	Rate                      int64
	Done                      bool
	Error                     string
}
type transfer struct {
	Files
	ctx                     context.Context
	progress                TransferProgress
	report                  func(TransferProgress)
	total, bytes, lastBytes int64
	last                    time.Time
}

var transferFailed = errors.New("传输失败，请检查空间、权限及文件状态")
var canceled = errors.New("任务已取消，已完成的项目不会回滚")

func (r Files) Transfer(ctx context.Context, report func(TransferProgress)) (out TransferProgress) {
	out.Done = true
	if !r.Valid() || (r.Action != "copy" && r.Action != "move") || !native.UsersGroup() {
		out.Error = badTransfer.Error()
		return
	}
	keys, e := Resources(r.From.Target, r.To.Target)
	if e != nil || !slices.Equal(keys, r.Resources) {
		out.Error = badFolder.Error()
		return
	}
	lock, e := Shared("transfer", keys)
	if e != nil {
		out.Error = e.Error()
		return
	}
	defer lock.Close()
	if now, err := Resources(r.From.Target, r.To.Target); err != nil || !slices.Equal(keys, now) {
		out.Error = badFolder.Error()
		return
	}
	volumes, e := targets(ctx, true)
	pools, pe := Pools()
	if e != nil || pe != nil || overlap(r.From.Path, r.To.Path, pools) {
		out.Error = badTransfer.Error()
		return
	}
	src, e := r.From.open(volumes)
	if e != nil {
		out.Error = badFolder.Error()
		return
	}
	defer src.Close()
	dst, e := r.To.open(volumes)
	if e != nil {
		out.Error = badFolder.Error()
		return
	}
	defer dst.Close()
	t := transfer{Files: r, ctx: ctx, report: report}
	return t.run(src, dst)
}

func (t *transfer) run(src, dst *os.File) TransferProgress {
	if t.Action == "copy" || t.From.Path != t.To.Path {
		for _, name := range t.Names {
			t.measure(int(src.Fd()), name)
		}
	}
	t.last = time.Now()
	for i, name := range t.Names {
		if t.ctx.Err() != nil {
			break
		}
		if e := t.item(int(src.Fd()), int(dst.Fd()), name); e != nil {
			if errors.Is(e, canceled) || errors.Is(e, context.Canceled) {
				t.progress.Error = canceled.Error()
			} else {
				t.progress.Error = transferFailed.Error()
			}
			break
		}
		if t.total == 0 {
			t.progress.Percent = (i + 1) * 100 / len(t.Names)
		}
		t.tick(0)
	}
	if t.ctx.Err() != nil && t.progress.Error == "" {
		t.progress.Error = canceled.Error()
	}
	if t.progress.Error == "" {
		t.progress.Percent = 100
	}
	t.progress.Done = true
	return t.progress
}
func (t *transfer) tick(extra int64) {
	elapsed := time.Since(t.last)
	if elapsed < 300*time.Millisecond {
		return
	}
	n := t.bytes + extra
	t.progress.Rate = max(0, int64(float64(n-t.lastBytes)/elapsed.Seconds()))
	if t.total > 0 {
		t.progress.Percent = min(99, int(float64(n)*100/float64(t.total)))
	}
	t.report(t.progress)
	t.lastBytes = n
	t.last = time.Now()
}
func (t *transfer) measure(parent int, name string) {
	if !leaf(name) || t.ctx.Err() != nil {
		return
	}
	f, st, e := child(parent, name, true)
	if e != nil {
		return
	}
	defer f.Close()
	if st.Mode&unix.S_IFMT == unix.S_IFREG {
		t.total += st.Size
		return
	}
	names, _ := f.Readdirnames(-1)
	for _, n := range names {
		if t.ctx.Err() != nil {
			return
		}
		t.measure(int(f.Fd()), n)
	}
}
func same(a, b unix.Stat_t) bool { return a.Ino == b.Ino && a.Dev == b.Dev }
func unchanged(parent int, n string, st unix.Stat_t) bool {
	_, now, e := child(parent, n, false)
	return e == nil && same(now, st) && now.Size == st.Size && now.Mtim == st.Mtim && now.Ctim == st.Ctim
}
func (t *transfer) skip() error { t.progress.Skipped++; return nil }
func (t *transfer) item(src, dst int, name string) error {
	if t.ctx.Err() != nil {
		return canceled
	}
	if !leaf(name) {
		return t.skip()
	}
	f, st, e := child(src, name, true)
	if e != nil {
		return t.skip()
	}
	defer f.Close()
	dir := st.Mode&unix.S_IFMT == unix.S_IFDIR
	_, old, e := child(dst, name, false)
	exists := e == nil
	if !exists && e != unix.ENOENT {
		return t.skip()
	}
	if exists && (!dir && !t.Replace || same(st, old) || st.Mode&unix.S_IFMT != old.Mode&unix.S_IFMT) {
		return t.skip()
	}
	flags := uint(unix.RENAME_NOREPLACE)
	if exists {
		flags = 0
	}
	moving := t.Action == "move"
	if moving && t.From.Path == t.To.Path && !(dir && exists) {
		if !unchanged(src, name, st) || exists && !unchanged(dst, name, old) {
			return t.skip()
		}
		err := unix.Renameat2(src, name, dst, name, flags)
		if err == nil {
			t.progress.Changed++
			return nil
		}
		if err == unix.EEXIST {
			return t.skip()
		}
		if err != unix.EXDEV {
			return err
		}
	}
	if dir {
		var to *os.File
		if exists {
			var cur unix.Stat_t
			to, cur, e = child(dst, name, true)
			if e != nil {
				return t.skip()
			}
			if !same(old, cur) {
				to.Close()
				return t.skip()
			}
		} else {
			to, e = folderAt(dst, name)
			if e != nil {
				return e
			}
			t.progress.Changed++
		}
		defer to.Close()
		names, e := f.Readdirnames(-1)
		if e != nil {
			return e
		}
		for _, n := range names {
			if err := t.item(int(f.Fd()), int(to.Fd()), n); err != nil {
				return err
			}
		}
		if moving && t.ctx.Err() == nil {
			_, cur, e := child(src, name, false)
			if e != nil || !same(st, cur) {
				return t.skip()
			}
			if err := unix.Unlinkat(src, name, unix.AT_REMOVEDIR); err != nil && err != unix.ENOTEMPTY {
				return err
			}
		}
		return nil
	}
	return t.copyFile(src, dst, name, f, st, old, flags)
}

// Only rsync the pinned regular file into a private directory. A user path
// never reaches rsync, and the old destination survives errors and cancellation.
func (t *transfer) copyFile(src, dst int, name string, f *os.File, st, old unix.Stat_t, flags uint) error {
	work := ".barenas-" + rand.Text()
	if e := unix.Mkdirat(dst, work, 0700); e != nil {
		return e
	}
	dir, info, e := child(dst, work, true)
	if e != nil {
		return e
	}
	defer dir.Close()
	if info.Mode&unix.S_IFMT != unix.S_IFDIR || info.Mode&077 != 0 || info.Uid != uint32(os.Geteuid()) {
		return badFolder
	}
	fd := int(dir.Fd())
	defer func() {
		unix.Unlinkat(fd, "data", 0)
		if _, cur, err := child(dst, work, false); err == nil && same(cur, info) {
			unix.Unlinkat(dst, work, unix.AT_REMOVEDIR)
		}
	}()
	cmd := exec.CommandContext(t.ctx, "rsync", "-aL", "--no-owner", "--no-group", "--no-perms", "--no-inc-recursive", "--info=progress2", "--inplace", "--", "/proc/self/fd/3", "data")
	cmd.Dir = fmt.Sprintf("/proc/self/fd/%d", fd)
	cmd.ExtraFiles = []*os.File{f}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return unix.Kill(-cmd.Process.Pid, unix.SIGKILL) }
	cmd.Env = []string{"PATH=/usr/bin:/bin", "LC_ALL=C"}
	if err := cmd.Start(); err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	ticker := time.NewTicker(350 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case e = <-done:
			if e != nil {
				if t.ctx.Err() != nil && (errors.Is(e, context.Canceled) || cmd.ProcessState != nil && cmd.ProcessState.ExitCode() == -1) {
					return canceled
				}
				return e
			}
			goto copied
		case <-ticker.C:
			if _, info, err := child(fd, "data", false); err == nil {
				t.tick(info.Size)
			}
		}
	}
copied:
	t.bytes += st.Size
	if t.ctx.Err() != nil {
		return canceled
	}
	data, s, e := child(fd, "data", true)
	if e != nil {
		return e
	}
	defer data.Close()
	if s.Mode&unix.S_IFMT != unix.S_IFREG || s.Size != st.Size || data.Chown(-1, 100) != nil || unix.Fchmod(int(data.Fd()), 0660|st.Mode&0110) != nil || data.Sync() != nil {
		return transferFailed
	}
	if t.ctx.Err() != nil {
		return canceled
	}
	if !unchanged(src, name, st) || flags == 0 && !unchanged(dst, name, old) {
		return t.skip()
	}
	if err := unix.Renameat2(fd, "data", dst, name, flags); err != nil {
		if err == unix.EEXIST {
			return t.skip()
		}
		return err
	}
	t.progress.Changed++
	if t.Action == "move" {
		if unix.Fsync(dst) != nil {
			return transferFailed
		}
		if !unchanged(src, name, st) {
			return t.skip()
		}
		return unix.Unlinkat(src, name, 0)
	}
	return nil
}
