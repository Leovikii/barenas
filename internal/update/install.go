package update

import (
	"barenas/internal/native"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
)

const ResultPath = "/run/barenas-update.json"

type Result struct {
	Version string
	Stage   string
	Error   string
}

func Start(ctx context.Context, tag string) string {
	if !Valid(tag) {
		return "无效的更新版本"
	}
	err := exec.CommandContext(ctx, "/usr/bin/systemd-run", "--quiet", "--unit=barenas-apt.service", "--property=RuntimeMaxSec=600", "--collect", "--wait", "--setenv=DEBIAN_FRONTEND=noninteractive", "/usr/libexec/barenas-helper", "self-update", tag).Run()
	var result Result
	if b, e := os.ReadFile(ResultPath); e == nil && json.Unmarshal(b, &result) == nil && result.Version == tag && result.Error != "" {
		return result.Error
	}
	if err != nil {
		return "更新失败，请检查 barenas-apt.service 日志"
	}
	return ""
}

func Worker(ctx context.Context, tag string) bool {
	if os.Geteuid() != 0 || !Valid(tag) {
		return false
	}
	result := Result{Version: tag}
	result.Error = install(ctx, tag, func(stage string) bool {
		result.Stage = stage
		data, err := json.Marshal(result)
		return err == nil && native.WriteFile(ResultPath, data, 0644, nil) == nil
	})
	result.Stage = ""
	data, err := json.Marshal(result)
	return err == nil && native.WriteFile(ResultPath, data, 0644, nil) == nil && result.Error == ""
}

func checksum(sums, name, digest string) bool {
	found := false
	for line := range strings.Lines(sums) {
		fields := strings.Fields(line)
		if len(fields) == 2 && fields[1] == name {
			if found || fields[0] != digest {
				return false
			}
			found = true
		}
	}
	return found
}

func verify(ctx context.Context, path, tag, arch string) bool {
	v := strings.Replace(tag, "-", "~", 1)
	for field, want := range map[string]string{"Package": "barenas", "Architecture": arch, "Version": v} {
		out, err := exec.CommandContext(ctx, "/usr/bin/dpkg-deb", "-f", path, field).Output()
		if err != nil || strings.TrimSpace(string(out)) != want {
			return false
		}
	}
	out, err := exec.CommandContext(ctx, "/usr/bin/dpkg-query", "-W", "-f=${Version}", "barenas").Output()
	return err == nil && len(out) > 0 && exec.CommandContext(ctx, "/usr/bin/dpkg", "--compare-versions", v, "gt", string(out)).Run() == nil
}

func install(ctx context.Context, tag string, report func(string) bool) string {
	if !report("download") {
		return "无法创建更新文件"
	}
	arch, e := architecture(ctx)
	var body strings.Builder
	var r Release
	if e != nil || download(ctx, releases+"/tags/"+tag, &body, 1<<20) != nil || json.Unmarshal([]byte(body.String()), &r) != nil || Best([]Release{r}, arch, true).Version != tag {
		return "无法核实官方发布版本"
	}
	dir, e := os.MkdirTemp("", "barenas-update-")
	if e != nil {
		return "无法创建更新目录"
	}
	defer os.RemoveAll(dir)
	name := filename(tag, arch)
	base := "https://github.com/" + repo + "/releases/download/" + tag + "/"
	var sums strings.Builder
	if download(ctx, base+"SHA256SUMS", &sums, 65536) != nil {
		return "下载校验文件失败"
	}
	path := dir + "/" + name
	f, e := os.Create(path)
	if e != nil {
		return "无法创建更新文件"
	}
	h := sha256.New()
	e = download(ctx, base+name, io.MultiWriter(f, h), 256<<20)
	if f.Close() != nil || e != nil {
		return "下载更新包失败"
	}
	if !report("verify") {
		return "无法创建更新文件"
	}
	if !checksum(sums.String(), name, fmt.Sprintf("%x", h.Sum(nil))) {
		return "更新包 SHA-256 校验失败"
	}
	if !verify(ctx, path, tag, arch) {
		return "更新包名称、架构或版本校验失败"
	}
	if !report("install") {
		return "无法创建更新文件"
	}
	cmd := exec.CommandContext(ctx, "/usr/bin/apt-get", "install", "--no-remove", "-y", path)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	if cmd.Run() != nil {
		return "更新失败，请检查 barenas-apt.service 日志"
	}
	return ""
}
