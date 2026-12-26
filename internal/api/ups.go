package api

import (
	"barenas/internal/power"
	"barenas/internal/ups"
	"log"
	"net/http"
	"time"
)

func (s *Server) ups(w http.ResponseWriter, r *http.Request) {
	var state ups.State
	s.manage(w, r, "ups", &ups.Request{Action: "list"}, &state, &state.Error)
}
func (s *Server) power(w http.ResponseWriter, r *http.Request) {
	var state power.State
	s.manage(w, r, "power", &power.Request{Action: "list"}, &state, &state.Error)
}
func (s *Server) manage(w http.ResponseWriter, r *http.Request, name string, req, state any, failure *string) {
	if r.Method == "POST" {
		if !input(w, r, req) {
			return
		}
		defer s.notifyStorage()
	}
	if !helper(w, r, map[string]any{name: req}, state, 225*time.Second) {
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
