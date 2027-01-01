package api

import (
	"barenas/internal/config"
	"barenas/internal/storage"
	"barenas/internal/update"
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"sync"
	"time"
)

type updateCache struct {
	sync.Mutex
	checked, attempt time.Time
	list             []update.Release
	arch             string
}

func (c *updateCache) due(now time.Time, manual bool) bool {
	return now.Sub(c.attempt) >= 5*time.Second && (manual || now.Sub(c.checked) >= 24*time.Hour)
}

type preferences struct {
	Preview *bool `json:"includePrerelease"`
}

func (s *Server) preview() (bool, error) {
	var p preferences
	err := config.Read(s.path("update"), &p)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil || p.Preview == nil {
		return false, errors.New("更新设置无效，请检查配置文件")
	}
	return *p.Preview, nil
}
func (s *Server) updateStatus(w http.ResponseWriter, r *http.Request) {
	c := &s.updates
	c.Lock()
	defer c.Unlock()
	preview, err := s.preview()
	if err != nil {
		fail(w, 409, err.Error())
		return
	}
	changed := false
	if r.Method == "PUT" {
		var p preferences
		if !input(w, r, &p) {

			return
		}
		if p.Preview == nil {
			fail(w, 400, "请求格式错误")
			return
		}
		if preview == *p.Preview {
			fail(w, 409, "更新设置已变化，请刷新")
			return
		}
		if config.Write(s.path("update"), p) != nil {
			fail(w, 500, "无法保存更新设置")
			return
		}
		preview = *p.Preview
		changed = true
		log.Print("更新预览通道=", preview)
	}
	manual := r.Method == "POST"
	if manual || r.URL.Query().Get("auto") == "1" {
		if c.due(time.Now(), manual) {
			ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
			defer cancel()
			list, arch, e := update.Check(ctx)
			if ctx.Err() == context.Canceled {
				return
			}
			c.attempt = time.Now()
			if e == nil {
				c.list, c.arch, c.checked = list, arch, c.attempt
				changed = true
			}
		}
		if manual && c.attempt.After(c.checked) {
			fail(w, 502, "无法检查更新，请检查网络或 GitHub 请求限额")
			return
		}
	}
	if changed {
		s.mu.Lock()
		s.updateRevision++
		s.notify()
		s.mu.Unlock()
	}
	var result update.Result
	if err := config.Read(update.ResultPath, &result); err != nil {
		result = update.Result{}
	}
	send(w, 200, struct {
		update.Candidate
		Preview bool          `json:"includePrerelease"`
		Checked bool          `json:"checked"`
		Result  update.Result `json:"result"`
	}{update.Best(c.list, c.arch, preview), preview, !c.checked.IsZero() && !c.attempt.After(c.checked), result})
}
func (s *Server) applyUpdate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Version string `json:"version"`
	}
	if !input(w, r, &req) {
		return
	}
	c := &s.updates
	c.Lock()
	preview, err := s.preview()
	allowed := err == nil && update.Valid(req.Version) && update.Best(c.list, c.arch, preview).Version == req.Version
	c.Unlock()
	if !allowed {
		fail(w, 409, "更新版本已变化，请重新检查")
		return
	}
	if !s.beginTask(w, "update", req.Version) {
		return
	}
	log.Print("开始更新 ", req.Version)
	var result storage.Result
	// The independent APT unit waits for this service to stop during installation.
	code, reason := contact(r, map[string]string{"SelfUpdate": req.Version}, 625*time.Second, s.shuttingDown, func(d *json.Decoder) error { return d.Decode(&result) })
	if code != 0 {
		if code == 503 {
			// APT can outlive the helper. Let the page reconcile from the restarted service.
			s.mu.Lock()
			s.task = taskState{ID: s.task.ID}
			s.notify()
			s.mu.Unlock()
		} else {
			s.finishTask(reason, nil)
		}
		fail(w, code, reason)
		return
	}
	s.finishTask(result.Error, nil)
	log.Printf("更新 %s 成功=%t", req.Version, result.Error == "")
	if result.Error != "" {
		fail(w, 409, result.Error)
		return
	}
	w.WriteHeader(204)
}
