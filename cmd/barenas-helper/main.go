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
	"log"
	"net"
	"os"
	"slices"
	"time"
)

func main() {
	log.SetFlags(0)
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
		Components  *native.Selection
		SelfUpdate  *string
		Logs        *maintenance.Request
		Timezone    *power.ZoneChange
		System      *string
		Power       *power.Request
		Operation   *storage.Operation
		Files       *storage.Files
		Permissions *storage.Permissions
		UPS         *ups.Request
		Samba       *samba.Request
		Docker      *docker.Request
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
	transfer := request.Files != nil && (request.Files.Action == "move" || request.Files.Action == "copy")
	if request.Permissions != nil || transfer {
		timeout = 24 * time.Hour
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	start := time.Now()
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
				state.Error = install(ctx, *request.Components, func(p native.Installation) {
					if err := json.NewEncoder(os.Stdout).Encode(p); err != nil {
						log.Print("component progress unavailable")
					}
				})
			}
		}
		result = state
	} else if request.Logs != nil {
		if st, err := os.Stdin.Stat(); err == nil && st.Mode()&os.ModeSocket != 0 {
			go func() { var b [1]byte; os.Stdin.Read(b[:]); cancel() }()
		}
		maintenance.Logs(ctx, *request.Logs, os.Stdout)
		return
	} else if request.Timezone != nil {
		result = storage.Result{Error: power.SetTimezone(ctx, *request.Timezone)}
	} else if request.System != nil {
		action := *request.System
		accepted := false
		reason := power.System(ctx, action, func() error {
			err := json.NewEncoder(os.Stdout).Encode(storage.Result{})
			accepted = err == nil
			return err
		})
		maintenance.Audit("power", action, start, reason)
		if !accepted {
			json.NewEncoder(os.Stdout).Encode(storage.Result{Error: reason})
		}
		return
	} else if request.Power != nil {
		result = power.Handle(ctx, *request.Power)
	} else if request.UPS != nil {
		result = ups.Handle(ctx, *request.UPS, func(stage string) {
			if json.NewEncoder(os.Stdout).Encode(ups.State{Stage: stage}) != nil {
				log.Print("UPS progress unavailable")
			}
		})
	} else if request.Docker != nil {
		result = docker.Handle(ctx, *request.Docker, func(stage string) {
			if json.NewEncoder(os.Stdout).Encode(map[string]string{"Stage": stage}) != nil {
				cancel()
			}
		})
	} else if request.Samba != nil {
		result = samba.Handle(ctx, *request.Samba)
	} else if request.Files != nil && !transfer {
		listing := request.Files.Browse(ctx)
		request.Files.Audit(start, listing.Error)
		result = listing
	} else if request.Permissions != nil || transfer {
		if path := os.Getenv("NOTIFY_SOCKET"); path != "" {
			conn, err := net.DialTimeout("unixgram", path, time.Second)
			if err != nil {
				os.Exit(1)
			}
			_, err = conn.Write([]byte("EXTEND_TIMEOUT_USEC=86430000000"))
			conn.Close()
			if err != nil {
				os.Exit(1)
			}
		}
		if transfer {
			go func() { var b [1]byte; os.Stdin.Read(b[:]); cancel() }()
			enc := json.NewEncoder(os.Stdout)
			last := request.Files.Transfer(ctx, func(p storage.TransferProgress) {
				if enc.Encode(p) != nil {
					cancel()
				}
			})
			request.Files.Audit(start, last.Error)
			if enc.Encode(last) != nil {
				os.Exit(1)
			}
			return
		}
		var last storage.Progress
		enc := json.NewEncoder(os.Stdout)
		err := request.Permissions.Apply(ctx, func(p storage.Progress) {
			last = p
			if enc.Encode(p) != nil {
				cancel()
			}
		})
		last.Done = true
		if err != nil {
			last.Error = err.Error()
		}
		result = last
	} else if request.Operation != nil {
		result = storage.Execute(ctx, *request.Operation, func() error { return json.NewEncoder(os.Stdout).Encode(storage.Result{Accepted: true}) })
	} else {
		result = storage.Inspect(ctx, request.Check)
	}
	switch v := result.(type) {
	case power.State:
		maintenance.Audit("power", request.Power.Action, start, v.Error)
	case ups.State:
		maintenance.Audit("ups", request.UPS.Action, start, v.Error)
	case samba.State:
		maintenance.Audit("samba", request.Samba.Action, start, v.Error)
	case docker.State:
		maintenance.Audit("docker", request.Docker.Action, start, v.Error)
	case storage.Progress:
		maintenance.Audit("storage", "permissions", start, v.Error)
	case storage.Result:
		if request.Timezone != nil {
			maintenance.Audit("timezone", "apply", start, v.Error)
		} else if request.Operation != nil {
			maintenance.Audit("storage", request.Operation.Volume.Action, start, v.Error)
		} else if request.Components != nil {
			maintenance.Audit("components", "install", start, v.Error)
		} else {
			maintenance.Audit("barenas", "update", start, v.Error)
		}
	}
	if json.NewEncoder(os.Stdout).Encode(result) != nil {
		os.Exit(1)
	}
}
func install(ctx context.Context, r native.Selection, report func(native.Installation)) string {
	status, e := native.Components(ctx)
	if e != nil || !status.Allows(r) {
		return "组件状态已变化，请刷新"
	}
	if !status.DockerSource && slices.ContainsFunc(r.Packages, func(p string) bool { return slices.Contains(status.Features["docker"], p) }) && docker.PrepareSource() != nil {
		return "无法配置 Docker 软件源"
	}
	if e := native.Install(ctx, r.Packages, report); e != nil {
		return e.Error()
	}
	after, e := native.Components(ctx)
	if e != nil || slices.ContainsFunc(r.Packages, func(p string) bool { return !after.Installed[p] }) {
		return "无法确认组件安装结果，请刷新"
	}
	return ""
}
