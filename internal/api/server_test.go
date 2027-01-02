package api

import (
	"barenas/internal/docker"
	"barenas/internal/monitor"
	"barenas/internal/storage"
	"context"
	"encoding/json"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"testing/synctest"
	"time"
)

func TestOverviewDemand(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := &Server{changed: make(chan struct{}), sampler: monitor.NewSampler()}
		first := s.overview(0)
		if !json.Valid(first) || s.timer != nil {
			t.Fatal("one-shot")
		}
		if &first[0] != &s.overview(1)[0] || &first[0] != &s.overview(1)[0] {
			t.Fatal("duplicate sample")
		}
		s.overview(-1)
		time.Sleep(3 * time.Second)
		synctest.Wait()
		if string(first) == string(s.sample) {
			t.Fatal("no broadcast")
		}
		s.overview(-1)
		last := s.sampled
		time.Sleep(6 * time.Second)
		if s.timer != nil || !s.sampled.Equal(last) {
			t.Fatal("idle sampling")
		}
		s.overview(1)
		if !s.sampled.After(last) {
			t.Fatal("stale reconnect")
		}
		s.overview(-1)
	})
}
func TestStaticCache(t *testing.T) {
	files := fstest.MapFS{"index.html": {}, "assets/a-123.js": {}, "apps/test.png": {}, "barenas.svg": {}}
	s, e := New(t.TempDir(), files)
	if e != nil {
		t.Fatal(e)
	}
	h := s.handler()
	for p, want := range map[string]string{"/": "no-store", "/index.html": "no-store", "/api/v1/setup": "no-store", "/assets/missing": "no-store", "/assets/a-123.js": "public, max-age=31536000, immutable", "/apps/test.png": "public, max-age=86400", "/barenas.svg": "public, max-age=86400"} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", "http://localhost"+p, nil))
		if got := w.Header().Get("Cache-Control"); got != want {
			t.Errorf("%s: %s", p, got)
		}
	}
}
func TestSharedServices(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := &Server{changed: make(chan struct{})}
		var calls atomic.Int32
		read := func(context.Context) monitor.Services {
			calls.Add(1)
			return monitor.Services{UPS: "OL", Volumes: []monitor.Volume{{Path: "/srv/test"}}}
		}
		var wg sync.WaitGroup
		for range 12 {
			wg.Go(func() {
				if s.serviceSummary(read).UPS != "OL" {
					t.Error("missing UPS")
				}
			})
		}
		wg.Wait()
		if calls.Load() != 1 {
			t.Fatal(calls.Load())
		}
		if len(s.capacity) != 1 {
			t.Fatal("missing capacity cache")
		}
		s.notifyStorage()
		if len(s.capacity) != 0 {
			t.Fatal("stale capacity")
		}
		s.serviceSummary(read)
		if calls.Load() != 2 {
			t.Fatal("stale after change")
		}
		time.Sleep(10 * time.Second)
		s.serviceSummary(read)
		if calls.Load() != 3 {
			t.Fatal("stale after timeout")
		}
	})
}

func request(h http.Handler, method, path, body string, c *http.Cookie) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, "http://localhost"+prefix+path, strings.NewReader(body))
	if c != nil {
		r.AddCookie(c)
	}
	r.Header.Set("Origin", "http://localhost")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}
