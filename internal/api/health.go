package api

import (
	"barenas/internal/storage"
	"log"
	"maps"
	"net/http"
	"slices"
	"time"
)

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	var c storage.Check
	if r.Method == "GET" {
		c = storage.Check{Name: r.URL.Query().Get("name"), WWN: r.URL.Query().Get("wwn"), Action: "read"}
	} else {
		if !input(w, r, &c) {
			return
		}
		if c.Action != "short" && c.Action != "long" {
			fail(w, 400, "无效自检类型")
			return
		}
	}
	if c.Name == "" || c.WWN == "" || len(c.Name) > 64 || len(c.WWN) > 128 {
		fail(w, 400, "缺少设备标识")
		return
	}
	var h storage.Health
	if !helper(w, r, c, &h, 14*time.Second) {
		return
	}
	if r.Method == "POST" {
		log.Printf("SMART %s: %s", c.Action, h.State)
		if h.State != "自检已启动" {
			fail(w, 409, h.State)
			return
		}
	}
	if c.Action == "read" {
		h = s.remember(c.WWN, h)
	}
	send(w, 200, h)
}
func (s *Server) pruneHealth(devices []storage.Device) {
	s.mu.Lock()
	defer s.mu.Unlock()
	maps.DeleteFunc(s.healthCache, func(id string, _ storage.Health) bool {
		return !slices.ContainsFunc(devices, func(d storage.Device) bool { return d.Type == "disk" && d.WWN == id })
	})
}

func (s *Server) remember(id string, h storage.Health) storage.Health {
	s.mu.Lock()
	defer s.mu.Unlock()
	if h.At.IsZero() {
		last, ok := s.healthCache[id]
		if !ok && h.State != "休眠" {
			return h
		}
		last.State = h.State
		h = last
	}
	if s.healthCache == nil {
		s.healthCache = map[string]storage.Health{}
	}
	s.healthCache[id] = h
	return h
}
