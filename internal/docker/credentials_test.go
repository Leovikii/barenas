package docker

import (
	"crypto/sha512"
	"encoding/base64"
	"golang.org/x/crypto/pbkdf2"
	"regexp"
	"strings"
	"testing"
)

func TestCredentials(t *testing.T) {
	c := Credentials{"test.user-42", "test!1234"}
	r := Request{Template: "qbittorrent", Action: "deploy", Credentials: &c}
	if !r.ValidCredentials() {
		t.Fatal("valid credentials rejected")
	}
	format := regexp.MustCompile(`^\nWebUI\\Username=test\.user-42\nWebUI\\Password_PBKDF2="@ByteArray\(([^:]+):([^)]+)\)"\n$`)
	data := c.preferences()
	m := format.FindStringSubmatch(data)
	if m == nil || strings.Contains(data, c.Password) || data == c.preferences() {
		t.Fatal("format or random salt")
	}
	salt, err := base64.StdEncoding.DecodeString(m[1])
	if err != nil || len(salt) != 16 || base64.StdEncoding.EncodeToString(pbkdf2.Key([]byte(c.Password), salt, 100000, 64, sha512.New)) != m[2] {
		t.Fatal("wrong key")
	}
	for _, bad := range []Credentials{{"bad\n[Preferences]", c.Password}, {"bad=key", c.Password}, {"@ByteArray(x)", c.Password}, {"admin", "tooShort\r"}, {"admin", "short"}, {"admin", "with space"}} {
		r.Credentials = &bad
		if r.ValidCredentials() {
			t.Fatal("invalid credentials")
		}
	}
	r.Credentials = &c
	r.Action = "redeploy"
	if r.ValidCredentials() {
		t.Fatal("redeploy")
	}
	r.Action = "deploy"
	r.Template = "openlist"
	if r.ValidCredentials() {
		t.Fatal("other app")
	}
}
