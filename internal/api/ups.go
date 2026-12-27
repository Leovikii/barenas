package api

import (
	"barenas/internal/power"
	"barenas/internal/samba"
	"barenas/internal/ups"
	"log"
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
	if name == "components" {
		timeout = 625 * time.Second
	}
	if r.Method == "GET" {
		*action = "list"
	} else {
		if !input(w, r, req) {
			return
		}
		if action != nil && (*action == "" || *action == "list") {
			fail(w, 400, "请求格式错误")
			return
		}
		defer s.notifyStorage()
	}
	if !helper(w, r, map[string]any{name: req}, state, timeout) {
		return
	}
	if r.Method == "POST" {
		log.Printf("%s 操作成功=%t", name, *failure == "")
	}
	if *failure != "" {
		fail(w, 409, *failure)
		return
	}
	if r.Method == "POST" {
		w.WriteHeader(204)
		return
	}
	send(w, 200, state)
}
