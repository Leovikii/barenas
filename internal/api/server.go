package api

import (
	"barenas/internal/config"
	"barenas/internal/monitor"
	"barenas/internal/native"
	"barenas/internal/power"
	"barenas/internal/storage"
	"barenas/internal/update"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"

	"strings"
	"sync"
	"syscall"
	"time"
)

const Address = "[::]:80"

type Server struct {
	updates              updateCache
	updateRevision       uint64
	dir                  string
	files                fs.FS
	mu                   sync.Mutex
	passwordMu           sync.Mutex
	followers            chan struct{}
	shuttingDown         <-chan struct{}
	sampleMu             sync.Mutex
	sampler              monitor.Sampler
	viewers              int
	timer                *time.Timer
	sampled              time.Time
	sample               []byte
	changed              chan struct{}
	auth                 auth
	healthCache          map[string]storage.Health
	plans                map[string]preview
	storageRevision      uint64
	jobs                 []*job
	completed            []taskState
	guard                *os.File
	serial, taskRevision int64
	capacity             []monitor.Volume
	installation         native.Installation

	services      func() monitor.Services
	servicesUntil time.Time
}

func New(dir string, files fs.FS) (*Server, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	s := &Server{followers: make(chan struct{}, 2), dir: dir, files: files, changed: make(chan struct{})}
	path := s.path("account")
	err := config.Read(path, &s.auth.account)
	if errors.Is(err, os.ErrNotExist) {
		s.auth.Sessions = map[string]time.Time{}
		err = config.Write(path, s.auth.account)
	}
	if err != nil {
		return nil, err
	}
	if !s.auth.valid() {
		return nil, errors.New("无效的配置文件")
	}
	return s, nil
}
func (s *Server) path(name string) string { return filepath.Join(s.dir, name+".json") }
func (s *Server) notify()                 { close(s.changed); s.changed = make(chan struct{}) }
func (s *Server) Run(ctx context.Context, socket string) error {
	lock, err := os.OpenFile(s.path("service.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return err
	}
	defer lock.Close()
	if err = syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		return err
	}
	if fi, err := os.Lstat(socket); err == nil && fi.Mode()&os.ModeSocket != 0 {
		if err = os.Remove(socket); err != nil {
			return err
		}
	}
	l, err := net.Listen("unix", socket)
	if err != nil {
		return err
	}
	defer l.Close()
	if err = os.Chmod(socket, 0660); err != nil {
		return err
	}
	tcp, err := net.Listen("tcp", Address)
	if err != nil {
		return fmt.Errorf("WebUI 监听 %s 失败: %w", Address, err)
	}
	defer tcp.Close()
	s.guard, err = os.Open(filepath.Dir(socket))
	if err != nil {
		return err
	}
	defer s.guard.Close()
	s.serial = time.Now().UnixMicro()
	s.taskRevision = s.serial
	s.shuttingDown = ctx.Done()
	local := server(s.localHandler())
	web := server(s.handler())
	defer local.Close()
	defer web.Close()
	s.sampler = monitor.NewSampler()
	log.Print("WebUI listening on ", Address)
	done := make(chan error, 2)
	go func() { done <- web.Serve(tcp) }()
	go func() { done <- local.Serve(l) }()
	if err := notifyReady(os.Getenv("NOTIFY_SOCKET")); err != nil {
		return err
	}
	for {
		select {
		case <-ctx.Done():
			stop, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			return errors.Join(local.Shutdown(stop), web.Shutdown(stop))
		case err := <-done:
			return err
		}
	}
}

// Serialize reads separately so slow sensors never hold the session lock.
func (s *Server) overview(delta int) []byte {
	s.sampleMu.Lock()
	defer s.sampleMu.Unlock()
	s.viewers += delta
	if delta < 0 {
		if s.viewers == 0 && s.timer != nil {
			s.timer.Stop()
			s.timer = nil
		}
		return nil
	}
	return s.sampleOverview()
}
func (s *Server) sampleOverview() []byte {
	const interval = 2 * time.Second
	if time.Since(s.sampled) >= interval || s.sample == nil {
		x := s.sampler.Sample()
		data, err := json.Marshal(x)
		if err != nil {
			log.Print("总览编码失败")
			return nil
		}
		s.mu.Lock()
		s.sample, s.sampled = data, x.At
		s.notify()
		s.mu.Unlock()
	}
	if s.viewers > 0 && s.timer == nil {
		var timer *time.Timer
		timer = time.AfterFunc(time.Until(s.sampled.Add(interval)), func() {
			s.sampleMu.Lock()
			defer s.sampleMu.Unlock()
			if s.timer == timer {
				s.timer = nil
				s.sampleOverview()
			}
		})
		s.timer = timer
	}
	return s.sample
}
func server(h http.Handler) *http.Server {
	return &http.Server{Handler: h, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16384}
}

const prefix = "/api/v1"

