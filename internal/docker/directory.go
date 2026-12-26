package docker

import (
	"barenas/internal/storage"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"
)

func overlaps(a, b string) bool {
	return a == b || strings.HasPrefix(a, b+"/") || strings.HasPrefix(b, a+"/")
}

func anchor(path, projectDir string, targets []storage.Target) (string, string) {
	for _, t := range targets {
		if rel, ok := strings.CutPrefix(path, t.Path+"/"); ok {
			return t.Path, rel
		}
	}
	if rel, ok := strings.CutPrefix(path, projectDir+"/"); ok {
		return projectDir, rel
	}
	return "", ""
}

// Start at an existing verified mount. Never create the mount point itself.
func checkDirectory(ctx context.Context, path string, uid int, create bool, projectDir string, targets []storage.Target) error {
	base, rel := anchor(path, projectDir, targets)
	if base == "" || rel == "" {
		return badPath
	}
	fd, err := unix.Openat2(unix.AT_FDCWD, base, &unix.OpenHow{Flags: unix.O_DIRECTORY | unix.O_CLOEXEC, Resolve: unix.RESOLVE_NO_SYMLINKS})
	if err != nil {
		return badPath
	}
	dir := os.NewFile(uintptr(fd), base)
	defer func() { dir.Close() }()
	parts := strings.Split(rel, "/")
	for i, part := range parts {
		if !segment.MatchString(part) {
			return badPath
		}
		parent := int(dir.Fd())
		created := false
		if create {
			err = unix.Mkdirat(parent, part, 0755)
			if err != nil && !errors.Is(err, unix.EEXIST) {
				return fmt.Errorf("无法创建目录 %s，请检查空间与权限", path)
			}
			created = err == nil
		}
		next, err := unix.Openat2(parent, part, &unix.OpenHow{Flags: unix.O_DIRECTORY | unix.O_CLOEXEC, Resolve: unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_XDEV})
		if err != nil {
			return badPath
		}
		dir.Close()
		dir = os.NewFile(uintptr(next), part)
		if created && i == len(parts)-1 && uid != 0 && dir.Chown(uid, uid) != nil {
			return badPath
		}
	}
	var fs unix.Statfs_t
	if unix.Fstatfs(int(dir.Fd()), &fs) != nil {
		return badPath
	}
	if fs.Bavail == 0 {
		return fmt.Errorf("可用空间不足：%s", path)
	}
	// An inherited descriptor checks the bind root under the image identity, including ACLs.
	cmd := exec.CommandContext(ctx, "/usr/bin/test", "-w", "/proc/self/fd/3", "-a", "-x", "/proc/self/fd/3")
	cmd.ExtraFiles = []*os.File{dir}
	if os.Getuid() != uid {
		cmd.SysProcAttr = &syscall.SysProcAttr{Credential: &syscall.Credential{Uid: uint32(uid), Gid: uint32(uid)}}
	}
	if fs.Flags&unix.ST_RDONLY != 0 || cmd.Run() != nil {
		return fmt.Errorf("容器账号 %d 无法写入 %s，请检查目录权限", uid, path)
	}
	return nil
}
