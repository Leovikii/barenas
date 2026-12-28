package samba

import (
	settings "barenas/internal/config"
	"barenas/internal/native"
	"barenas/internal/storage"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"golang.org/x/sys/unix"
	"io"
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
)

const config = "/etc/samba/smb.conf"

type Request struct {
	Action   string `json:"action"`
	Revision string `json:"revision"`
	Share    Share  `json:"share"`
	User     string `json:"user"`
	Password string `json:"password"`
	Enabled  bool   `json:"enabled"`
}
type State struct {
	Installed bool             `json:"installed"`
	Failed    bool             `json:"failed"`
	Running   bool             `json:"running"`
	Targets   []storage.Target `json:"targets"`
	Shares    []Share          `json:"shares"`
	Users     []string         `json:"users"`
	Revision  string           `json:"revision"`
	Error     string           `json:"error,omitempty"`
}

func active(ctx context.Context, unit string) bool {
	return native.Systemctl(ctx, "is-active", "--quiet", unit)
}
func installed(path string) bool { _, err := os.Stat(path); return err == nil }
func status(ctx context.Context) (State, string, string, error) {
	s := State{Installed: installed("/usr/sbin/smbd"), Users: []string{}, Shares: []Share{}, Targets: []storage.Target{}}
	if !s.Installed {
		var err error
		s.Targets, err = storage.Targets(ctx)
		return s, "", "", err
	}
	hasDiscovery := installed("/usr/sbin/wsdd2")
	discovering := hasDiscovery && active(ctx, "wsdd2.service")
	s.Running, s.Failed = native.ServiceState(ctx, "smbd.service")

	data, err := os.ReadFile(config)
	if err != nil {
		return s, "", "", errors.New("无法读取 smb.conf")
	}
	base, shares, err := parse(string(data))
	if err != nil {
		return s, "", "", err
	}
	s.Shares = shares
	out, err := exec.CommandContext(ctx, "/usr/bin/pdbedit", "-L").Output()
	if err != nil {
		return s, "", "", errors.New("无法读取 Samba 用户")
	}
	local, err := localAccounts()
	if err != nil {
		return s, "", "", err
	}
	for _, row := range strings.Split(string(out), "\n") {
		name, _, ok := strings.Cut(row, ":")
		if ok && validUser(name) && ordinary(local[name]) {
			s.Users = append(s.Users, name)
		}
	}
	slices.Sort(s.Users)
	s.Targets, err = storage.Targets(ctx)
	if err != nil {
		return s, "", "", errors.New("无法核对挂载来源")
	}
	s.Revision = fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%s:%v:%t:%t:%t", data, s.Users, s.Running, hasDiscovery, discovering))))
	return s, string(data), base, nil
}

func Handle(ctx context.Context, r Request) State {
	if r.Action != "list" {
		lock, err := storage.Lock()
		if err != nil {
			return State{Error: err.Error()}
		}
		defer lock.Close()
	}
	s, before, base, err := status(ctx)
	if err == nil && r.Action != "list" {
		if r.Revision != s.Revision {
			err = errors.New("配置已变化，请刷新")
		} else {
			err = apply(ctx, s, r, before, base)
		}
		s = State{}
	}
	if err != nil {
		return State{Error: err.Error()}
	}
	return s
}
func toggle(ctx context.Context, unit string, on bool) error {
	action := "disable"
	if on {
		action = "enable"
	}
	if !native.Systemctl(ctx, action, "--now", unit) || active(ctx, unit) != on {
		return errors.New("服务状态未达到预期")
	}
	return nil
}
func apply(ctx context.Context, s State, r Request, before, base string) error {
	if !s.Installed {
		return errors.New("未安装 Samba")
	}
	switch r.Action {
	case "service":
		if err := toggle(ctx, "smbd.service", r.Enabled); err != nil {
			return err
		}
		if installed("/usr/sbin/wsdd2") && toggle(ctx, "wsdd2.service", r.Enabled) != nil {
			return errors.New("Windows 网络发现未能同步，请检查 wsdd2")
		}
		return nil
	case "add-user", "password", "remove-user":
		return account(ctx, s, r)
	case "create", "edit", "delete":
	default:
		return errors.New("无效共享操作")
	}
	sh := r.Share
	idx := slices.IndexFunc(s.Shares, func(x Share) bool { return strings.EqualFold(x.Name, sh.Name) })
	if (r.Action == "create") != (idx < 0) || idx >= 0 && s.Shares[idx].Name != sh.Name {
		return errors.New("共享不存在或已重名")
	}
	if r.Action == "delete" {
		s.Shares = slices.Delete(s.Shares, idx, idx+1)
	} else {
		if err := sh.validate(s.Users); err != nil {
			return err
		}
		if !slices.Contains(s.Targets, storage.Target{Path: sh.Path, Source: sh.Source}) {
			return errors.New("挂载来源已变化")
		}
		if idx < 0 {
			for _, row := range strings.Split(base, "\n") {
				if strings.EqualFold(strings.TrimSpace(row), "["+sh.Name+"]") {
					return errors.New("共享名已占用")
				}
			}
			s.Shares = append(s.Shares, sh)
		} else {
			s.Shares[idx] = sh
		}
	}
	next := compose(base, s.Shares)
	return writeConfig(ctx, before, next, sh, r.Action, s.Running)
}