func send(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, status int, reason string) {
	send(w, status, map[string]string{"error": reason})
}
func input(w http.ResponseWriter, r *http.Request, v any) bool {
	if config.Decode(http.MaxBytesReader(w, r.Body, 8192), v) != nil {
		fail(w, 400, "请求格式错误")
		return false
	}
	return true
}
func (s *Server) localHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /status", s.control)
	mux.HandleFunc("DELETE /account", s.control)
	return mux
}
func validHost(host string) bool {
	host = strings.TrimSuffix(host, ":80")
	if host == "localhost" {
		return true
	}
	if name, e := os.Hostname(); e == nil && (strings.EqualFold(host, name) || strings.EqualFold(host, name+".local")) {
		return true
	}
	ip := net.ParseIP(strings.Trim(host, "[]"))
	if ip == nil {
		return false
	}
	if ip.IsLoopback() {
		return true
	}
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return false
	}
	for _, addr := range addrs {
		if a, ok := addr.(*net.IPNet); ok && a.IP.Equal(ip) {
			return true
		}
	}
	return false
}
func (s *Server) serviceSummary(read func(context.Context) monitor.Services) monitor.Services {
	s.mu.Lock()
	if s.services == nil || !time.Now().Before(s.servicesUntil) {
		s.servicesUntil = time.Now().Add(10 * time.Second)
		// One browser disconnecting must not cancel the shared, time-limited read.
		revision := s.storageRevision
		s.services = sync.OnceValue(func() monitor.Services {
			summary := read(context.Background())
			s.mu.Lock()
			if s.storageRevision == revision {
				s.capacity = summary.Volumes
			}
			s.mu.Unlock()
			return summary
		})
	}
	get := s.services
	s.mu.Unlock()
	return get()
}

