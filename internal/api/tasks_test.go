package api

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"syscall"
	"testing"
	"testing/synctest"
	"time"
)

func TestQueues(t *testing.T) {
	s := &Server{changed: make(chan struct{})}
	add := func(k, target string, keys ...string) *job {
		return s.admit(httptest.NewRecorder(), k, target, "", keys...)
	}
	a := add("docker", "first", "docker", "a")
	b := add("docker", "second", "docker", "b")
	if add("docker", "first", "docker") != nil || add("docker-service", "", "docker") != nil || add("update", "") != nil {
		t.Fatal("conflicting operation accepted")
	}
	c := add("copy", "copy", "c")
	d := add("move", "move", "b")
	e := add("battery", "UPS", "ups")
	if a.Waiting || !b.Waiting || c.Waiting || !d.Waiting || e.Waiting || add("ups", "", "ups") != nil {
		t.Fatal(s.snapshotLocked())
	}
	s.finish(c, "")
	if !d.Waiting {
		t.Fatal("crossed older conflicting job")
	}
	s.finish(a, "failure")
	if b.Waiting || !d.Waiting {
		t.Fatal("fifo")
	}
	ctx := d.ctx
	s.finish(b, "")
	if d.Waiting {
		t.Fatal("not dispatched")
	}
	remove := func(id int64, wait bool) int {
		w := httptest.NewRecorder()
		s.cancelFiles(w, httptest.NewRequest("POST", "/", strings.NewReader(fmt.Sprintf(`{"ID":%d,"Waiting":%t}`, id, wait))))
		return w.Code
	}
	if remove(d.ID, true) != 409 || ctx.Err() != nil {
		t.Fatal("stale cancel")
	}
	f := add("copy", "", "f")
	if remove(f.ID, true) != 204 || <-f.ready || !f.Canceled {
		t.Fatal("queued cancel")
	}
	if remove(d.ID, false) != 204 || ctx.Err() == nil || !d.Canceling {
		t.Fatal("running cancel")
	}
	s.finish(d, "I/O error")
	if d.Canceled || d.Error == "" {
		t.Fatal("lost error")
	}
	s.finish(e, "")
}
func TestBoundedAdmission(t *testing.T) {
	s := &Server{changed: make(chan struct{})}
	dir := t.TempDir()
	var err error
	s.guard, err = os.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.guard.Close()
	other, err := os.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	var g sync.WaitGroup
	for range 40 {
		g.Go(func() { s.admit(httptest.NewRecorder(), "copy", "", "", "a") })
	}
	g.Wait()
	if len(s.jobs) != 16 {
		t.Fatal(len(s.jobs))
	}
	for len(s.jobs) > 0 {
		if s.jobs[0].Waiting || syscall.Flock(int(other.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) == nil {
			t.Fatal("handoff unprotected")
		}
		s.finish(s.jobs[0], "")
	}
	if syscall.Flock(int(other.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil || s.admit(httptest.NewRecorder(), "docker", "x", "") != nil {
		t.Fatal("power guard")
	}
}
func TestDeploymentAndTransferOrder(t *testing.T) {
	s := &Server{changed: make(chan struct{})}
	var docker, files []*job
	for _, target := range []string{"dockge", "openlist", "qbittorrent", "peerbanhelper"} {
		docker = append(docker, s.admit(httptest.NewRecorder(), "docker", target, "deploy", "docker", "vol:one"))
	}
	for _, op := range []string{"copy", "move", "copy"} {
		files = append(files, s.admit(httptest.NewRecorder(), op, "", "", "vol:two"))
	}
	for i, j := range docker {
		if j.Waiting || files[0].Waiting || !files[1].Waiting {
			t.Fatal(i)
		}
		s.finish(j, "failed")
	}
	for i, j := range files {
		if j.Waiting || i+1 < len(files) && !files[i+1].Waiting {
			t.Fatal(i)
		}
		j.cancel()
		s.finish(j, "")
	}
	if len(s.jobs) != 0 || len(s.completed) != 7 {
		t.Fatal(s.snapshotLocked())
	}
}
func TestQueuedCredentialExpiry(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := &Server{changed: make(chan struct{})}
		s.admit(httptest.NewRecorder(), "docker", "dockge", "deploy", "docker")
		r := httptest.NewRequest("POST", "/docker", strings.NewReader(`{"Action":"deploy","Template":"qbittorrent","Credentials":{"Username":"admin","Password":"TestPass123"}}`))
		r.Header.Set("Prefer", "respond-async")
		w := httptest.NewRecorder()
		go s.docker(w, r)
		synctest.Wait()
		s.mu.Lock()
		initial := s.snapshotLocked()
		s.mu.Unlock()
		if w.Code != 202 || !w.Flushed || w.Header().Get("Connection") != "close" || len(initial.Tasks) != 2 || !initial.Tasks[1].Waiting {
			t.Fatal("not accepted")
		}
		b, err := json.Marshal(initial)
		if err != nil || strings.Contains(string(b), "TestPass") {
			t.Fatal("unsafe snapshot")
		}
		time.Sleep(5 * time.Minute)
		synctest.Wait()
		s.mu.Lock()
		defer s.mu.Unlock()
		if len(s.jobs) != 1 || len(s.completed) != 1 || !strings.Contains(s.completed[0].Error, "过期") {
			t.Fatal("credential expiry")
		}
	})
}
