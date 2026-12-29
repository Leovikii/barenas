package main

import (
	"barenas/internal/docker"
	"barenas/internal/maintenance"
	"barenas/internal/native"
	"barenas/internal/power"
	"barenas/internal/samba"
	"barenas/internal/storage"
	"barenas/internal/update"
	"barenas/internal/ups"
	"context"
	"encoding/json"
	"io"
	"os"
	"slices"
	"time"
)

func main() {
	if len(os.Args) == 3 && os.Args[1] == "self-update" {
		ctx, cancel := context.WithTimeout(context.Background(), 590*time.Second)
		defer cancel()
		if !update.Worker(ctx, os.Args[2]) {
			os.Exit(1)
		}
		return
	}

	var request struct {
		storage.Check
		Components *native.Selection
		SelfUpdate *string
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
	timeout := 200 * time.Second
	if request.Docker != nil {
		timeout = 300 * time.Second
	}
	if request.Components != nil || request.SelfUpdate != nil {
		timeout = 600 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	var result any
	if request.Components != nil || request.SelfUpdate != nil {
		var state storage.Result
		lock, err := storage.Lock()
		if err != nil {
			state.Error = err.Error()
		} else {
			defer lock.Close()
			if request.SelfUpdate != nil {
				state.Error = update.Start(ctx, *request.SelfUpdate)
			} else {
				state.Error = install(ctx, *request.Components)
			}
		}
		result = state
	} else if request.Logs != nil {
		maintenance.Logs(ctx, *request.Logs, os.Stdout)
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
func install(ctx context.Context, r native.Selection) string {
	status, e := native.Components(ctx)
	if e != nil || !status.Allows(r) {
		return "组件状态已变化，请刷新"
	}
	if !status.DockerSource && slices.ContainsFunc(r.Packages, func(p string) bool { return slices.Contains(status.Features["docker"], p) }) && docker.PrepareSource() != nil {
		return "无法配置 Docker 软件源"
	}
	if e := native.Install(ctx, r.Packages); e != nil {
		return e.Error()
	}
	after, e := native.Components(ctx)
	if e != nil || slices.ContainsFunc(r.Packages, func(p string) bool { return !after.Installed[p] }) {
		return "无法确认组件安装结果，请刷新"
	}
	return ""
}
