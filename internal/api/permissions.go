package api

import (
	"barenas/internal/storage"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"time"
)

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
	resources, err := storage.Resources(req.Target)
	if err != nil {
		fail(w, 409, err.Error())
		return
	}
	j := s.admit(w, "permissions", path, "", resources...)
	if j == nil {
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
			j.Index = p.Processed
			s.changedTasks()
			s.mu.Unlock()
		}
	})
	if !ok {
		p.Done = true
		p.Error = "操作结果未知，请刷新后检查"
	}
	s.finishPermissions(j, p)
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
