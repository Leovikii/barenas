package api

import (
	"context"
	"io"
	"net"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestCanceledCheckDoesNotThrottleReload(t *testing.T) {
	s := &Server{dir: t.TempDir()}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	s.updateStatus(httptest.NewRecorder(), httptest.NewRequestWithContext(ctx, "GET", "/update?auto=1", nil))
	if !s.updates.due(time.Now(), false) {
		t.Fatal("reload throttled")
	}
}

func TestShutdownReleasesHelperWait(t *testing.T) {
	client, helper := net.Pipe()
	defer client.Close()
	defer helper.Close()
	shutdown := make(chan struct{})
	defer closeOnShutdown(client, shutdown)()
	client.SetReadDeadline(time.Now().Add(time.Second))
	close(shutdown)
	if _, err := client.Read(make([]byte, 1)); err != io.ErrClosedPipe {
		t.Fatal(err)
	}
}

func TestUpdateCooldown(t *testing.T) {
	now := time.Now()
	failed := updateCache{attempt: now}
	if failed.due(now, false) || !failed.due(now.Add(5*time.Second), false) {
		t.Fatal("failed check cooldown")
	}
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