func writeConfig(ctx context.Context, before, next string, sh Share, action string, running bool) error {
	fi, err := os.Lstat(config)
	if err != nil || !fi.Mode().IsRegular() {
		return errors.New("smb.conf 已变化，请刷新")
	}
	err = native.WriteFile(config, []byte(next), fi.Mode().Perm(), func(tmp string) error {
		if !native.Command(ctx, "/usr/bin/testparm", "-s", tmp) {
			return errors.New("testparm 校验失败")
		}
		if action != "delete" {
			if err := directory(ctx, sh); err != nil {
				return err
			}
		}
		data, err := os.ReadFile(config)
		if err != nil || string(data) != before {
			return errors.New("smb.conf 已变化，请刷新")
		}
		if native.WriteFile(config+".barenas.bak", data, 0600, nil) != nil {
			return errors.New("无法备份共享配置")
		}
		return nil
	})
	if err != nil {
		var fileError *os.PathError
		if errors.As(err, &fileError) {
			return errors.New("无法保存共享配置")
		}
		return err
	}
	if !running {
		return nil
	}
	if native.Systemctl(ctx, "reload", "smbd.service") && active(ctx, "smbd.service") && (action == "create" || native.Command(ctx, "/usr/bin/smbcontrol", "smbd", "close-share", sh.Name)) {
		return nil
	}
	ctx, cancel := native.Rollback()
	defer cancel()
	if data, err := os.ReadFile(config); err != nil || string(data) != next || os.Rename(config+".barenas.bak", config) != nil || os.Chmod(config, fi.Mode().Perm()) != nil || !native.Systemctl(ctx, "reload", "smbd.service") {
		return errors.New("加载失败，需核对 smb.conf")
	}
	return errors.New("加载失败，已恢复配置")
}

