package main

import (
	"barenas/internal/docker"
	"barenas/internal/maintenance"
	"barenas/internal/native"
	"barenas/internal/power"
	"barenas/internal/samba"
	"barenas/internal/storage"
	"barenas/internal/ups"
	"context"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"slices"
	"time"
)

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Second)
	defer cancel()
	var request struct {
		storage.Check
		Preview    bool
		Components *native.Selection
		Logs       *maintenance.Request
		Power      *power.Request
		Operation  *storage.Operation
		UPS        *ups.Request
		Samba      *samba.Request
		Docker     *docker.Request
	}
	decoder := json.NewDecoder(io.LimitReader(os.Stdin, 262144))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&request) != nil {
		os.Exit(1)
	}
	var result any
	if request.Preview {
		var c native.Changes
		switch {
		case request.Power != nil && slices.Contains([]string{"wol", "idle", "auto"}, request.Power.Action):
			request.Power.Preview = &c
			c.Error = power.Handle(ctx, *request.Power).Error
		case request.UPS != nil && slices.Contains([]string{"setup", "apply"}, request.UPS.Action):
			request.UPS.Preview = &c
			c.Error = ups.Handle(ctx, *request.UPS).Error
		case request.Samba != nil && slices.Contains([]string{"create", "edit", "delete"}, request.Samba.Action):
			request.Samba.Preview = &c
			c.Error = samba.Handle(ctx, *request.Samba).Error
		case request.Docker != nil && slices.Contains([]string{"save", "deploy", "update", "delete"}, request.Docker.Action):
			request.Docker.Preview = &c
			c.Error = docker.Handle(ctx, *request.Docker, func(string) {}).Error
		default:
			c.Error = "请求格式错误"
		}
		result = c
	} else if request.Components != nil {
		var state storage.Result
		lock, err := storage.Lock()
		if err != nil {
			state.Error = err.Error()
		} else {
			defer lock.Close()
			if !install(ctx, *request.Components) {
				state.Error = "安装失败或组件已变化，请刷新并检查 APT 日志"
			}
		}
		result = state
	} else if request.Logs != nil {
		if request.Logs.Project != "" {
			docker.Logs(ctx, *request.Logs, os.Stdout)
		} else {
			maintenance.Logs(ctx, *request.Logs, os.Stdout)
		}
		return
	} else if request.Power != nil {
		result = power.Handle(ctx, *request.Power)
	} else if request.UPS != nil {
		result = ups.Handle(ctx, *request.UPS)
	} else if request.Docker != nil {
		result = docker.Handle(ctx, *request.Docker, func(stage string) {
			if json.NewEncoder(os.Stdout).Encode(map[string]string{"Stage": stage}) != nil {
				cancel()
			}
		})
	} else if request.Samba != nil {
		result = samba.Handle(ctx, *request.Samba)
	} else if request.Operation != nil {
		result = storage.Execute(ctx, *request.Operation)
	} else {
		result = storage.Inspect(ctx, request.Check)
	}
	if json.NewEncoder(os.Stdout).Encode(result) != nil {
		os.Exit(1)
	}
}
func install(ctx context.Context, r native.Selection) bool {
	status, e := native.Components(ctx)
	if e != nil || !status.Matches(r) {
		return false
	}
	if slices.Contains(r.Features, "docker") && !status.DockerSource && docker.PrepareSource() != nil {
		return false
	}
	idle := slices.Contains(r.Packages, "hd-idle")
	ctl := func(args ...string) bool {
		return exec.CommandContext(ctx, "/usr/bin/systemctl", append(args, "hd-idle.service")...).Run() == nil
	}
	// Prevent the package's default policy from reaching all disks.
	if idle {
		if _, err := os.Lstat("/run/systemd/system/hd-idle.service"); !os.IsNotExist(err) || !ctl("mask", "--runtime") {
			return false
		}
	}
	ok := native.Install(ctx, r.Packages)
	if idle {
		if !ctl("unmask", "--runtime") {
			return false
		}
		if _, err := os.Stat("/usr/sbin/hd-idle"); err == nil && !ctl("disable", "--now") {
			return false
		}
	}
	after, e := native.Components(ctx)
	return ok && e == nil && !slices.ContainsFunc(r.Packages, func(p string) bool { return !after.Installed[p] })
}