func TestAccount(t *testing.T) {
	dir := t.TempDir()
	s, e := New(dir, os.DirFS(dir))
	if e != nil {
		t.Fatal(e)
	}
	h := s.handler()
	for _, method := range []string{"GET", "POST"} {
		if request(h, method, "/timezone", "", nil).Code != 401 {
			t.Fatal("public timezone")
		}
	}
	if request(h, "GET", "/events", "", nil).Code != 401 {
		t.Fatal("public events")
	}
	body, _ := json.Marshal(map[string]string{"username": "user", "password": "test-fixture"})
	if request(h, "POST", "/setup", `{}`, nil).Code != 400 {
		t.Fatal("invalid account accepted")
	}
	w := request(h, "POST", "/setup", string(body), nil)
	if w.Code != 200 {
		t.Fatal(w.Body)
	}
	c := w.Result().Cookies()[0]
	if !c.HttpOnly || c.SameSite != http.SameSiteStrictMode {
		t.Fatal("cookie")
	}
	if request(h, "POST", "/setup", string(body), nil).Code != 409 {
		t.Fatal("replay")
	}
	re, e := New(dir, os.DirFS(dir))
	if e != nil {
		t.Fatal(e)
	}
	h = re.handler()
	for _, method := range []string{"GET", "PUT"} {
		if w := request(h, method, "/settings", "{}", c); w.Code != 404 {
			t.Fatal("obsolete settings endpoint", w.Code)
		}
	}
	if request(h, "GET", "/session", "", c).Code != 200 || request(h, "POST", "/init", "", c).Code != 404 {
		t.Fatal("permissions")
	}
	if request(h, "DELETE", "/session", "", c).Code != 204 || request(h, "GET", "/session", "", c).Code != 401 {
		t.Fatal("logout")
	}
	w = request(h, "POST", "/session", `{"username":"user","password":"test-fixture"}`, nil)
	if w.Code != 200 {
		t.Fatal("login")
	}
	c = w.Result().Cookies()[0]
	re.auth.Sessions[digest(c.Value)] = time.Now().Add(-time.Second)
	if request(h, "GET", "/session", "", c).Code != 401 {
		t.Fatal("expired")
	}
}
func TestSessionLifetime(t *testing.T) {
	dir := t.TempDir()
	synctest.Test(t, func(t *testing.T) {
		s, err := New(dir, os.DirFS(dir))
		if err != nil {
			t.Fatal(err)
		}
		c := &http.Cookie{Name: "barenas", Value: "fixture"}
		id := digest(c.Value)
		s.auth.Sessions[id] = time.Now().Add(lifetime)
		for _, days := range []int{80, 20} {
			time.Sleep(time.Duration(days) * 24 * time.Hour)
			old := s.auth.Sessions[id]
			r := httptest.NewRequest("GET", "http://localhost/api/v1/session", nil)
			r.AddCookie(c)
			if !s.authorize(httptest.NewRecorder(), r) || !s.auth.Sessions[id].Equal(old) {
				t.Fatal("passive renewal")
			}
			r.Header.Set("X-BareNAS-Active", "1")
			w := httptest.NewRecorder()
			if !s.authorize(w, r) || !s.auth.Sessions[id].Equal(time.Now().Add(lifetime)) || !w.Result().Cookies()[0].Expires.Equal(s.auth.Sessions[id]) {
				t.Fatal("active renewal")
			}
			w = httptest.NewRecorder()
			if !s.authorize(w, r) || len(w.Result().Cookies()) != 0 {
				t.Fatal("redundant renewal")
			}
		}
		time.Sleep(lifetime)
		if request(s.handler(), "GET", "/session", "", c).Code != 401 {
			t.Fatal("expiry")
		}
	})
}
func TestAccessBoundaries(t *testing.T) {
	dir := t.TempDir()
	s, err := New(dir, os.DirFS(dir))
	if err != nil {
		t.Fatal(err)
	}
	h := s.handler()
	for _, path := range []string{"/session", "/events", "/overview"} {
		if request(s.localHandler(), "GET", path, "", nil).Code != 404 {
			t.Fatal(path)
		}
	}
	for _, host := range []string{"localhost", "other.invalid"} {
		r := httptest.NewRequest("POST", "http://"+host+prefix+"/setup", nil)
		r.Header.Set("Origin", "http://other.invalid")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != 403 {
			t.Fatal(host, w.Code)
		}
	}
	if request(s.localHandler(), "POST", "/init", "", nil).Code != 404 {
		t.Fatal("obsolete init endpoint")
	}
	for range 8 {
		if request(h, "POST", "/session", "{}", nil).Code != 401 {
			t.Fatal("wrong credentials")
		}
	}
	if request(h, "POST", "/session", "{}", nil).Code != 429 {
		t.Fatal("rate limit")
	}
}
func TestAccountWriteFailure(t *testing.T) {
	dir := t.TempDir()
	s, err := New(dir, os.DirFS(dir))
	if err != nil {
		t.Fatal(err)
	}
	s.dir = dir + "/missing"
	w := request(s.handler(), "POST", "/setup", `{"username":"test","password":"test-fixture"}`, nil)
	if w.Code != 500 || s.auth.Name != "" || len(s.auth.Sessions) != 0 {
		t.Fatal("failed write published")
	}
}
func TestHealthCache(t *testing.T) {
	var s Server
	now := time.Now()
	s.remember("one", storage.Health{State: "正常", At: now})
	sleep := storage.Health{State: "休眠"}
	if h := s.remember("one", sleep); h.State != "休眠" || h.At != now {
		t.Fatal(h)
	}
	if !s.remember("two", sleep).At.IsZero() {
		t.Fatal("wrong disk")
	}
	if s.healthCache["one"].State != "休眠" || s.healthCache["two"].State != "休眠" {
		t.Fatal("standby state not cached")
	}
	s.auth.Sessions = map[string]time.Time{digest("fixture"): now.Add(time.Hour)}
	s.serviceSummary(func(context.Context) monitor.Services { return monitor.Services{} })
	h := s.handler()
	w := request(h, "GET", "/services", "", &http.Cookie{Name: "barenas", Value: "fixture"})
	if w.Code != 200 || strings.Contains(w.Body.String(), "Standby") {
		t.Fatal(w.Body.String())
	}
	s.pruneHealth([]storage.Device{{Type: "disk", WWN: "one"}})
	if len(s.healthCache) != 1 {
		t.Fatal(s.healthCache)
	}
	s.remember("two", sleep)
	s.remember("one", storage.Health{State: "正常", At: now.Add(time.Hour)})
	s.remember("two", storage.Health{State: "电源状态未知"})
	s.remember("unknown", storage.Health{State: "设备不支持或已变化"})
	if len(s.healthCache) != 2 || s.healthCache["one"].State != "正常" || s.healthCache["two"].State != "电源状态未知" {
		t.Fatal("stale standby or unknown disk cached")
	}

}
func TestPreviewConsumed(t *testing.T) {
	c := &http.Cookie{Name: "barenas", Value: "test"}
	owner := digest(c.Value)
	s := Server{plans: map[string]preview{owner: {token: "preview", expiry: time.Now().Add(time.Minute), operation: storage.Operation{Volume: storage.Volume{ID: "correct"}}}}}
	s.auth.Sessions = map[string]time.Time{owner: time.Now().Add(time.Hour)}
	if w := request(s.handler(), "POST", "/health", `{"action":"short"}`, c); w.Code != 405 {
		t.Fatal(w.Code)
	}
	p := s.plans[owner]
	p.expiry = time.Now().Add(-time.Second)
	s.plans[owner] = p
	for range 2 {
		w := request(s.handler(), "POST", "/storage/apply", `{"token":"preview"}`, c)
		if w.Code != 409 || len(s.plans) != 0 {
			t.Fatal("expired or reused plan", w.Code)
		}
	}
}
func TestServiceReady(t *testing.T) {
	path := t.TempDir() + "/notify"
	sock, err := net.ListenPacket("unixgram", path)
	if err != nil {
		t.Fatal(err)
	}
	defer sock.Close()
	if err := notifyReady(path); err != nil {
		t.Fatal(err)
	}
	data := make([]byte, 64)
	sock.SetReadDeadline(time.Now().Add(time.Second))
	n, _, err := sock.ReadFrom(data)
	if err != nil || string(data[:n]) != "READY=1" {
		t.Fatal(err)
	}
}