func ordinary(uid int) bool { return uid >= 1000 && uid < 65534 }
func localAccounts() (map[string]int, error) {
	data, err := os.ReadFile("/etc/passwd")
	if err != nil {
		return nil, errors.New("无法读取本机账号")
	}
	users := map[string]int{}
	for _, row := range strings.Split(string(data), "\n") {
		f := strings.Split(row, ":")
		if len(f) == 7 {
			uid, _ := strconv.Atoi(f[2])
			users[f[0]] = uid
		}
	}
	return users, nil
}
func usersGroup() bool {
	data, err := os.ReadFile("/etc/group")
	if err != nil {
		return false
	}
	for _, line := range strings.Split(string(data), "\n") {
		f := strings.Split(line, ":")
		if len(f) == 4 && f[0] == "users" {
			return f[2] == "100"
		}
	}
	return false
}
func ensureUser(ctx context.Context, name string) bool {
	users, err := localAccounts()
	if err != nil || !usersGroup() {
		return false
	}
	if uid, ok := users[name]; ok {
		return ordinary(uid) && native.Command(ctx, "/usr/sbin/usermod", "-aG", "users", name)
	}
	if !native.Command(ctx, "/usr/sbin/useradd", "--no-create-home", "--shell", "/usr/sbin/nologin", "-g", "users", name) {
		return false
	}
	users, err = localAccounts()
	return err == nil && ordinary(users[name])
}
func account(ctx context.Context, s State, r Request) error {
	if !validUser(r.User) || (r.Action == "add-user") == slices.Contains(s.Users, r.User) {
		return errors.New("用户名不可用")
	}
	if r.Action == "remove-user" {
		for _, sh := range s.Shares {
			if slices.Contains(sh.Readers, r.User) || slices.Contains(sh.Writers, r.User) {
				return errors.New("请先移除共享权限")
			}
		}
		if !native.Command(ctx, "/usr/bin/smbpasswd", "-x", r.User) {
			return errors.New("移除用户失败")
		}
		return nil
	}
	if len(r.Password) > 128 || !settings.ValidPassword(r.Password) {
		return errors.New("8 至 128 位，仅限英文字母、数字和半角标点，不含空格")
	}
	if r.Action == "add-user" && !ensureUser(ctx, r.User) {
		return errors.New("请检查普通用户 UID 和 users 组")
	}
	cmd := exec.CommandContext(ctx, "/usr/bin/smbpasswd", "-s", "-a", r.User)
	cmd.Stdin = strings.NewReader(r.Password + "\n" + r.Password + "\n")
	if cmd.Run() != nil {
		return errors.New("保存共享密码失败")
	}
	return nil
}
func directory(ctx context.Context, s Share) error {
	if !validSubpath(s.Subpath) || !usersGroup() {
		return errors.New("请检查子目录和 users 组")
	}
	fd, err := unix.Openat2(unix.AT_FDCWD, s.Path, &unix.OpenHow{Flags: unix.O_DIRECTORY | unix.O_CLOEXEC, Resolve: unix.RESOLVE_NO_SYMLINKS})
	if err != nil {
		return errors.New("无法打开挂载目录")
	}
	root := os.NewFile(uintptr(fd), s.Path)
	defer root.Close()
	targets, err := storage.Targets(ctx)
	if err != nil || !slices.Contains(targets, storage.Target{Path: s.Path, Source: s.Source}) {
		return errors.New("挂载来源已变化")
	}
	if s.Subpath == "" {
		if emptyRoot(root) {
			return grant(root)
		}
		return nil
	}
	return subdirectory(root, s.Subpath)
}

func openChild(parent *os.File, name string) (*os.File, error) {
	fd, err := unix.Openat2(int(parent.Fd()), name, &unix.OpenHow{Flags: unix.O_DIRECTORY | unix.O_CLOEXEC, Resolve: unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_XDEV | unix.RESOLVE_BENEATH})
	if err != nil {
		return nil, err
	}
	return os.NewFile(uintptr(fd), name), nil
}
func subdirectory(parent *os.File, path string) error {
	for _, part := range strings.Split(path, "/") {
		child, err := openChild(parent, part)
		if os.IsNotExist(err) {
			if unix.Mkdirat(int(parent.Fd()), part, 0700) != nil {
				return errors.New("无法建立共享目录")
			}
			child, err = openChild(parent, part)
			if err == nil {
				if err = grant(child); err != nil {
					child.Close()
					return err
				}
			}
		}
		if err != nil {
			return errors.New("子目录不可用，请检查符号链接或嵌套挂载")
		}
		defer child.Close()
		parent = child
	}
	return nil
}
func grant(dir *os.File) error {
	var st unix.Stat_t
	if unix.Fstat(int(dir.Fd()), &st) != nil || st.Uid != 0 || dir.Chown(-1, 100) != nil || dir.Chmod(os.ModeSetgid|0775) != nil || unix.Fstat(int(dir.Fd()), &st) != nil || st.Gid != 100 || st.Mode&07777 != 02775 {
		return errors.New("无法设置新目录权限")
	}
	return nil
}
func emptyRoot(dir *os.File) bool {
	var st unix.Stat_t
	if unix.Fstat(int(dir.Fd()), &st) != nil || st.Uid != 0 || st.Gid != 0 || st.Mode&07777 != 0755 {
		return false
	}
	names, err := dir.Readdirnames(2)
	if err == io.EOF {
		return true
	}
	var fs unix.Statfs_t
	if err != nil || len(names) != 1 || names[0] != "lost+found" || unix.Fstatfs(int(dir.Fd()), &fs) != nil || fs.Type != unix.EXT4_SUPER_MAGIC {
		return false
	}
	lost, err := openChild(dir, "lost+found")
	if err != nil {
		return false
	}
	defer lost.Close()
	if unix.Fstat(int(lost.Fd()), &st) != nil || st.Uid != 0 || st.Gid != 0 || st.Mode&07777 != 0700 {
		return false
	}
	_, err = lost.Readdirnames(1)
	return err == io.EOF
}
