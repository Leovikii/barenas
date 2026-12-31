package api

import (
	"barenas/internal/maintenance"
	"barenas/internal/native"
	"encoding/json"
	"net/http"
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
	var selection native.Selection
	if !input(w, r, &selection) {
		return
	}
	start := time.Now()
	if !s.beginTask(w, "components", "") {
		return
	}
	s.mu.Lock()
	s.installation = native.Installation{Running: true}
	s.notify()
	s.mu.Unlock()
	var reason string
	ok := exchange(w, r, map[string]any{"components": selection}, 625*time.Second, func(d *json.Decoder) error {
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
			s.task.Stage = frame.Group
			s.task.Index = frame.Index
			s.task.Total = frame.Total
			s.notify()
			s.mu.Unlock()
		}
	})
	if !ok {
		reason = "操作结果未知，请刷新后检查"
	}
	s.mu.Lock()
	s.installation.Running = false
	s.installation.Error = reason
	s.notify()
	s.mu.Unlock()
	s.finishTask(reason, nil)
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
