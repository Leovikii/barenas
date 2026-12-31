package api

import (
	"barenas/internal/config"
	"barenas/internal/docker"
	"barenas/internal/maintenance"
	"barenas/internal/storage"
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
	if deploy && !s.beginTask(w, "docker", req.Template) {
		return
	}
	start := time.Now()
	var state docker.State
	if !exchange(w, r, map[string]any{"docker": req}, 315*time.Second, func(d *json.Decoder) error {
		return s.readDocker(d, &state)
	}) {
		if deploy {
			s.finishTask("操作结果未知，请刷新后检查", nil)
		}
		return
	}
	if r.Method == "POST" {
		if deploy {
			s.finishTask(state.Error, nil)
		}
		maintenance.Audit("docker", req.Action, start, state.Error)
	}
	if state.Error != "" {
		send(w, 409, storage.Result{Error: state.Error, Blocks: state.Blocks})
		return
	}
	send(w, 200, state)
}

func (s *Server) readDocker(d *json.Decoder, state *docker.State) error {
	for {
		var frame docker.State
		if err := d.Decode(&frame); err != nil {
			return err
		}
		if frame.Stage == "" {
			*state = frame
			return nil
		}

		s.mu.Lock()
		s.task.Stage = frame.Stage
		s.notify()
		s.mu.Unlock()
	}
}
