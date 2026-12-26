package samba

import (
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

type Share struct {
	Name    string   `json:"name"`
	Path    string   `json:"path"`
	Source  string   `json:"source"`
	Readers []string `json:"readers"`
	Writers []string `json:"writers"`
	Guest   bool     `json:"guest"`
}

const begin = "# BareNAS shares\n"
const end = "# End BareNAS shares\n"

var namePattern = regexp.MustCompile(`^[a-z][a-z0-9_]{0,29}$`)
var pathPattern = regexp.MustCompile(`^/srv/[a-zA-Z0-9][a-zA-Z0-9_]{0,47}$`)
var sourcePattern = regexp.MustCompile(`^(UUID=[a-fA-F0-9-]{36}|[a-zA-Z0-9][a-zA-Z0-9_]{0,47})$`)

func validName(name string) bool {
	return namePattern.MatchString(name) && !slices.Contains([]string{"root", "nobody", "bnsfiles", "barenas", "homes", "global", "printers"}, name)
}
func (s Share) validate(users []string) error {
	if !validName(s.Name) || !pathPattern.MatchString(s.Path) || !sourcePattern.MatchString(s.Source) {
		return errors.New("共享名称或挂载来源无效")
	}
	if len(s.Readers)+len(s.Writers) == 0 && !s.Guest {
		return errors.New("请选择共享用户")
	}
	seen := map[string]bool{}
	for _, name := range slices.Concat(s.Readers, s.Writers) {
		if !validName(name) || !slices.Contains(users, name) || seen[name] {
			return errors.New("共享用户不存在或权限重复")
		}
		seen[name] = true
	}
	return nil
}
func render(shares []Share) string {
	if len(shares) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString(begin)
	for _, s := range shares {
		valid := slices.Concat(s.Readers, s.Writers)
		guest := "no"
		if s.Guest {
			valid = append(valid, "nobody")
			guest = "yes"
		}
		fmt.Fprintf(&b, "[%s]\n    path = %s/%s\n    read only = yes\n    guest ok = %s\n    valid users = %s\n    write list = %s\n    force user = bnsfiles\n    follow symlinks = no\n    root preexec = /usr/bin/findmnt -rn -M %s -S %s\n    root preexec close = yes\n", s.Name, s.Path, s.Name, guest, strings.Join(valid, " "), strings.Join(s.Writers, " "), s.Path, s.Source)
	}
	b.WriteString(end)
	return b.String()
}
func parse(data string) (string, []Share, error) {
	before, tail, ok := strings.Cut(data, begin)
	shares := []Share{}
	if !ok {
		return data, shares, nil
	}
	body, after, closed := strings.Cut(tail, end)
	invalid := errors.New("共享配置已被外部修改，请检查 smb.conf")
	if !closed || strings.Contains(after, begin) {
		return "", nil, invalid
	}
	for _, line := range strings.Split(body, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "[") {
			shares = append(shares, Share{Name: strings.Trim(line, "[]"), Readers: []string{}, Writers: []string{}})
			continue
		}
		if len(shares) == 0 {
			return "", nil, invalid
		}
		s := &shares[len(shares)-1]
		k, value, _ := strings.Cut(line, " = ")
		switch k {
		case "path":
			s.Path = filepath.Dir(value)
		case "guest ok":
			s.Guest = value == "yes"
		case "valid users":
			for _, name := range strings.Fields(value) {
				if name != "nobody" {
					s.Readers = append(s.Readers, name)
				}
			}
		case "write list":
			s.Writers = strings.Fields(value)
			s.Readers = slices.DeleteFunc(s.Readers, func(n string) bool { return slices.Contains(s.Writers, n) })
		case "root preexec":
			_, s.Source, _ = strings.Cut(value, " -S ")
		}
	}
	for _, s := range shares {
		if s.validate(slices.Concat(s.Readers, s.Writers)) != nil {
			return "", nil, invalid
		}
	}
	if render(shares) != begin+body+end {
		return "", nil, invalid
	}
	return before + after, shares, nil
}
func compose(base string, shares []Share) string {
	if len(shares) == 0 {
		return base
	}
	if !strings.HasSuffix(base, "\n") {
		base += "\n"
	}
	return base + render(shares)
}
