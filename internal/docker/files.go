package docker

import (
	"barenas/internal/native"
	"barenas/internal/storage"
	templates "barenas/templates/docker"
	"cmp"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"
)

var conflict = errors.New("项目已变化或名称冲突，请重新读取")

func trusted(path string, dir bool) bool {
	f, e := os.Lstat(path)
	return e == nil && f.IsDir() == dir && (dir || f.Mode().IsRegular()) && f.Sys().(*syscall.Stat_t).Uid == 0 && f.Mode().Perm()&0022 == 0
}
func read(name string) (Config, string, error) {
	var c Config
	path := root + name
	if !nameOK.MatchString(name) || !trusted(filepath.Clean(root), true) || !trusted(path, true) {
		return c, "", conflict
	}
	for file, dst := range map[string]*string{"compose.yml": &c.YAML, ".env": &c.Env} {
		f := path + "/" + file
		if _, err := os.Lstat(f); file == ".env" && os.IsNotExist(err) {
			continue
		}
		if !trusted(f, false) {
			return c, "", conflict
		}
		h, err := os.Open(f)
		if err != nil {
			return c, "", conflict
		}
		b, err := io.ReadAll(io.LimitReader(h, 32769))
		h.Close()
		if err != nil || len(b) > 32768 || strings.ContainsRune(string(b), 0) {
			return c, "", invalid
		}
		*dst = string(b)
	}
	return c, fmt.Sprintf("%x", sha256.Sum256([]byte(c.YAML+"\x00"+c.Env))), nil
}
func save(r Request) error {
	dir := root + r.Name
	if r.Revision == "" {
		if !trusted(filepath.Clean(root), true) || os.Mkdir(dir, 0755) != nil {
			return conflict
		}
	} else if _, rev, e := read(r.Name); e != nil || rev != r.Revision {
		return conflict
	}
	stage, err := os.MkdirTemp(dir, ".save-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	files := []string{".env", "compose.yml"}
	for i, data := range []string{r.Env, r.YAML} {
		if err := os.WriteFile(stage+"/"+files[i], []byte(data), 0600); err != nil {
			return err
		}
	}
	if r.Revision != "" {
		if _, rev, e := read(r.Name); e != nil || rev != r.Revision {
			return conflict
		}
		if err := os.Link(dir+"/.env", stage+"/old.env"); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	if err = os.Rename(stage+"/.env", dir+"/.env"); err != nil {
		return err
	}
	if err = os.Rename(stage+"/compose.yml", dir+"/compose.yml"); err != nil {
		if e := os.Rename(stage+"/old.env", dir+"/.env"); os.IsNotExist(e) {
			os.Remove(dir + "/.env")
		} else if e != nil {
			return errors.New("环境变量恢复失败，请核对 .env")
		}
		return err
	}
	return nil
}

var segment = regexp.MustCompile(`^[\pL\pN_][\pL\pN_ .-]*$`)

func subdirectory(path string) (string, error) {
	if path == "" {
		return "", nil
	}
	if len(path) > 240 {
		return "", badPath
	}
	for _, part := range strings.Split(path, "/") {
		if !segment.MatchString(part) || strings.TrimSpace(part) != part {
			return "", badPath
		}
	}
	return path, nil
}
func preset(r Request, targets []storage.Target) (string, error) {
	if r.Template != "qbittorrent" && r.Template != "peerbanhelper" && r.Template != "openlist" {
		return "", invalid
	}
	for _, path := range []string{r.Disk, r.Cache} {
		if path == "" {
			continue
		}
		found := false
		for _, t := range targets {
			if path == t.Path {
				found = true
			}
		}
		if !found {
			return "", badPath
		}
	}
	b, err := templates.Files.ReadFile(r.Template + "/compose.yml")
	if err != nil {
		return "", invalid
	}
	y := string(b)
	dir, err := subdirectory(r.Directory)
	if err != nil {
		return "", err
	}
	cache, err := subdirectory(r.CacheDirectory)
	if err != nil {
		return "", err
	}
	if r.Template == "qbittorrent" {
		if r.Disk == "" {
			return "", badPath
		}
		y = strings.Replace(y, "${DOWNLOADS_PATH:?Select a mounted download directory}", r.Disk+"/"+cmp.Or(dir, "Downloads"), 1)
		if r.Cache != "" {
			y = strings.Replace(y, "./incomplete", r.Cache+"/"+cmp.Or(cache, r.Name+"/incomplete"), 1)
		} else if cache != "" {
			y = strings.Replace(y, "./incomplete", "./"+cache, 1)
		}
		if r.Alternate {
			y = strings.Replace(y, "    ports:\n      - \"8080:8080\"", "    environment:\n      WEBUI_PORT: \"8081\"\n    ports:\n      - \"8081:8081\"", 1)
		}
	} else if r.Disk != "" {
		y = strings.Replace(y, "./data", r.Disk+"/"+cmp.Or(dir, r.Name+"/data"), 1)
	} else if dir != "" {
		y = strings.Replace(y, "./data", "./"+dir, 1)
	}
	return y, nil
}

var qbitFiles = []string{"qBittorrent.conf", "categories.json"}

func prepare(ctx context.Context, p project, paths []string, targets []storage.Target, c Config, create bool, preview *native.Changes) error {
	// Recognize only exact generated files, including projects saved before deployment.
	for name := range p.model.Services {
		req := Request{Name: p.name, Template: name}
		for _, v := range p.model.Services[name].Volumes {
			base, rel := anchor(v.Source, root+p.name, targets)
			if base == root+p.name {
				base = ""
			}
			switch v.Target {
			case "/storage", "/app/data", "/opt/openlist/data":
				req.Disk, req.Directory = base, rel
			case "/downloads_temp":
				req.Cache, req.CacheDirectory = base, rel
			}
		}
		req.Alternate = strings.Contains(c.YAML, "WEBUI_PORT")
		y, e := preset(req, targets)
		if e != nil || y != c.YAML {
			continue
		}
		if preview != nil {
			for _, path := range paths {
				if _, err := os.Lstat(path); os.IsNotExist(err) {
					preview.Actions = append(preview.Actions, "mkdir "+path)
				}
			}
			if name == "qbittorrent" {
				dir := root + p.name + "/config"
				entries, err := os.ReadDir(dir)
				if os.IsNotExist(err) || err == nil && len(entries) == 0 {
					for _, file := range qbitFiles {
						data, err := templates.Files.ReadFile(name + "/" + file)
						if err != nil {
							return err
						}
						preview.Diff(dir+"/qBittorrent/"+file, "", string(data))
					}
				}
			}
			return nil
		}
		uid := map[string]int{"qbittorrent": 911, "openlist": 1001}[name]
		for _, path := range paths {
			if e := checkDirectory(ctx, path, uid, create, root+p.name, targets); e != nil {
				return e
			}
		}
		if !create || name != "qbittorrent" {
			break
		}
		dir := root + p.name + "/config"
		entries, err := os.ReadDir(dir)
		if err != nil {
			return badPath
		}
		if len(entries) > 0 {
			break
		}
		dest := dir + "/qBittorrent"
		dir, err = os.MkdirTemp(root+p.name, ".qbit-")
		if err != nil {
			return badPath
		}
		defer os.RemoveAll(dir)
		for _, file := range qbitFiles {
			data, err := templates.Files.ReadFile(name + "/" + file)
			if err != nil || os.WriteFile(dir+"/"+file, data, 0600) != nil || os.Chown(dir+"/"+file, 911, 911) != nil {
				return badPath
			}
		}
		if os.Chown(dir, 911, 911) != nil || unix.Renameat2(unix.AT_FDCWD, dir, unix.AT_FDCWD, dest, unix.RENAME_NOREPLACE) != nil {
			return badPath
		}
	}
	for _, path := range paths {
		if f, err := os.Lstat(path); err != nil || !f.IsDir() {
			return badPath
		}
	}
	return nil
}
