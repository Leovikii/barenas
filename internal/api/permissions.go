package api

import (
	"barenas/internal/storage"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"time"
)

type taskState struct {
	ID, Rate                                int64
	Kind, Target, Stage, Error              string
	Running                                 bool
	Index, Total, Changed, Skipped, Partial int
}

func (s *Server) beginTask(w http.ResponseWriter, kind, target string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.task.Running {
		fail(w, 409, "已有任务正在执行")
		return false
	}
	s.task = taskState{ID: s.task.ID + 1, Kind: kind, Target: target, Running: true}
	s.notify()
	return true
}
func (s *Server) finishTask(reason string, p *storage.Progress) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.task.Running = false
	s.task.Error = reason
	if p != nil {
		s.task.Index = p.Processed
		s.task.Skipped = p.Skipped
		s.task.Changed = p.Changed
		s.task.Partial = p.Partial
	}
	s.notify()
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
	path := req.Path
	if req.Subpath != "" {
		path += "/" + req.Subpath
	}
	if !s.beginTask(w, "permissions", path) {
		return
	}
	var p storage.Progress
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
			s.task.Index = p.Processed
			s.notify()
			s.mu.Unlock()
		}
	})
	if !ok {
		p.Done = true
		p.Error = "操作结果未知，请刷新后检查"
	}
	s.finishTask(p.Error, &p)
	auditPermissions(req, p, time.Since(start))
	p.Reasons = nil
	if ok {
		send(w, 200, p)
	}
}
func auditPermissions(req storage.Permissions, p storage.Progress, duration time.Duration) {
	scope := "volume"
	if req.Subpath != "" {
		scope = "subdirectory"
	}
	reasons := ""
	if p.Skipped > 0 {
		reasons = fmt.Sprintf(" reasons=%v", p.Reasons)
	}
	log.Printf("storage permissions mount=%q scope=%s duration=%s processed=%d changed=%d skipped=%d failed=%t%s", req.Path, scope, duration, p.Processed, p.Changed, p.Skipped, p.Error != "", reasons)
}