type slowStream struct {
	*httptest.ResponseRecorder
	release chan struct{}
}

func (s slowStream) Flush() { <-s.release }

func TestDockerRejectsProjectManagement(t *testing.T) {
	for _, body := range []string{`{"Action":"redeploy","Template":"qbittorrent","Credentials":{"Username":"admin","Password":"test!1234"}}`, `{"Action":"deploy","Template":"qbittorrent","Credentials":{"Username":"name=bad","Password":"test!1234"}}`, `{"Action":"save"}`, `{"Action":"update"}`, `{"Action":"delete"}`, `{"Action":"deploy","Template":"dockge","yaml":"services: {}"}`, `{"Action":"deploy","env":"COMPOSE_FILE=other"}`} {
		w := httptest.NewRecorder()
		new(Server).docker(w, httptest.NewRequest("POST", "/docker", strings.NewReader(body)))
		if w.Code != 400 {
			t.Fatal(body, w.Code)
		}
	}
}

func TestDockerProgress(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		r := httptest.NewRequest("GET", "/events", nil)
		r.AddCookie(&http.Cookie{Name: "barenas", Value: "fixture"})
		s := &Server{changed: make(chan struct{})}
		s.auth.Sessions = map[string]time.Time{key(r): time.Now().Add(lifetime)}
		w := httptest.NewRecorder()
		reader, writer := io.Pipe()
		var state docker.State
		done := make(chan error, 1)
		j := s.admit(w, "docker", "demo", "")
		if j == nil || s.admit(httptest.NewRecorder(), "permissions", "/srv/data", "") != nil {
			t.Fatal("task exclusion")
		}
		go func() { done <- s.readDocker(json.NewDecoder(reader), &state, j) }()
		io.WriteString(writer, `{"Stage":"demo — 部署中"}`)
		synctest.Wait()
		go s.stream(w, r)
		synctest.Wait()
		if !strings.Contains(w.Body.String(), "event: task.progress\ndata: ") || !strings.Contains(w.Body.String(), "demo — 部署中") {
			t.Fatal(w.Body.String())
		}
		io.WriteString(writer, `{"Error":"failed","env":"SECRET"}`)
		if err := <-done; err != nil || state.Error != "failed" {
			t.Fatal(err, state.Error)
		}
		s.finish(j, state.Error)
		synctest.Wait()
		if !strings.Contains(w.Body.String(), "\"Error\":\"failed\"") || strings.Contains(w.Body.String(), "SECRET") {
			t.Fatal("missing reset or leaked config")
		}
		if s.readDocker(json.NewDecoder(strings.NewReader(`{"Stage":"demo"}`)), &state, j) == nil {
			t.Fatal("missing result must fail")
		}
		s.mu.Lock()
		delete(s.auth.Sessions, key(r))
		s.notify()
		s.mu.Unlock()
		synctest.Wait()
	})
}

