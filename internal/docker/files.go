package docker

import (
	"barenas/internal/config"
	"barenas/internal/native"
	"barenas/internal/storage"
	templates "barenas/templates/docker"
	"context"
	"crypto/rand"
	"crypto/sha512"
	"encoding/base64"
	"errors"
	"fmt"
	"golang.org/x/crypto/pbkdf2"
	"os"
	"regexp"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

var conflict = errors.New("项目已变化或名称冲突，请重新读取")
var qbitFiles = []string{"qBittorrent.conf", "categories.json"}

type Credentials struct{ Username, Password string }

var webUser = regexp.MustCompile("^[A-Za-z0-9_.-]{1,64}$")

func (r Request) ValidCredentials() bool {
	c := r.Credentials
	return c == nil || r.Action == "deploy" && r.Template == "qbittorrent" && webUser.MatchString(c.Username) && config.ValidPassword(c.Password)
}
func (c Credentials) preferences() string {
	salt := make([]byte, 16)
	rand.Read(salt)
	key := pbkdf2.Key([]byte(c.Password), salt, 100000, 64, sha512.New)
	encode := base64.StdEncoding.EncodeToString
	return fmt.Sprintf("\nWebUI\\Username=%s\nWebUI\\Password_PBKDF2=\"@ByteArray(%s:%s)\"\n", c.Username, encode(salt), encode(key))
}
func (p project) deploy(ctx context.Context, paths []string, targets []storage.Target, credentials *Credentials) error {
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
	uid := appUID[p.name]
	for _, path := range paths {
		if rel, ok := strings.CutPrefix(path, dir+"/"); ok {
			path = stage + "/" + rel
		}
		owner := uid
		if p.name == "qbittorrent" && path == stage+"/modcache" {
			owner = 0
		}
		if err := checkDirectory(ctx, path, owner, true, stage, targets); err != nil {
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
			if file == "qBittorrent.conf" {
				data = append(data, credentials.preferences()...)
			}
			if err != nil || os.WriteFile(dest+"/"+file, data, 0600) != nil || os.Chown(dest+"/"+file, 911, 100) != nil {
				return badPath
			}
		}
		if os.Chown(dest, 911, 100) != nil {
			return badPath
		}
	}
	if unix.Renameat2(unix.AT_FDCWD, stage, unix.AT_FDCWD, dir, unix.RENAME_NOREPLACE) != nil {
		return conflict
	}
	published = true
	return p.launch(ctx)
}
func (p project) launch(ctx context.Context) error {
	// Leave time to check for partially created containers after a pull timeout.
	up, cancel := context.WithTimeout(ctx, 185*time.Second)
	defer cancel()
	err := p.start(ctx, up)
	if err == nil {
		return nil
	}
	rollback, stop := native.Rollback()
	defer stop()
	items, e := containers(rollback)
	actual, _, ok := current(p.name)
	if e == nil && containerStatus(p.name, items) == "" && ok && actual == p {
		return fmt.Errorf("%w。项目已保留，未发现容器，可手动重试", err)
	}
	return fmt.Errorf("%w。请保留现场，通过 SSH 检查容器和项目", err)
}
func (p project) start(ctx, up context.Context) error {
	if _, err := p.run(up, "up", "-d", "--wait"); err != nil {
		return err
	}
	return p.checkUI(ctx)
}
func vacant(name string) bool {
	info, e := os.Lstat(strings.TrimSuffix(root, "/"))
	if e != nil || !info.IsDir() || info.Sys().(*syscall.Stat_t).Uid != 0 || info.Mode().Perm()&0022 != 0 {
		return false
	}
	_, e = os.Lstat(root + name)
	return os.IsNotExist(e)
}
