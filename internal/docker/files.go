package docker

import (
	"barenas/internal/native"
	"barenas/internal/storage"
	templates "barenas/templates/docker"
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

var conflict = errors.New("项目已变化或名称冲突，请重新读取")
var qbitFiles = []string{"qBittorrent.conf", "categories.json"}

func (p project) preview(c *native.Changes, paths []string) error {
	dir := root + p.name
	c.Diff(dir+"/compose.yml", "", p.yaml)

	for _, path := range paths {
		if _, err := os.Lstat(path); os.IsNotExist(err) {
			c.Actions = append(c.Actions, "mkdir "+path)
		}
	}
	if p.name == "qbittorrent" {
		for _, file := range qbitFiles {
			data, err := templates.Files.ReadFile(p.name + "/" + file)
			if err != nil {
				return invalid
			}
			c.Diff(dir+"/config/qBittorrent/"+file, "", string(data))
		}
	}
	c.Actions = append(c.Actions, "docker compose up -d --wait")
	return nil
}

func (p project) deploy(ctx context.Context, paths []string, targets []storage.Target) error {
	dir := root + p.name
	stage, err := os.MkdirTemp(root, "."+p.name+"-")
	if err != nil {
		return conflict
	}
	published := false
	defer func() {
		if !published {
			os.RemoveAll(stage)
		}
	}()
	if os.WriteFile(stage+"/compose.yml", []byte(p.yaml), 0600) != nil {
		return conflict
	}
	uid := map[string]int{"qbittorrent": 911, "openlist": 1001}[p.name]
	for _, path := range paths {
		if rel, ok := strings.CutPrefix(path, dir+"/"); ok {
			path = stage + "/" + rel
		}
		if err := checkDirectory(ctx, path, uid, true, stage, targets); err != nil {
			return err
		}
	}
	if p.name == "qbittorrent" {
		dest := stage + "/config/qBittorrent"
		if os.Mkdir(dest, 0700) != nil {
			return badPath
		}
		for _, file := range qbitFiles {
			data, err := templates.Files.ReadFile(p.name + "/" + file)
			if err != nil || os.WriteFile(dest+"/"+file, data, 0600) != nil || os.Chown(dest+"/"+file, 911, 911) != nil {
				return badPath
			}
		}
		if os.Chown(dest, 911, 911) != nil {
			return badPath
		}
	}
	original, err := os.Lstat(stage)
	if err != nil {
		return conflict
	}
	if unix.Renameat2(unix.AT_FDCWD, stage, unix.AT_FDCWD, dir, unix.RENAME_NOREPLACE) != nil {
		return conflict
	}
	published = true
	// Leave time to check for partially created containers after a pull timeout.
	up, cancel := context.WithTimeout(ctx, 185*time.Second)
	defer cancel()
	if _, err = p.run(up, "up", "-d", "--wait"); err == nil {
		return nil
	}
	items, err := containers(ctx)
	if err == nil && containerStatus(p.name, items) == "" && p.backup(dir, stage, original) {
		return fmt.Errorf("部署失败，可重试。备份位于 %s", stage)
	}
	return errors.New("部署失败，配置已保留，请通过 SSH 检查")
}

func (p project) backup(dir, stage string, original os.FileInfo) bool {
	current, err := os.Lstat(dir)
	if err != nil || !os.SameFile(original, current) {
		return false
	}
	file := dir + "/compose.yml"
	info, err := os.Lstat(file)
	if err != nil || !info.Mode().IsRegular() || info.Size() != int64(len(p.yaml)) {
		return false
	}
	data, err := os.ReadFile(file)
	return err == nil && string(data) == p.yaml && unix.Renameat2(unix.AT_FDCWD, dir, unix.AT_FDCWD, stage, unix.RENAME_NOREPLACE) == nil
}
func vacant(name string) bool {
	info, e := os.Lstat(strings.TrimSuffix(root, "/"))
	if e != nil || !info.IsDir() || info.Sys().(*syscall.Stat_t).Uid != 0 || info.Mode().Perm()&0022 != 0 {
		return false
	}
	_, e = os.Lstat(root + name)
	return os.IsNotExist(e)
}