func TestSlowStream(t *testing.T) {
	dir := t.TempDir()
	synctest.Test(t, func(t *testing.T) {
		s, e := New(dir, os.DirFS(dir))
		if e != nil {
			t.Fatal(e)
		}
		r := httptest.NewRequest("GET", "http://localhost/api/v1/events", nil)
		r.AddCookie(&http.Cookie{Name: "barenas", Value: "fixture"})
		s.auth.Sessions[key(r)] = time.Now().Add(lifetime)
		slow := slowStream{httptest.NewRecorder(), make(chan struct{})}
		fast := httptest.NewRecorder()
		go s.stream(slow, r)
		go s.stream(fast, r)
		synctest.Wait()
		for i := 0; i < 100; i++ {
			s.notifyStorage()
		}
		synctest.Wait()
		if !strings.Contains(fast.Body.String(), `"revision":100`) || strings.Contains(slow.Body.String(), `"revision":100`) {
			t.Fatal("slow client blocked update")
		}
		close(slow.release)
		synctest.Wait()
		if strings.Count(slow.Body.String(), "event: storage.updated") != 1 || !strings.Contains(slow.Body.String(), `"revision":100`) {
			t.Fatal("expected latest revision only")
		}
		s.mu.Lock()
		delete(s.auth.Sessions, key(r))
		s.notify()
		s.mu.Unlock()
		synctest.Wait()
	})
}
func TestConcurrentSetup(t *testing.T) {
	dir := t.TempDir()
	s, e := New(dir, os.DirFS(dir))
	if e != nil {
		t.Fatal(e)
	}
	h := s.handler()
	codes := make(chan int, 2)
	for _, name := range []string{"one", "two"} {
		body, _ := json.Marshal(map[string]string{"username": name, "password": "test-fixture"})
		go func() { codes <- request(h, "POST", "/setup", string(body), nil).Code }()
	}
	first, second := <-codes, <-codes
	if first != 200 && second != 200 || first != 409 && second != 409 {
		t.Fatalf("%d %d", first, second)
	}
	re, e := New(dir, os.DirFS(dir))
	if e != nil || re.auth.Name != s.auth.Name || len(re.auth.Sessions) != 1 {
		t.Fatal("expected one persisted administrator session")
	}
}

func TestAccountAndUnrelatedFiles(t *testing.T) {
	dir := t.TempDir()
	s, e := New(dir, os.DirFS(dir))
	if e != nil {
		t.Fatal(e)
	}
	if _, e = os.Stat(s.path("settings")); !os.IsNotExist(e) {
		t.Fatal("unexpected settings file")
	}
	for _, tc := range []struct {
		name, data string
		valid      bool
	}{
		{"unrelated", `{"untouched":true}`, true},
		{"settings", "{", true},
		{"account", "{", false},
	} {
		path := s.path(tc.name)
		if e = os.WriteFile(path, []byte(tc.data), 0600); e != nil {
			t.Fatal(e)
		}
		if _, e = New(dir, os.DirFS(dir)); (e == nil) != tc.valid {
			t.Fatal(tc.name, e)
		}
		if b, e := os.ReadFile(path); e != nil || string(b) != tc.data {
			t.Fatal("original lost")
		}
	}
}

