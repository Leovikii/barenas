package docker

import (
	"barenas/internal/native"
	"barenas/internal/storage"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"os/user"
	"strconv"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"
)

var appUID = map[string]int{"qbittorrent": 911, "openlist": 912}

func checkUser(uid int) error {
	if uid == 0 {
		return nil
	}
	_, err := user.LookupId(strconv.Itoa(uid))
	var unknown user.UnknownUserIdError
	if !errors.As(err, &unknown) || !native.UsersGroup() {
		return fmt.Errorf("请检查宿主 UID %d 是否被占用及 users 组编号是否为 100", uid)
	}
	return nil
}

type denied struct{ blocks []storage.Block }

func (d *denied) Error() string { return "容器无法读写以下目录，请检查权限" }

func anchor(path, projectDir string, targets []storage.Target) (string, string) {
	for _, t := range targets {
		if path == t.Path {
			return t.Path, ""
		}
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
	if base == "" || rel == "" && (path != base || base == projectDir) {
		return badPath
	}
	fd, err := unix.Openat2(unix.AT_FDCWD, base, &unix.OpenHow{Flags: unix.O_DIRECTORY | unix.O_CLOEXEC, Resolve: unix.RESOLVE_NO_SYMLINKS})
	if err != nil {
		return badPath
	}
	dir := os.NewFile(uintptr(fd), base)
	defer func() { dir.Close() }()
	var parts []string
	if rel != "" {
		parts = strings.Split(rel, "/")
	}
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
		if created && uid != 0 {
			if base != projectDir {
				if dir.Chown(-1, 100) != nil || unix.Fchmod(next, 02775) != nil {
					return badPath
				}
			} else if i == len(parts)-1 && (dir.Chown(uid, 100) != nil || dir.Chmod(0700) != nil) {
				return badPath
			}
		}
	}
	var fs unix.Statfs_t
	if unix.Fstatfs(int(dir.Fd()), &fs) != nil {
		return badPath
	}
	if fs.Bavail == 0 {
		return fmt.Errorf("可用空间不足：%s", path)
	}
	var blocks []storage.Block
	check := func(dir *os.File, path string) error {
		// An inherited descriptor checks the bind root under the image identity, including ACLs.
		cmd := exec.CommandContext(ctx, "/usr/bin/test", "-r", "/proc/self/fd/3", "-a", "-w", "/proc/self/fd/3", "-a", "-x", "/proc/self/fd/3")
		cmd.ExtraFiles = []*os.File{dir}
		if os.Getuid() != uid {
			cmd.SysProcAttr = &syscall.SysProcAttr{Credential: &syscall.Credential{Uid: uint32(uid), Gid: 100}}
		}
		if fs.Flags&unix.ST_RDONLY != 0 {
			return badPath
		}
		if cmd.Run() != nil {
			st, err := dir.Stat()
			if err != nil || ctx.Err() != nil {
				return badPath
			}
			blocks = append(blocks, storage.Block{Code: "permission", Path: path, Name: fmt.Sprintf("%d:100 / %04o", uid, st.Sys().(*syscall.Stat_t).Mode&07777)})
		}
		return nil
	}
	if err := check(dir, path); err != nil {
		return err
	}
	if uid == 911 && base != projectDir && rel != "qbittorrent/incomplete" {
		for _, category := range []string{"Anime", "JAV", "Moive", "TV Show", "Webrip"} {
			fd, err := unix.Openat2(int(dir.Fd()), category, &unix.OpenHow{Flags: unix.O_DIRECTORY | unix.O_CLOEXEC, Resolve: unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_XDEV})
			if errors.Is(err, unix.ENOENT) {
				continue
			}
			if err != nil {
				return badPath
			}
			child := os.NewFile(uintptr(fd), category)
			err = check(child, path+"/"+category)
			child.Close()
			if err != nil {
				return err
			}
		}
	}
	if len(blocks) > 0 {
		return &denied{blocks}
	}
	return nil
}
