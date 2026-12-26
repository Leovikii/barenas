package samba

import (
	"barenas/internal/native"
	"barenas/internal/storage"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"syscall"
)

const config = "/etc/samba/smb.conf"

type Request struct {
	Preview  *native.Changes `json:"-"`
	Action   string          `json:"action"`
	Revision string          `json:"revision"`
	Share    Share           `json:"share"`
	User     string          `json:"user"`
	Password string          `json:"password"`
	Enabled  bool            `json:"enabled"`
}
type State struct {
	Installed          bool             `json:"installed"`
	Failed             bool             `json:"failed"`
	Running            bool             `json:"running"`
	Discovery          bool             `json:"discovery"`
	DiscoveryInstalled bool             `json:"discoveryInstalled"`
	Targets            []storage.Target `json:"targets"`
	Shares             []Share          `json:"shares"`
	Users              []string         `json:"users"`
	Revision           string           `json:"revision"`
	Error              string           `json:"error,omitempty"`
}

func command(ctx context.Context, bin string, args ...string) bool {
	return exec.CommandContext(ctx, bin, args...).Run() == nil
}
func active(ctx context.Context, unit string) bool {
	return command(ctx, "/usr/bin/systemctl", "is-active", "--quiet", unit)
}
func installed(path string) bool { _, err := os.Stat(path); return err == nil }
func status(ctx context.Context) (State, string, string, error) {
	s := State{Installed: installed("/usr/sbin/smbd"), DiscoveryInstalled: installed("/usr/sbin/wsdd2"), Users: []string{}, Shares: []Share{}, Targets: []storage.Target{}}
	if !s.Installed {
		var err error
		s.Targets, err = storage.Targets(ctx)
		return s, "", "", err
	}
	s.Running, s.Failed = native.ServiceState(ctx, "smbd.service")
	s.Discovery = s.DiscoveryInstalled && active(ctx, "wsdd2.service")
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
	local := localAccounts()
	for _, row := range strings.Split(string(out), "\n") {
		name, _, ok := strings.Cut(row, ":")
		if ok && validName(name) && local[name].uid > 0 {
			s.Users = append(s.Users, name)
		}
	}
	slices.Sort(s.Users)
	s.Targets, err = storage.Targets(ctx)
	if err != nil {
		return s, "", "", errors.New("无法核对挂载来源")
	}
	s.Revision = fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%s:%v:%t:%t", data, s.Users, s.Running, s.Discovery))))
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
		// The install may create paths not writable in this unit's original mount namespace.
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
	if !command(ctx, "/usr/bin/systemctl", action, "--now", unit) || active(ctx, unit) != on {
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
		return toggle(ctx, "smbd.service", r.Enabled)
	case "discovery":
		if !s.DiscoveryInstalled {
			return errors.New("未安装 wsdd2")
		}
		return toggle(ctx, "wsdd2.service", r.Enabled)
	case "add-user", "password", "remove-user":
		return account(ctx, s, r)
	case "create", "edit", "delete":
	default:
		return errors.New("无效共享操作")
	}
	sh := r.Share
	idx := slices.IndexFunc(s.Shares, func(x Share) bool { return x.Name == sh.Name })
	if (r.Action == "create") != (idx < 0) {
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
	if c := r.Preview; c != nil {
		c.Diff(config, before, next)
		if r.Action != "delete" {
			c.Actions = append(c.Actions, sh.Path+"/"+sh.Name)
		}
		if s.Running {
			c.Actions = append(c.Actions, "systemctl reload smbd")
		}
		return nil
	}
	return writeConfig(ctx, before, next, sh, r.Action, s.Running)
}

func stage(data string) (string, error) {
	f, err := os.CreateTemp("/etc/samba/", ".smb-")
	if err != nil {
		return "", err
	}
	_, err = f.WriteString(data)
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		os.Remove(f.Name())
		return "", err
	}
	return f.Name(), nil
}
func writeConfig(ctx context.Context, before, next string, sh Share, action string, running bool) error {
	tmp, err := stage(next)
	if err != nil {
		return errors.New("无法暂存共享配置")
	}
	defer os.Remove(tmp)
	if !command(ctx, "/usr/bin/testparm", "-s", tmp) {
		return errors.New("testparm 校验失败")
	}
	if action != "delete" {
		if err := directory(ctx, sh); err != nil {
			return err
		}
	}
	backup, err := stage(before)
	if err != nil {
		return errors.New("无法备份共享配置")
	}
	defer os.Remove(backup)
	data, err := os.ReadFile(config)
	fi, statErr := os.Lstat(config)
	if err != nil || statErr != nil || !fi.Mode().IsRegular() || string(data) != before {
		return errors.New("smb.conf 已变化，请刷新")
	}
	if os.Chmod(tmp, fi.Mode().Perm()) != nil || os.Rename(backup, config+".barenas.bak") != nil || os.Rename(tmp, config) != nil {
		return errors.New("无法保存共享配置")
	}
	if !running {
		return nil
	}
	if command(ctx, "/usr/bin/systemctl", "reload", "smbd.service") && active(ctx, "smbd.service") && (action == "create" || command(ctx, "/usr/bin/smbcontrol", "smbd", "close-share", sh.Name)) {
		return nil
	}
	if data, err = os.ReadFile(config); err != nil || string(data) != next || os.Rename(config+".barenas.bak", config) != nil || os.Chmod(config, fi.Mode().Perm()) != nil || !command(ctx, "/usr/bin/systemctl", "reload", "smbd.service") {
		return errors.New("加载失败，需核对 smb.conf")
	}
	return errors.New("加载失败，已恢复配置")
}

