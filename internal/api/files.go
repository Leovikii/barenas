package api

import (
	"barenas/internal/config"
	"barenas/internal/monitor"
	"barenas/internal/storage"
	"context"
	"encoding/json"
	"net"
	"net/http"
	"time"
)

func (s *Server) filesRequest(w http.ResponseWriter, r *http.Request) {
	var req storage.Files
	if config.Decode(http.MaxBytesReader(w, r.Body, 240<<10), &req) != nil || !req.Valid() {
		fail(w, 400, "请检查来源、目标和所选项目")
		return
	}
	if req.Action != "move" && req.Action != "copy" {
		var out storage.Listing
		if !helper(w, r, map[string]any{"files": req}, &out, 30*time.Second) {
			return
		}
		if out.Error != "" {
			fail(w, 409, out.Error)
			return
		}
		s.mu.Lock()
		var capacity []monitor.Volume
		if req.Action == "roots" {
			capacity = s.capacity
		}
		s.mu.Unlock()
		send(w, 200, struct {
			storage.Listing
			Capacity []monitor.Volume
		}{out, capacity})
		return
	}
	if !s.beginTask(w, req.Action, "") {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 24*time.Hour)
	s.mu.Lock()
	s.cancelTransfer = cancel
	s.mu.Unlock()
	go func() {
		defer cancel()
		result := s.transferFiles(ctx, req)
		s.mu.Lock()
		defer s.mu.Unlock()
		s.cancelTransfer = nil
		s.task.Running = false
		s.task.Index = result.Percent
		s.task.Skipped = result.Skipped
		s.task.Changed = result.Changed
		s.task.Error = result.Error
		s.notify()
	}()
	send(w, http.StatusAccepted, true)
}
func (s *Server) transferFiles(ctx context.Context, req storage.Files) storage.TransferProgress {
	failed := storage.TransferProgress{Error: "操作结果未知，请刷新后检查"}
	conn, err := net.DialTimeout("unix", "/run/barenas-helper.sock", time.Second)
	if err != nil {
		return failed
	}
	defer conn.Close()
	if conn.SetDeadline(time.Now().Add(24*time.Hour+time.Minute)) != nil || json.NewEncoder(conn).Encode(map[string]any{"files": req}) != nil {
		return failed
	}
	stop := context.AfterFunc(ctx, func() { conn.Write([]byte{1}) })
	defer stop()
	dec := json.NewDecoder(conn)
	for {
		var p storage.TransferProgress
		if dec.Decode(&p) != nil {
			return failed
		}
		if p.Done {
			return p
		}
		s.mu.Lock()
		s.task.Index = p.Percent
		s.task.Rate = p.Rate
		s.task.Skipped = p.Skipped
		s.task.Changed = p.Changed
		s.notify()
		s.mu.Unlock()
	}
}
func (s *Server) cancelFiles(w http.ResponseWriter, r *http.Request) {
	var req struct{ ID int64 }
	if !input(w, r, &req) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancelTransfer == nil || req.ID != s.task.ID {
		fail(w, 409, "任务已变化，请刷新")
		return
	}
	s.cancelTransfer()
	w.WriteHeader(204)
}
