package api

import (
	"barenas/internal/docker"
	"barenas/internal/maintenance"
	"barenas/internal/native"
	"barenas/internal/samba"
	"barenas/internal/ups"
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"time"
)

func (s *Server) components(w http.ResponseWriter, r *http.Request) {
	if r.Method == "GET" {
		status, err := native.Components(r.Context())
		if err != nil {
			fail(w, 503, err.Error())
			return
		}
		s.mu.Lock()
		status.Installation = s.installation
		s.mu.Unlock()
		if !status.Installation.Running {
			status.Installation.Running, _ = native.ServiceState(r.Context(), "barenas-apt.service")
		}
		send(w, 200, status)
		return
	}
	var selection struct {
		native.Selection
		Next string
	}
	if !input(w, r, &selection) {
		return
	}
	if selection.Next != "" {
		status, err := native.Components(r.Context())
		feature := map[string]string{"ups": "nut", "docker": "docker", "samba": "samba"}[selection.Next]
		required := status.Features[feature]
		if err != nil || len(required) == 0 || !status.Allows(selection.Selection) ||
			slices.ContainsFunc(selection.Packages, func(p string) bool { return !slices.Contains(required, p) }) ||
			slices.ContainsFunc(required, func(p string) bool { return !status.Installed[p] && !slices.Contains(selection.Packages, p) }) {
			fail(w, 400, "组件状态无效")
			return
		}
	}
	start := time.Now()
	j := s.admit(w, "components", "", selection.Next)
	if j == nil {
		return
	}
	s.mu.Lock()
	s.installation = native.Installation{Running: true}
	s.changedTasks()
	s.mu.Unlock()
	var reason string
	r = r.WithContext(context.WithoutCancel(r.Context()))
	ok := exchange(w, r, map[string]any{"components": selection.Selection}, 625*time.Second, func(d *json.Decoder) error {
		for {
			var frame native.Installation
			if err := d.Decode(&frame); err != nil {
				return err
			}
			if !frame.Running {
				reason = frame.Error
				return nil
			}
			s.mu.Lock()
			s.installation = frame
			j.Stage = frame.Group
			j.Index = frame.Index
			j.Total = frame.Total
			s.changedTasks()
			s.mu.Unlock()
		}
	})
	if !ok {
		reason = "操作结果未知，请刷新后检查"
	}
	s.mu.Lock()
	s.installation.Running = false
	s.installation.Error = reason
	s.changedTasks()
	s.mu.Unlock()
	if ok && reason == "" && selection.Next != "" {
		s.stage(j, "verify")
		if e := s.continueInstall(r, j, selection.Next); e != "" {
			reason = "组件已安装，后续操作未完成：" + e
		}
	}
	s.finish(j, reason)
	s.notifyStorage()
	maintenance.Audit("components", "install", start, reason)
	if !ok {
		return
	}
	if reason != "" {
		fail(w, 409, reason)
		return
	}
	w.WriteHeader(204)
}
func (s *Server) continueInstall(r *http.Request, j *job, next string) string {
	run := func(req, state any) string {
		_, e := contact(r, map[string]any{next: req}, 225*time.Second, nil, func(d *json.Decoder) error {
			if u, ok := state.(*ups.State); ok {
				return s.readUPS(d, u, j)
			}
			return d.Decode(state)
		})
		return e
	}
	switch next {
	case "ups":
		var u ups.State
		if e := run(ups.Request{Action: "list"}, &u); e != "" {
			return e
		}
		if u.Error != "" {
			return u.Error
		}
		if u.Monitor && u.Values["ups.status"] != "" {
			return ""
		}
		if !u.Installed || u.Device != "" || u.Monitor {
			return "UPS 配置已变化，请刷新"
		}
		if e := run(ups.Request{Action: "setup", Revision: u.Revision}, &u); e != "" {
			return e
		}
		return u.Error
	case "docker":
		var d docker.State
		if e := run(docker.Request{Action: "list"}, &d); e != "" {
			return e
		}
		if d.Error != "" {
			return d.Error
		}
		if d.Running && native.ServiceMatches(r.Context(), "docker.service", true) && native.ServiceMatches(r.Context(), "docker.socket", true) {
			return ""
		}
		if e := run(docker.Request{Action: "enable"}, &d); e != "" {
			return e
		}
		return d.Error
	case "samba":
		var sh samba.State
		if e := run(samba.Request{Action: "list"}, &sh); e != "" {
			return e
		}
		if sh.Error != "" {
			return sh.Error
		}
		if sh.Running && native.ServiceMatches(r.Context(), "smbd.service", true) && native.ServiceMatches(r.Context(), "wsdd2.service", true) {
			return ""
		}
		if e := run(samba.Request{Action: "service", Enabled: true, Revision: sh.Revision}, &sh); e != "" {
			return e
		}
		return sh.Error
	}
	return "组件状态无效"
}
