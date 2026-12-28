package api

import (
	"barenas/internal/config"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"golang.org/x/crypto/argon2"
	"log"
	"maps"
	"net/http"
	"strings"
	"time"
	"unicode"
)

const lifetime = 90 * 24 * time.Hour

type account struct {
	Name       string
	Salt, Hash []byte
	Sessions   map[string]time.Time
}
type auth struct {
	account
	attempts int
	window   time.Time
}

func (a *auth) valid() bool {
	return a.Sessions != nil && ((a.Name == "" && len(a.Sessions) == 0 && a.Hash == nil && a.Salt == nil) || (a.Name != "" && len(a.Salt) == 16 && len(a.Hash) == 32))
}
func (s *Server) commit(a account) bool {
	if err := config.Write(s.path("account"), a); err != nil {
		return false
	}
	s.auth.account = a
	return true
}

func (s *Server) control(w http.ResponseWriter, r *http.Request) {
	s.passwordMu.Lock()
	defer s.passwordMu.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	a := &s.auth
	local := func(zh, en string) string {
		if r.Header.Get("Accept-Language") == "en" {
			return en
		}
		return zh
	}
	switch r.Method {
	case "DELETE":
		if !s.commit(account{Sessions: map[string]time.Time{}}) {
			fail(w, 500, local("无法重置", "Admin reset failed."))
			return
		}
		a.attempts = 0
		s.notify()
		log.Print("管理员已重置")
		send(w, 200, map[string]string{"message": local("管理员已重置。请在网页重新创建", "Admin reset. Create a new admin in the WebUI.")})
	default:
		state := local("管理员未创建", "Admin not configured")
		if a.Name != "" {
			state = local("管理员已创建", "Admin configured")
		}
		send(w, 200, map[string]string{"message": "WebUI " + Address + " — " + state})
	}
}

func digest(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}
func key(r *http.Request) string {
	c, e := r.Cookie("barenas")
	if e != nil {
		return ""
	}
	return digest(c.Value)
}
func cookie(w http.ResponseWriter, value string, expiry time.Time) {
	http.SetCookie(w, &http.Cookie{Name: "barenas", Value: value, Path: prefix, Expires: expiry, HttpOnly: true, SameSite: http.SameSiteStrictMode})
}
func hashPassword(password string, salt []byte) []byte {
	return argon2.IDKey([]byte(password), salt, 3, 64*1024, 2, 32)
}
func (a *account) setPassword(p string) {
	a.Salt = make([]byte, 16)
	rand.Read(a.Salt)
	a.Hash = hashPassword(p, a.Salt)
	a.Sessions = map[string]time.Time{}
}
func (a *auth) limited(now time.Time) bool {
	if !now.Before(a.window) {
		a.window = now.Add(time.Minute)
		a.attempts = 0
	}
	a.attempts++
	return a.attempts > 8
}
func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	if r.Method == "GET" {
		s.mu.Lock()
		needed := s.auth.Name == ""
		s.mu.Unlock()
		send(w, 200, map[string]bool{"required": needed})
		return
	}
	var body struct{ Username, Password string }
	if !input(w, r, &body) {
		return
	}
	s.passwordMu.Lock()
	defer s.passwordMu.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	a := &s.auth
	now := time.Now()
	if a.limited(now) {
		fail(w, 429, "请稍后重试")
		return
	}
	next := a.account
	if r.URL.Path == "/setup" {
		if a.Name != "" {
			fail(w, 409, "管理员已存在")
			return
		}
		name := strings.TrimSpace(body.Username)
		if name == "" || len(name) > 64 || strings.IndexFunc(name, unicode.IsControl) >= 0 {
			fail(w, 400, "请输入有效用户名")
			return
		}
		if !config.ValidPassword(body.Password) {
			fail(w, 400, "至少 8 位，仅限英文字母、数字和半角标点，不含空格")
			return
		}
		next.Name = name
		s.mu.Unlock()
		next.setPassword(body.Password)
		s.mu.Lock()
	} else {
		s.mu.Unlock()
		valid := next.Name != "" && subtle.ConstantTimeCompare(hashPassword(body.Password, next.Salt), next.Hash) == 1
		s.mu.Lock()
		if !valid || body.Username != a.Name {
			fail(w, 401, "用户名或密码错误")
			return
		}
		next.Sessions = maps.Clone(a.Sessions)
	}
	for id, t := range next.Sessions {
		if !now.Before(t) {
			delete(next.Sessions, id)
		}
	}
	token := rand.Text()
	expiry := now.Add(lifetime)
	next.Sessions[digest(token)] = expiry
	if !s.commit(next) {
		fail(w, 500, "无法保存账号")
		return
	}
	a.attempts = 0
	cookie(w, token, expiry)
	log.Print("Web 登录成功")
	send(w, 200, map[string]string{"username": next.Name})
}
func (s *Server) authorize(w http.ResponseWriter, r *http.Request) bool {
	id := key(r)
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	if !now.Before(s.auth.Sessions[id]) {
		fail(w, 401, "请登录")
		return false
	}
	if s.auth.Sessions[id].Sub(now) < lifetime-24*time.Hour && r.Header.Get("X-BareNAS-Active") == "1" && r.Header.Get("Sec-Fetch-Site") != "cross-site" {
		next := s.auth.account
		next.Sessions = maps.Clone(next.Sessions)
		next.Sessions[id] = now.Add(lifetime)
		if !s.commit(next) {
			fail(w, 500, "无法保存会话")
			return false
		}
		c, _ := r.Cookie("barenas")
		cookie(w, c.Value, next.Sessions[id])
	}
	return true
}

func (s *Server) session(w http.ResponseWriter, r *http.Request) {
	var body struct{ Current, Password string }
	if r.Method == "PUT" && !input(w, r, &body) {
		return
	}
	s.passwordMu.Lock()
	defer s.passwordMu.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	next := s.auth.account
	if !next.Sessions[key(r)].After(time.Now()) {
		fail(w, 401, "请登录")
		return
	}
	switch r.Method {
	case "GET":
		send(w, 200, map[string]string{"username": next.Name})
		return
	case "PUT":
		if !config.ValidPassword(body.Password) {
			fail(w, 400, "至少 8 位，仅限英文字母、数字和半角标点，不含空格")
			return
		}
		if s.auth.limited(time.Now()) {
			fail(w, 429, "请稍后重试")
			return
		}
		s.mu.Unlock()
		valid := subtle.ConstantTimeCompare(hashPassword(body.Current, next.Salt), next.Hash) == 1
		if valid {
			next.setPassword(body.Password)
		}
		s.mu.Lock()
		if !valid {
			fail(w, 403, "当前密码错误")
			return
		}
	case "DELETE":
		if r.URL.Path == "/sessions" {
			next.Sessions = map[string]time.Time{}
		} else {
			next.Sessions = maps.Clone(next.Sessions)
			delete(next.Sessions, key(r))
		}
	}
	if !s.commit(next) {
		fail(w, 500, "保存失败")
		return
	}
	s.notify()
	cookie(w, "", time.Unix(1, 0))
	log.Print("Web 会话已撤销")
	w.WriteHeader(204)
}
