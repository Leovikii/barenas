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
	"time"
)

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Second)
	defer cancel()
	var request struct {
		storage.Check
		Tools     *native.ToolRequest
		Logs      *maintenance.Request
		Power     *power.Request
		Operation *storage.Operation
		UPS       *ups.Request
		Samba     *samba.Request
		Docker    *docker.Request
	}
	decoder := json.NewDecoder(io.LimitReader(os.Stdin, 262144))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&request) != nil {
		os.Exit(1)
	}
	var result any
	if request.Tools != nil {
		var state storage.Result
		lock, err := storage.Lock()
		if err != nil {
			state.Error = err.Error()
		} else {
			defer lock.Close()
			if !native.InstallTools(ctx, *request.Tools) {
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