type accountID struct{ uid, gid int }

func localAccounts() map[string]accountID {
	groups, err := os.ReadFile("/etc/group")
	if err != nil {
		return nil
	}
	users, err := os.ReadFile("/etc/passwd")
	if err != nil {
		return nil
	}
	return managedUsers(string(groups), string(users))
}
func managedUsers(groups, users string) map[string]accountID {
	var group int
	for _, row := range strings.Split(groups, "\n") {
		f := strings.Split(row, ":")
		if len(f) == 4 && f[0] == "bnsfiles" {
			group, _ = strconv.Atoi(f[2])
			break
		}
	}
	if group <= 0 {
		return nil
	}
	ids := map[string]accountID{}
	for _, row := range strings.Split(users, "\n") {
		f := strings.Split(row, ":")
		if len(f) != 7 || f[5] != "/nonexistent" || f[6] != "/usr/sbin/nologin" {
			continue
		}
		uid, e1 := strconv.Atoi(f[2])
		gid, e2 := strconv.Atoi(f[3])
		if e1 == nil && e2 == nil && uid > 0 && gid == group {
			ids[f[0]] = accountID{uid, gid}
		}
	}
	if ids["bnsfiles"].uid == 0 {
		return nil
	}
	return ids
}
func ensureUser(ctx context.Context, name string) bool {
	if localAccounts()[name].uid > 0 {
		return true
	}
	args := []string{"--system", "--no-create-home", "--no-log-init", "--home-dir", "/nonexistent", "--shell", "/usr/sbin/nologin"}
	if name == "bnsfiles" {
		args = append(args, "--user-group")
	} else {
		args = append(args, "--gid", "bnsfiles")
	}
	return command(ctx, "/usr/sbin/useradd", append(args, name)...) && localAccounts()[name].uid > 0
}
func account(ctx context.Context, s State, r Request) error {
	if !validName(r.User) || (r.Action == "add-user") == slices.Contains(s.Users, r.User) {
		return errors.New("用户名不可用")
	}
	if r.Action == "remove-user" {
		for _, sh := range s.Shares {
			if slices.Contains(sh.Readers, r.User) || slices.Contains(sh.Writers, r.User) {
				return errors.New("请先移除共享权限")
			}
		}
		if !command(ctx, "/usr/bin/smbpasswd", "-x", r.User) {
			return errors.New("移除用户失败")
		}
		return nil
	}
	if len(r.Password) < 8 || len(r.Password) > 128 || strings.ContainsAny(r.Password, "\r\n\x00") {
		return errors.New("密码需为 8 至 128 字节，不能包含换行")
	}
	if !ensureUser(ctx, "bnsfiles") || !ensureUser(ctx, r.User) {
		return errors.New("无法创建专用账号，请检查系统重名")
	}
	cmd := exec.CommandContext(ctx, "/usr/bin/smbpasswd", "-s", "-a", r.User)
	cmd.Stdin = strings.NewReader(r.Password + "\n" + r.Password + "\n")
	if cmd.Run() != nil {
		return errors.New("保存共享密码失败")
	}
	return nil
}
func directory(ctx context.Context, s Share) error {
	if !ensureUser(ctx, "bnsfiles") {
		return errors.New("共享账号不可用")
	}
	owner, ok := localAccounts()["bnsfiles"]
	if !ok {
		return errors.New("共享账号无效")
	}
	root, err := os.OpenRoot(s.Path)
	if err != nil {
		return errors.New("无法打开挂载目录")
	}
	defer root.Close()
	targets, err := storage.Targets(ctx)
	if err != nil || !slices.Contains(targets, storage.Target{Path: s.Path, Source: s.Source}) {
		return errors.New("挂载来源已变化")
	}
	if err = root.Mkdir(s.Name, 0700); err == nil {
		dir, openErr := root.OpenFile(s.Name, os.O_RDONLY|syscall.O_DIRECTORY|syscall.O_NOFOLLOW, 0)
		if openErr != nil {
			return errors.New("新目录不可用")
		}
		defer dir.Close()
		if dir.Chown(owner.uid, owner.gid) != nil {
			return errors.New("无法设置新目录权限")
		}
	} else if !os.IsExist(err) {
		return errors.New("无法建立共享目录")
	}
	info, err := root.Lstat(s.Name)
	if err != nil || !info.IsDir() || int(info.Sys().(*syscall.Stat_t).Uid) != owner.uid {
		return errors.New("目录已存在且不属于共享账号")
	}
	return nil
}
