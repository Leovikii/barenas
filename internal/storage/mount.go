package storage

import (
	"barenas/internal/native"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

func line(v Volume) string {
	return fmt.Sprintf("UUID=%s %s %s defaults,nofail,nodev,nosuid 0 0", v.ID, v.Target, v.FS)
}

func references(source, target string) bool {
	for part := range strings.SplitSeq(source, ":") {
		path := filepath.Clean(part)
		if path == target || strings.HasPrefix(path, target+"/") {
			return true
		}
	}
	return false
}
func editTable(before string, v Volume) (string, error) {
	if v.Pool != nil {
		return poolTable(before, v)
	}
	rows := strings.SplitAfter(before, "\n")
	found := false
	for i, row := range rows {
		text, _, _ := strings.Cut(row, "#")
		fields := strings.Fields(text)
		if len(fields) < 2 {
			continue
		}
		if v.Action == "unmount" && strings.TrimSpace(row) == line(v) && !found {
			rows[i] = ""
			found = true
			continue
		}
		if references(fields[1], v.Target) || references(fields[0], v.Target) || strings.Contains(fields[0], v.ID) || fields[0] == "/dev/"+v.Name {
			return "", errors.New("挂载点或设备已被其他配置引用")
		}
	}
	if v.Action == "unmount" {
		if !found {
			return "", errors.New("仅允许移除匹配的管理条目")
		}
		return strings.Join(rows, ""), nil
	}
	if before != "" && !strings.HasSuffix(before, "\n") {
		before += "\n"
	}
	return before + line(v) + "\n", nil
}

func replaceTable(ctx context.Context, before, after string) error {
	path := "/etc/fstab"
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() {
		return errors.New("fstab 不是常规文件")
	}
	err = native.WriteFile(path, []byte(after), info.Mode().Perm(), func(tmp string) error {
		if run(ctx, "/usr/bin/findmnt", "--verify", "--tab-file", tmp) != nil {
			return errors.New("挂载配置校验失败")
		}
		data, e := os.ReadFile(path)
		if e != nil || string(data) != before {
			return errors.New("fstab 已变化，请刷新")
		}
		if native.WriteFile(path+".barenas.bak", data, 0600, nil) != nil {
			return errors.New("备份 fstab 失败")
		}
		return nil
	})
	var fileError *os.PathError
	if errors.As(err, &fileError) {
		return errors.New("保存挂载配置失败")
	}
	return err
}

func mountMatches(v Volume) bool {
	data, err := os.ReadFile("/proc/1/mountinfo")
	if err != nil {
		return false
	}
	for _, row := range strings.Split(string(data), "\n") {
		fields := strings.Fields(row)
		if len(fields) < 7 || fields[4] != v.Target {
			continue
		}
		_, tail, ok := strings.Cut(row, " - ")
		parts := strings.Fields(tail)
		if v.FS == "mergerfs" {
			return v.Action != "delete" && v.Action != "unmount" && ok && len(parts) >= 2 && parts[0] == "fuse.mergerfs" && parts[1] == strings.TrimPrefix(v.Target, "/srv/")
		}
		return v.Action != "unmount" && ok && len(parts) >= 2 && parts[0] == v.FS && parts[1] == "/dev/"+v.Name
	}
	return v.Action == "unmount" || v.Action == "delete"
}

func mounted(v Volume) bool        { v.Action = "mount"; return mountMatches(v) }
func mountUnit(path string) string { return strings.ReplaceAll(path[1:], "/", "-") + ".mount" }

func prepareMount(ctx context.Context, v Volume) error {
	if err := emptyTarget(v.Target); err != nil {
		return err
	}
	if !mountMatches(Volume{Target: v.Target, Action: "unmount"}) {
		return errors.New("挂载状态不匹配")
	}
	if err := os.Mkdir(v.Target, 0755); err != nil && !os.IsExist(err) {
		return errors.New("无法创建挂载目录")
	}
	if v.Pool == nil {
		return verifyUUID(ctx, v)
	}
	return nil
}

func changeMount(ctx context.Context, before, after string, v Volume) error {
	var err error
	unit := mountUnit(v.Target)
	var pending []Volume
	if v.Pool != nil {
		pending = v.Pool.Mounts
	}
	stop := v.Action == "unmount" || v.Action == "delete" || v.Action == "update"
	start := v.Action == "mount" || v.Action == "create" || v.Action == "update"
	if stop {
		stopped := v
		stopped.Action = "unmount"
		if !native.Systemctl(ctx, "stop", unit) || !mountMatches(stopped) {
			return errors.New("卸载失败，请关闭占用文件的程序后重试")
		}
	} else {
		if err = prepareMount(ctx, v); err != nil {
			return err
		}
		for _, m := range pending {
			if err = prepareMount(ctx, m); err != nil {
				return err
			}
		}
	}
	if err = replaceTable(ctx, before, after); err != nil {
		rollback, cancel := native.Rollback()
		defer cancel()
		if stop && !native.Systemctl(rollback, "start", unit) {
			return errors.New("已卸载，配置更新失败，重新挂载失败")
		}
		return err
	}
	ready := native.Systemctl(ctx, "daemon-reload")
	attempted := 0
	for _, m := range pending {
		if !ready || verifyUUID(ctx, m) != nil {
			ready = false
			break
		}
		attempted++
		ready = native.Systemctl(ctx, "start", mountUnit(m.Target)) && mounted(m)
	}
	if ready && (!start || native.Systemctl(ctx, "start", unit)) && mountMatches(v) {
		return nil
	}
	rollback, cancel := native.Rollback()
	defer cancel()
	if start && mountMatches(v) {
		if !native.Systemctl(rollback, "stop", unit) {
			return errors.New("挂载状态异常，无法安全回滚")
		}
	}
	for i := attempted - 1; i >= 0; i-- {
		m := pending[i]
		if mounted(m) && !native.Systemctl(rollback, "stop", mountUnit(m.Target)) {
			return errors.New("挂载状态异常，无法安全回滚")
		}
		m.Action = "unmount"
		if !mountMatches(m) {
			return errors.New("挂载状态异常，无法安全回滚")
		}
	}
	if replaceTable(rollback, after, before) != nil || !native.Systemctl(rollback, "daemon-reload") {
		return errors.New("挂载失败，配置回滚未完成，请检查 fstab")
	}
	if stop && !native.Systemctl(rollback, "start", unit) {
		return errors.New("配置已回滚，重新挂载失败")
	}
	return errors.New("操作失败，挂载配置已回滚")
}