func TestPasswordAndReset(t *testing.T) {
	dir := t.TempDir()
	s, e := New(dir, os.DirFS(dir))
	if e != nil {
		t.Fatal(e)
	}
	h := s.handler()
	login := func(path, password string) *http.Cookie {
		w := request(h, "POST", path, "{\"username\":\"test\",\"password\":\""+password+"\"}", nil)
		if w.Code != 200 {
			t.Fatal(w.Body)
		}
		return w.Result().Cookies()[0]
	}
	if w := request(h, "POST", "/setup", `{"username":"test","password":"一二三四五六七八"}`, nil); w.Code != 400 {
		t.Fatal(w.Code)
	}
	a := login("/setup", "test!123")
	if w := request(h, "PUT", "/password", `{"current":"test!123","password":"1234567"}`, a); w.Code != 400 {
		t.Fatal(w.Code)
	}
	b := login("/session", "test!123")
	for path, code := range map[string]int{"/power": 400, "/ups": 400, "/shares": 400, "/preview/power": 404, "/storage/preview": 400} {
		if w := request(h, "POST", path, "{}", a); w.Code != code {
			t.Fatal(path, w.Code)
		}
	}
	if request(h, "POST", "/storage", "{\"action\":\"format\"}", a).Code != 400 {
		t.Fatal("format bypass")
	}
	change := func(old string) int {
		return request(h, "PUT", "/password", "{\"current\":\""+old+"\",\"password\":\"12345678\"}", a).Code
	}
	if change("bad") != 403 {
		t.Fatal("bad password")
	}
	s.auth.attempts = 8
	if change("test!123") != 429 {
		t.Fatal("rate")
	}
	s.auth.window = time.Time{}
	if change("test!123") != 204 || request(h, "GET", "/session", "", b).Code != 401 || request(h, "GET", "/session", "", a).Code != 401 {
		t.Fatal("password revocation")
	}
	a = login("/session", "12345678")
	b = login("/session", "12345678")
	if request(h, "DELETE", "/sessions", "", a).Code != 204 || request(h, "GET", "/session", "", b).Code != 401 {
		t.Fatal("session revocation")
	}
	a = login("/session", "12345678")
	w := httptest.NewRecorder()
	s.localHandler().ServeHTTP(w, httptest.NewRequest("DELETE", "/account", nil))
	if w.Code != 200 || s.auth.Name != "" || request(h, "GET", "/session", "", a).Code != 401 {
		t.Fatal("local reset")
	}
}

func TestPermissionTask(t *testing.T) {
	s := &Server{changed: make(chan struct{})}
	w := httptest.NewRecorder()
	j := s.admit(w, "permissions", "/srv/data/private", "")
	if j == nil {
		t.Fatal("start")
	}
	p := storage.Progress{Processed: 12, Changed: 3, Skipped: 2, Partial: 1, Reasons: map[string]int{"access": 1, "partial": 1}}
	s.finishPermissions(j, p)
	if j.Running || j.Index != 12 || j.Changed != 3 || j.Skipped != 2 || j.Partial != 1 {
		t.Fatal(j)
	}
	j = s.admit(w, "permissions", "/srv/data", "")
	if j == nil || j.Index+j.Changed+j.Skipped+j.Partial != 0 {
		t.Fatal("stale counts")
	}
	var buf strings.Builder
	defer log.SetOutput(log.Writer())
	log.SetOutput(&buf)
	req := storage.Permissions{Target: storage.Target{Path: "/srv/data"}, Subpath: "private"}
	p.Error = "private"
	auditPermissions(req, p, time.Second)
	line := buf.String()
	if strings.Contains(line, "private") || !strings.Contains(line, "scope=subdirectory") || !strings.Contains(line, "processed=12 changed=3 skipped=2 failed=true reasons=map[access:1 partial:1]") {
		t.Fatal(line)
	}
	buf.Reset()
	req.Subpath = ""
	auditPermissions(req, storage.Progress{}, time.Second)
	if strings.Contains(buf.String(), "reasons") || !strings.Contains(buf.String(), "scope=volume") {
		t.Fatal(buf.String())
	}
}
