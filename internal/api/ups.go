package api

import (
	"barenas/internal/maintenance"
	"barenas/internal/power"
	"barenas/internal/samba"
	"barenas/internal/ups"
	"context"
	"encoding/json"
	"net/http"
	"time"
)

func (s *Server) ups(w http.ResponseWriter, r *http.Request) {
	var state ups.State
	var req ups.Request
	s.manage(w, r, "ups", &req, &req.Action, &state, &state.Error)
}
func (s *Server) power(w http.ResponseWriter, r *http.Request) {
	var state power.State
	var req power.Request
	s.manage(w, r, "power", &req, &req.Action, &state, &state.Error)
}
func (s *Server) shares(w http.ResponseWriter, r *http.Request) {
	var state samba.State
	var req samba.Request
	s.manage(w, r, "samba", &req, &req.Action, &state, &state.Error)
}
func (s *Server) manage(w http.ResponseWriter, r *http.Request, name string, req any, action *string, state any, failure *string) {
	timeout := 225 * time.Second
	if r.Method == "GET" {
		*action = "list"
	} else {
		if !input(w, r, req) {
			return
		}
		if *action == "" || *action == "list" {
			fail(w, 400, "请求格式错误")
			return
		}
		defer s.notifyStorage()
	}
	start := time.Now()
	verb := *action
	var j *job
	async := false
	if r.Method == "POST" {
		kind, target, op := "", "", verb
		keys := []string{name}
		switch name {
		case "ups":
			if verb == "setup" {
				kind = "ups"
				target = "UPS"
				if req.(*ups.Request).Device != "" {
					op = "restore"
				}
			}
			if verb == ups.Quick {
				kind = "battery"
				target = "UPS"
			}
		case "shares":
			if verb == "service" {
				kind = "samba"
				target = "Samba"
				op = "disable"
				if req.(*samba.Request).Enabled {
					op = "enable"
				}
			} else {
				keys = append(keys, "data")
			}
		}
		j = s.admit(w, kind, target, op, keys...)
		if j == nil {
			return
		}
		if kind != "" {
			async = accepted(w, r, j)
			r = r.WithContext(context.WithoutCancel(r.Context()))
		}
	}
	code, reason := contact(r, map[string]any{name: req}, timeout, nil, func(d *json.Decoder) error {
		if u, ok := state.(*ups.State); ok {
			return s.readUPS(d, u, j)
		}
		return d.Decode(state)
	})
	if code != 0 {
		*failure = reason
	}
	if j != nil {
		s.finish(j, *failure)
		if p, ok := state.(*power.State); ok && verb == "policy" {
			maintenance.PolicyAudit(start, *failure, p.Applied)
		} else {
			maintenance.Audit(name, verb, start, *failure)
		}
	}
	if async {
		return
	}
	if code != 0 {
		fail(w, code, reason)
		return
	}
	if *failure != "" {
		if p, ok := state.(*power.State); ok && p.Applied > 0 {
			send(w, 409, map[string]any{"error": *failure, "applied": p.Applied})
			return
		}
		fail(w, 409, *failure)
		return
	}
	if r.Method == "POST" {
		w.WriteHeader(204)
		return
	}
	send(w, 200, state)
}
func (s *Server) readUPS(d *json.Decoder, state *ups.State, j *job) error {
	for {
		var frame ups.State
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
