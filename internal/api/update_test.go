package api

import (
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestUpdateCooldown(t *testing.T) {
	now := time.Now()
	c := updateCache{checked: now, attempt: now}
	if c.due(now.Add(time.Hour), false) || !c.due(now.Add(24*time.Hour), false) || !c.due(now.Add(time.Minute), true) || c.due(now, true) {
		t.Fatal("cooldown")
	}
	s := &Server{dir: t.TempDir(), changed: make(chan struct{})}
	for _, code := range []int{200, 409} {
		w := httptest.NewRecorder()
		s.updateStatus(w, httptest.NewRequest("PUT", "/update", strings.NewReader(`{"includePrerelease":true}`)))
		v, e := s.preview()
		if w.Code != code || !v || e != nil {
			t.Fatal(w.Code, e)
		}
	}
	for _, body := range []string{`{"version":"2.0.0","url":"https://example.org"}`, `{"version":"0.0.1"}`, `{"version":"2.0.0"}`} {
		w := httptest.NewRecorder()
		s.applyUpdate(w, httptest.NewRequest("POST", "/update/apply", strings.NewReader(body)))
		if w.Code < 400 {
			t.Fatal(body)
		}
	}
}
