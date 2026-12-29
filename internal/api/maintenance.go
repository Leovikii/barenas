package api

import (
	"barenas/internal/maintenance"
	"context"
	"encoding/json"
	"net"
	"net/http"
	"time"
)

func (s *Server) maintenance(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	send(w, 200, maintenance.Inspect(ctx))
}
func (s *Server) logs(w http.ResponseWriter, r *http.Request) {
	req := maintenance.Request{Cursor: r.URL.Query().Get("cursor"), Source: r.URL.Query().Get("source"), Follow: r.URL.Query().Get("follow") == "1"}
	if req.Follow {
		select {
		case s.followers <- struct{}{}:
			defer func() { <-s.followers }()
		default:
			fail(w, 429, "请稍后重试")
			return
		}
	}
	conn, e := (&net.Dialer{Timeout: time.Second}).DialContext(r.Context(), "unix", "/run/barenas-helper.sock")
	if e != nil {
		fail(w, 503, "日志助手不可用")
		return
	}
	defer conn.Close()
	if req.Follow {
		done := make(chan struct{})
		defer close(done)
		go func() {
			select {
			case <-s.shuttingDown:
				conn.Close()
			case <-done:
			}
		}()
	}
	stop := context.AfterFunc(r.Context(), func() { conn.Close() })
	defer stop()
	conn.SetDeadline(time.Now().Add(195 * time.Second))
	if json.NewEncoder(conn).Encode(map[string]any{"logs": req}) != nil {
		fail(w, 503, "无法读取日志")
		return
	}
	dec := json.NewDecoder(conn)
	if req.Follow {
		w.Header().Set("Content-Type", "text/event-stream")
	}
	rc := http.NewResponseController(w)
	if req.Follow && rc.Flush() != nil {
		return
	}
	for {
		var batch maintenance.Batch
		if dec.Decode(&batch) != nil {
			if !req.Follow {
				fail(w, 503, "无法读取日志")
			}
			return
		}
		s.mu.Lock()
		valid := s.auth.Sessions[key(r)].After(time.Now())
		s.mu.Unlock()
		if !valid {
			return
		}
		if !req.Follow {
			send(w, 200, batch)
			return
		}
		rc.SetWriteDeadline(time.Now().Add(10 * time.Second))
		b, e := json.Marshal(batch)
		if e != nil {
			return
		}
		if _, e = w.Write(append(append([]byte("data: "), b...), '\n', '\n')); e != nil || rc.Flush() != nil {
			return
		}
		if batch.Error != "" {
			return
		}
	}
}
