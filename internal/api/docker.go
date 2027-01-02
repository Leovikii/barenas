package api

import (
	"barenas/internal/config"
	"barenas/internal/docker"
	"barenas/internal/maintenance"
	"barenas/internal/storage"
	"context"
	"encoding/json"
	"net/http"
	"time"
)

func (s *Server) docker(w http.ResponseWriter, r *http.Request) {
	req := docker.Request{Action: "list"}
	if r.Method == "GET" && r.URL.Query().Has("presets") {
		req.Action = "presets"
	}
	if r.Method == "POST" {
		req.Action = ""
		if config.Decode(http.MaxBytesReader(w, r.Body, 131072), &req) != nil {
			fail(w, 400, "请求格式错误")
			return
		}
		if !req.ValidCredentials() {
			fail(w, 400, "WebUI 用户名或密码无效")
			return
		}
		if req.Action != "deploy" && req.Action != "redeploy" && req.Action != "enable" && req.Action != "disable" {
			fail(w, 400, "请求格式错误")
			return
		}
		defer s.notifyStorage()
	}
	deploy := req.Action == "deploy" || req.Action == "redeploy"
	if deploy && !docker.IsPreset(req.Template) {
		fail(w, 400, "预设无效")
		return
	}
	var j *job
	async := false
	if deploy {
		keys, err := req.MountResources()
		if err != nil {
			fail(w, 409, err.Error())
			return
		}
		req.Resources = keys
		resources := append([]string{"docker", "zone"}, keys...)
		// Existing Compose may also bind the previous volume.
		if req.Action == "redeploy" {
			resources = append(resources, "data")
		}
		j = s.admit(w, "docker", req.Template, req.Action, resources...)
		if j == nil {
			return
		}
		async = accepted(w, r, j)
		if req.Credentials != nil {
			timer := time.AfterFunc(5*time.Minute, func() {
				s.mu.Lock()
				defer s.mu.Unlock()
				if j.Waiting {
					s.finishLocked(j, "部署凭据已过期，请重新确认")
					j.ready <- false
				}
			})
			defer timer.Stop()
		}
		if !<-j.ready {
			req.Credentials = nil
			if !async && j.Error != "" {
				fail(w, 409, j.Error)
			} else if !async {
				w.WriteHeader(204)
			}
			return
		}
		r = r.WithContext(context.WithoutCancel(r.Context()))
	} else if r.Method == "POST" {
		req.Resources = nil
		j = s.admit(w, "docker-service", "Docker", req.Action, "docker")
		if j == nil {
			return
		}
	}
	if j != nil && !deploy {
		async = accepted(w, r, j)
		r = r.WithContext(context.WithoutCancel(r.Context()))
	}
	start := time.Now()
	var state docker.State
	code, reason := contact(r, map[string]any{"docker": req}, 315*time.Second, nil, func(d *json.Decoder) error {
		return s.readDocker(d, &state, j)
	})
	if code != 0 {
		if !async {
			fail(w, code, reason)
		}
		if j != nil {
			s.finish(j, reason)
		}
		return
	}
	if r.Method == "POST" {
		if j != nil {
			s.mu.Lock()
			j.Blocks = state.Blocks
			s.finishLocked(j, state.Error)
			s.mu.Unlock()
		}
		maintenance.Audit("docker", req.Action, start, state.Error)
	}
	if async {
		return
	}
	if state.Error != "" {
		send(w, 409, storage.Result{Error: state.Error, Blocks: state.Blocks})
		return
	}
	send(w, 200, state)
}

func (s *Server) readDocker(d *json.Decoder, state *docker.State, j *job) error {
	for {
		var frame docker.State
		if err := d.Decode(&frame); err != nil {
			return err
		}
		if frame.Stage == "" {
			*state = frame
			return nil
		}

		if j != nil {
			s.stage(j, frame.Stage)
		}
	}
}
