package storage

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func line(v Volume) string {
	return fmt.Sprintf("UUID=%s %s %s defaults,nofail,nodev,nosuid 0 0", v.ID, v.Target, v.FS)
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
		if filepath.Clean(fields[1]) == v.Target || strings.HasPrefix(fields[1], v.Target+"/") || strings.Contains(fields[0], v.Target) || strings.Contains(fields[0], v.ID) || fields[0] == "/dev/"+v.Name {
			return "", errors.New("挂载点或设备已被其他配置引用")
		}
	}
	if v.Action == "unmount" {
		if !found {
			return "", errors.New("仅允许移除与预览一致的管理条目")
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
	f, err := os.CreateTemp("/etc", ".barenas-fstab-")
	if err != nil {
		return errors.New("无法写入 fstab 暂存文件")
	}
	defer os.Remove(f.Name())
	_, err = f.WriteString(after)
	if err == nil {
		err = f.Chmod(info.Mode().Perm())
	}
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err != nil || closeErr != nil {
		return errors.New("保存挂载配置失败")
	}
	if run(ctx, "/usr/bin/findmnt", "--verify", "--tab-file", f.Name()) != nil {
		return errors.New("挂载配置校验失败")
	}
	data, err := os.ReadFile(path)
	if err != nil || string(data) != before {
		return errors.New("fstab 已变化，请重新预览")
	}
	backup, err := os.CreateTemp("/etc", ".barenas-backup-")
	if err != nil {
		return errors.New("无法备份 fstab")
	}
	_, err = backup.Write(data)
	if err == nil {
		err = backup.Sync()
	}
	if closeErr := backup.Close(); err != nil || closeErr != nil {
		os.Remove(backup.Name())
		return errors.New("备份 fstab 失败")
	}
	if os.Rename(backup.Name(), "/etc/fstab.barenas.bak") != nil || os.Rename(f.Name(), path) != nil {
		return errors.New("替换 fstab 失败")
	}
	return nil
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

func changeMount(ctx context.Context, before string, v Volume) error {
	after, err := editTable(before, v)
	if err != nil {
		return err
	}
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
		if run(ctx, "/usr/bin/systemctl", "stop", unit) != nil || !mountMatches(stopped) {
			return errors.New("卸载失败，请检查占用和依赖")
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
		if stop && run(ctx, "/usr/bin/systemctl", "start", unit) != nil {
			return errors.New("已卸载，配置更新失败，重新挂载失败")
		}
		return err
	}
	ready := run(ctx, "/usr/bin/systemctl", "daemon-reload") == nil
	attempted := 0
	for _, m := range pending {
		if !ready || verifyUUID(ctx, m) != nil {
			ready = false
			break
		}
		attempted++
		ready = run(ctx, "/usr/bin/systemctl", "start", mountUnit(m.Target)) == nil && mounted(m)
	}
	if ready && (!start || run(ctx, "/usr/bin/systemctl", "start", unit) == nil) && mountMatches(v) {
		return nil
	}
	rollback, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if start && mountMatches(v) {
		if run(rollback, "/usr/bin/systemctl", "stop", unit) != nil {
			return errors.New("挂载状态异常，无法安全回滚")
		}
	}
	for i := attempted - 1; i >= 0; i-- {
		m := pending[i]
		if mounted(m) && run(rollback, "/usr/bin/systemctl", "stop", mountUnit(m.Target)) != nil {
			return errors.New("挂载状态异常，无法安全回滚")
		}
		m.Action = "unmount"
		if !mountMatches(m) {
			return errors.New("挂载状态异常，无法安全回滚")
		}
	}
	if replaceTable(rollback, after, before) != nil || run(rollback, "/usr/bin/systemctl", "daemon-reload") != nil {
		return errors.New("挂载失败，配置回滚未完成，请检查 fstab")
	}
	if stop && run(rollback, "/usr/bin/systemctl", "start", unit) != nil {
		return errors.New("配置已回滚，重新挂载失败")
	}
	return errors.New("操作失败，挂载配置已回滚")
}
