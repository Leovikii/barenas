package api

import (
	"barenas/internal/storage"
	"encoding/json"
	"log"
	"net/http"
	"time"
)

type permissionJob struct {
	storage.Permissions
	storage.Progress
}

func (s *Server) permissions(w http.ResponseWriter, r *http.Request) {
	var req storage.Permissions
	if !input(w, r, &req) {
		return
	}
	if !req.Valid() {
		fail(w, 400, "请检查子目录和 users 组")
		return
	}
	s.mu.Lock()
	if s.permission != nil && !s.permission.Done {
		s.mu.Unlock()
		fail(w, 409, "已有存储操作在执行")
		return
	}
	publish := func(p storage.Progress) {
		s.permission = &permissionJob{req, p}
		s.notify()
	}
	var p storage.Progress
	publish(p)
	s.mu.Unlock()
	start := time.Now()
	ok := exchange(w, r, map[string]any{"permissions": req}, 24*time.Hour+time.Minute, func(d *json.Decoder) error {
		for {
			if err := d.Decode(&p); err != nil {
				return err
			}
			if p.Done {
				return nil
			}
			s.mu.Lock()
			publish(p)
			s.mu.Unlock()
		}
	})
	if !ok {
		p.Done = true
		p.Error = "操作结果未知，请刷新后检查"
	}
	s.mu.Lock()
	publish(p)
	s.mu.Unlock()
	log.Printf("storage permissions duration=%s processed=%d changed=%d skipped=%d error=%q", time.Since(start), p.Processed, p.Changed, p.Skipped, p.Error)
	if ok {
		send(w, 200, p)
	}
}
