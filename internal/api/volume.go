package api

import (
	"barenas/internal/storage"
	"crypto/rand"
	"encoding/json"
	"log"
	"net"
	"net/http"
	"time"
)

func helper(w http.ResponseWriter, r *http.Request, request, result any, timeout time.Duration) bool {
	return exchange(w, r, request, timeout, func(d *json.Decoder) error { return d.Decode(result) })
}

func exchange(w http.ResponseWriter, r *http.Request, request any, timeout time.Duration, receive func(*json.Decoder) error) bool {
	conn, err := (&net.Dialer{Timeout: time.Second}).DialContext(r.Context(), "unix", "/run/barenas-helper.sock")
	if err != nil {
		fail(w, 503, "硬件助手不可用")
		return false
	}
	defer conn.Close()
	if conn.SetDeadline(time.Now().Add(timeout)) != nil || json.NewEncoder(conn).Encode(request) != nil || receive(json.NewDecoder(conn)) != nil {
		fail(w, 503, "操作结果未知，请刷新后检查")
		return false
	}
	return true
}

type preview struct {
	operation storage.Operation
	token     string
	expiry    time.Time
}

func (s *Server) volume(w http.ResponseWriter, r *http.Request) {
	var op storage.Operation
	owner := key(r)
	applying := r.URL.Path == "/storage/apply"
	if applying {
		var body struct{ Token, Confirm string }
		if !input(w, r, &body) {
			return
		}
		s.mu.Lock()
		p, ok := s.plans[owner]
		if ok && p.token == body.Token {
			delete(s.plans, owner)
		} else {
			ok = false
		}
		valid := s.auth.Sessions[owner].After(time.Now())
		s.mu.Unlock()
		if !valid || !ok || !p.expiry.After(time.Now()) || body.Confirm != p.operation.Volume.ID {
			fail(w, 409, "操作已过期或确认不匹配，请重新预览")
			return
		}
		op = p.operation
		op.Confirm = body.Confirm
	} else if !input(w, r, &op.Volume) {
		return
	}
	if applying {
		defer s.notifyStorage()
	}
	var result storage.Result
	if !helper(w, r, map[string]any{"operation": op}, &result, 235*time.Second) {
		return
	}
	if applying {
		log.Printf("存储操作 %s 成功=%t", op.Volume.Action, result.Error == "")
	}
	if result.Error != "" {
		fail(w, 409, result.Error)
		return
	}
	if applying {
		w.WriteHeader(204)
		return
	}
	if result.Revision == "" {
		fail(w, 503, "无法核对存储状态")
		return
	}
	op.Revision = result.Revision
	token := rand.Text()
	s.mu.Lock()
	if s.plans == nil {
		s.plans = map[string]preview{}
	}
	for k, p := range s.plans {
		if !p.expiry.After(time.Now()) {
			delete(s.plans, k)
		}
	}
	s.plans[owner] = preview{op, token, time.Now().Add(5 * time.Minute)}
	s.mu.Unlock()
	send(w, 200, map[string]any{"token": token, "changes": result.Changes})
}
func (s *Server) notifyStorage() {
	s.mu.Lock()
	s.storageRevision++
	s.services = nil
	s.notify()
	s.mu.Unlock()
}