func (s *Server) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /setup", s.login)
	mux.HandleFunc("POST /setup", s.login)
	mux.HandleFunc("POST /session", s.login)
	mux.HandleFunc("GET /session", s.session)
	mux.HandleFunc("DELETE /session", s.session)
	mux.HandleFunc("DELETE /sessions", s.session)
	mux.HandleFunc("PUT /password", s.session)
	mux.HandleFunc("GET /services", func(w http.ResponseWriter, r *http.Request) {
		send(w, 200, s.serviceSummary(monitor.Summary))
	})
	mux.HandleFunc("GET /interfaces", func(w http.ResponseWriter, r *http.Request) {
		links, e := monitor.Interfaces()
		if e != nil {
			fail(w, 503, "无法读取网络接口")
			return
		}
		send(w, 200, links)
	})
	mux.HandleFunc("GET /overview", func(w http.ResponseWriter, r *http.Request) {
		data := s.overview(0)
		if data == nil {
			fail(w, 500, "读取失败")
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(data)
	})
	mux.HandleFunc("GET /update", s.updateStatus)
	mux.HandleFunc("PUT /update", s.updateStatus)
	mux.HandleFunc("POST /update/check", s.updateStatus)
	mux.HandleFunc("POST /update/apply", s.applyUpdate)
	mux.HandleFunc("GET /timezone", s.timezone)
	mux.HandleFunc("POST /timezone", s.timezone)
	mux.HandleFunc("GET /power", s.power)
	mux.HandleFunc("POST /power", s.power)
	mux.HandleFunc("POST /system/power", func(w http.ResponseWriter, r *http.Request) {
		var req struct{ Action string }
		if !input(w, r, &req) {
			return
		}
		if !power.SystemAction(req.Action) {
			fail(w, 400, "请求格式错误")
			return
		}
		var result storage.Result
		if !helper(w, r, map[string]string{"system": req.Action}, &result, 10*time.Second) {
			return
		}
		if result.Error != "" {
			fail(w, 409, result.Error)
			return
		}
		w.WriteHeader(204)
	})
	mux.HandleFunc("GET /ups", s.ups)
	mux.HandleFunc("POST /ups", s.ups)
	mux.HandleFunc("GET /docker", s.docker)
	mux.HandleFunc("POST /docker", s.docker)
	mux.HandleFunc("GET /shares", s.shares)
	mux.HandleFunc("POST /shares", s.shares)
	mux.HandleFunc("GET /components", s.components)
	mux.HandleFunc("POST /components", s.components)
	mux.HandleFunc("POST /storage", s.volume)
	mux.HandleFunc("POST /files", s.filesRequest)
	mux.HandleFunc("POST /files/cancel", s.cancelFiles)
	mux.HandleFunc("POST /storage/permissions", s.permissions)
	mux.HandleFunc("POST /storage/preview", s.volume)
	mux.HandleFunc("POST /storage/apply", s.volume)
	mux.HandleFunc("GET /health", s.health)
	mux.HandleFunc("GET /storage/pools", func(w http.ResponseWriter, r *http.Request) {
		pools, err := storage.Pools()
		if err != nil {
			fail(w, 503, "无法读取存储池")
			return
		}
		send(w, 200, pools)
	})
	mux.HandleFunc("GET /storage", func(w http.ResponseWriter, r *http.Request) {
		devices, err := storage.Inventory(r.Context())
		if err != nil {
			fail(w, 503, "无法读取磁盘信息")
			return
		}
		s.pruneHealth(devices)
		send(w, 200, devices)
	})
	mux.HandleFunc("GET /logs", s.logs)
	mux.HandleFunc("GET /maintenance", s.maintenance)
	mux.HandleFunc("GET /events", s.stream)
	api := http.StripPrefix(prefix, mux)
	static := http.FileServerFS(s.files)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'")
		if !validHost(r.Host) || (r.Method != "GET" && r.Header.Get("Origin") != "http://"+r.Host) {
			fail(w, 403, "访问来源无效")
			return
		}
		if !strings.HasPrefix(r.URL.Path, prefix+"/") {
			p := r.URL.Path
			if (strings.HasPrefix(p, "/assets/") || strings.HasPrefix(p, "/apps/") || p == "/barenas.svg") && fs.ValidPath(p[1:]) {
				f, err := fs.Stat(s.files, p[1:])
				if err != nil || !f.Mode().IsRegular() {
					http.NotFound(w, r)
					return
				}
				cache := "public, max-age=86400"
				if strings.HasPrefix(p, "/assets/") {
					cache = "public, max-age=31536000, immutable"
				}
				w.Header().Set("Cache-Control", cache)
			}
			static.ServeHTTP(w, r)
			return
		}
		if r.URL.Path != prefix+"/setup" && !(r.Method == "POST" && r.URL.Path == prefix+"/session") {
			if !s.authorize(w, r) {
				return
			}
		}
		if r.Method == "POST" && (r.URL.Path == prefix+"/system/power" || r.URL.Path == prefix+"/timezone") {
			resources := []string{"*"}
			if r.URL.Path == prefix+"/timezone" {
				resources = []string{"power", "zone"}
			}
			j := s.admit(w, "", "", "", resources...)
			if j == nil {
				return
			}
			defer s.finish(j, "")
		}
		api.ServeHTTP(w, r)
	})
}
func (s *Server) stream(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/event-stream")
	rc := http.NewResponseController(w)
	s.overview(1)
	defer s.overview(-1)
	var last time.Time
	var storageRev, updateRev uint64
	var previous taskList
	var trackingUpdate bool
	first := true
	for {
		s.mu.Lock()
		b, at, signal := s.sample, s.sampled, s.changed
		nextUpdate := s.updateRevision
		nextStorage := s.storageRevision
		next := previous
		changed := first || s.taskRevision != previous.Version
		if changed || trackingUpdate {
			next = s.snapshotLocked()
		}
		valid := s.auth.Sessions[key(r)].After(time.Now())
		s.mu.Unlock()
		if !valid {
			return
		}
		rc.SetWriteDeadline(time.Now().Add(10 * time.Second))
		trackingUpdate = false
		for i, t := range next.Tasks {
			if t.Kind == "update" && t.Running {
				trackingUpdate = true
				var result update.Result
				if config.Read(update.ResultPath, &result) == nil && result.Version == t.Target && result.Stage != "" {
					next.Tasks[i].Stage = result.Stage
					if !changed && previous.Tasks[i].Stage != result.Stage {
						changed = true
					}
				}
			}
		}
		if nextStorage != storageRev {
			if _, e := fmt.Fprintf(w, "event: storage.updated\ndata: {\"revision\":%d}\n\n", nextStorage); e != nil {
				return
			}
			storageRev = nextStorage
		}
		if changed {
			previous = next
			data, err := json.Marshal(next)
			if err != nil {
				return
			}
			if _, err = fmt.Fprintf(w, "event: task.progress\ndata: %s\n\n", data); err != nil {
				return
			}
		}
		if first {
			first = false
			if _, e := fmt.Fprintf(w, "event: system.suspend\ndata: %t\n\n", power.CanSuspend()); e != nil {
				return
			}
		}
		if nextUpdate != updateRev {
			if _, e := fmt.Fprintf(w, "event: update.changed\ndata: %d\n\n", nextUpdate); e != nil {
				return
			}
			updateRev = nextUpdate
		}
		if !last.Equal(at) {
			if _, e := fmt.Fprintf(w, "event: overview.updated\ndata: %s\n\n", b); e != nil {
				return
			}
			last = at
		}
		if rc.Flush() != nil {
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-s.shuttingDown:
			return
		case <-signal:
		}
	}
}
func notifyReady(path string) error {
	if path == "" {
		return nil
	}
	conn, err := net.DialTimeout("unixgram", path, time.Second)
	if err != nil {
		return err
	}
	defer conn.Close()
	if err = conn.SetWriteDeadline(time.Now().Add(time.Second)); err != nil {
		return err
	}
	_, err = conn.Write([]byte("READY=1"))
	return err
}
