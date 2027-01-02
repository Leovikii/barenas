package api

import (
	"barenas/internal/storage"
	"context"
	"crypto/rand"
	"encoding/json"
	"log"
	"net"
	"net/http"
	"slices"
	"time"
)

func helper(w http.ResponseWriter, r *http.Request, request, result any, timeout time.Duration) bool {
	return exchange(w, r, request, timeout, func(d *json.Decoder) error { return d.Decode(result) })
}

func exchange(w http.ResponseWriter, r *http.Request, request any, timeout time.Duration, receive func(*json.Decoder) error) bool {
	code, reason := contact(r, request, timeout, nil, receive)
	if code != 0 {
		fail(w, 503, reason)
		return false
	}
	return true
}
func closeOnShutdown(conn net.Conn, shutdown <-chan struct{}) func() {
	done := make(chan struct{})
	go func() {
		select {
		case <-shutdown:
			conn.Close()
		case <-done:
		}
	}()
	return func() { close(done) }
}

func contact(r *http.Request, request any, timeout time.Duration, shutdown <-chan struct{}, receive func(*json.Decoder) error) (int, string) {
	conn, err := (&net.Dialer{Timeout: time.Second}).DialContext(r.Context(), "unix", "/run/barenas-helper.sock")
	if err != nil {
		return 502, "硬件助手不可用"
	}
	defer conn.Close()
	if shutdown != nil {
		defer closeOnShutdown(conn, shutdown)()
	}
	if r.Method == "GET" {
		stop := context.AfterFunc(r.Context(), func() { conn.Close() })
		defer stop()
	}
	if conn.SetDeadline(time.Now().Add(timeout)) != nil {
		return 502, "硬件助手不可用"
	}
	if json.NewEncoder(conn).Encode(request) != nil || receive(json.NewDecoder(conn)) != nil {
		return 503, "操作结果未知，请刷新后检查"
	}
	return 0, ""
}

type preview struct {
	operation storage.Operation
	token     string
	expiry    time.Time
}

func (s *Server) volume(w http.ResponseWriter, r *http.Request) {
	var op storage.Operation
	owner := key(r)
	previewing := r.URL.Path == "/storage/preview"
	if r.URL.Path == "/storage/apply" {
		var body struct{ Token string }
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
		if !valid || !ok || !p.expiry.After(time.Now()) {
			fail(w, 409, "操作已过期或确认不匹配，请重新预览")
			return
		}
		op = p.operation
	} else if !input(w, r, &op.Volume) {
		return
	}
	if previewing && (op.Volume.Action != "format" || op.Volume.Pool != nil) || r.URL.Path == "/storage" && !slices.Contains([]string{"mount", "unmount", "create", "update", "delete"}, op.Volume.Action) {
		fail(w, 400, "请求格式错误")
		return
	}

	var result storage.Result
	var j *job
	if !previewing {
		j = s.admit(w, "", "", op.Volume.Action, "data", "mounts", "docker", "shares", "power")
		if j == nil {
			return
		}
	}
	async := false
	_, reason := contact(r, map[string]any{"operation": op}, 235*time.Second, nil, func(d *json.Decoder) error {
		if err := d.Decode(&result); err != nil {
			return err
		}
		if !result.Accepted || previewing {
			return nil
		}
		s.mu.Lock()
		j.hidden = false
		j.Kind = "volume"
		j.Delayed = true
		j.Target = op.Volume.Target
		j.Started = time.Now().UnixMilli()
		if op.Volume.Action == "format" {
			j.Kind = "format"
			j.Delayed = false
			j.Target = op.Volume.Name
		}
		s.changedTasks()
		s.mu.Unlock()
		async = accepted(w, r, j)
		result = storage.Result{}
		return d.Decode(&result)
	})
	if reason != "" {
		result.Error = reason
	}
	if !previewing {
		s.notifyStorage()
		s.finish(j, result.Error)
		log.Printf("存储操作 %s 成功=%t", op.Volume.Action, result.Error == "")
	}
	if async {
		return
	}
	if reason != "" {
		fail(w, 503, reason)
		return
	}
	if result.Error != "" {
		send(w, 409, result)
		return
	}
	if !previewing {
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
	send(w, 200, map[string]any{"token": token, "layout": result.Layout})
}
func (s *Server) notifyStorage() {
	s.mu.Lock()
	s.storageRevision++
	s.services = nil
	s.capacity = nil
	s.notify()
	s.mu.Unlock()
}
