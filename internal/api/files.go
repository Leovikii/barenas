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
		if req.Action == "mkdir" {
			resources, err := storage.Resources(req.From.Target)
			if err != nil {
				fail(w, 409, err.Error())
				return
			}
			j := s.admit(w, "", "", "", resources...)
			if j == nil {
				return
			}
			defer s.finish(j, "")
		}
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
	resources, err := storage.Resources(req.From.Target, req.To.Target)
	if err != nil {
		fail(w, 409, err.Error())
		return
	}
	req.Resources = resources
	j := s.admit(w, req.Action, req.From.Path+" → "+req.To.Path, "", resources...)
	if j == nil {
		return
	}
	go func() {
		defer j.cancel()
		if !<-j.ready {
			return
		}
		ctx, stop := context.WithTimeout(j.ctx, 24*time.Hour)
		defer stop()
		result := s.transferFiles(ctx, req, j)
		s.mu.Lock()
		defer s.mu.Unlock()
		j.Index = result.Percent
		j.Skipped = result.Skipped
		j.Changed = result.Changed
		if result.Error == "任务已取消，已完成的项目不会回滚" {
			j.Canceled = true
			result.Error = ""
		}
		s.finishLocked(j, result.Error)
	}()
	send(w, http.StatusAccepted, map[string]int64{"ID": j.ID})
}
func (s *Server) transferFiles(ctx context.Context, req storage.Files, j *job) storage.TransferProgress {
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
		j.Index = p.Percent
		j.Rate = p.Rate
		j.Skipped = p.Skipped
		j.Changed = p.Changed
		s.changedTasks()
		s.mu.Unlock()
	}
}
