package api

import (
	"barenas/internal/samba"
	"log"
	"net/http"
	"time"
)

func (s *Server) shares(w http.ResponseWriter, r *http.Request) {
	var req samba.Request
	if r.Method == "GET" {
		req.Action = "list"
	} else {
		if !input(w, r, &req) {
			return
		}
		defer s.notifyStorage()
	}
	var state samba.State
	if !helper(w, r, map[string]any{"samba": req}, &state, 225*time.Second) {
		return
	}
	if r.Method == "POST" {
		log.Printf("Samba 操作成功=%t", state.Error == "")
	}
	if state.Error != "" {
		fail(w, 409, state.Error)
		return
	}
	if r.Method == "POST" {
		w.WriteHeader(204)
		return
	}
	send(w, 200, state)
}
