package power

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"strings"
)

type Link struct {
	Name               string
	Supported, Enabled bool
}

var nicName = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,14}$`)

func parseLink(name, text string) Link {
	l := Link{Name: name}
	for _, line := range strings.Split(text, "\n") {
		key, value, _ := strings.Cut(strings.TrimSpace(line), ": ")
		switch key {
		case "Supports Wake-on":
			l.Supported = strings.Contains(value, "g")
		case "Wake-on":
			l.Enabled = strings.Contains(value, "g")
		}
	}
	return l
}
func links(ctx context.Context) []Link {
	result := []Link{}
	b, e := os.ReadFile("/proc/1/net/dev")
	if e != nil {
		return result
	}
	for _, row := range strings.Split(string(b), "\n") {
		name, _, ok := strings.Cut(strings.TrimSpace(row), ":")
		if !ok || name == "lo" || !nicName.MatchString(name) || strings.HasPrefix(name, "veth") || strings.HasPrefix(name, "docker") {
			continue
		}
		data, _ := exec.CommandContext(ctx, "/usr/bin/systemd-run", "--quiet", "--collect", "--wait", "--pipe", "/usr/sbin/ethtool", name).Output()
		result = append(result, parseLink(name, string(data)))
	}
	return result
}
func (s *State) network(ctx context.Context, r Request) error {
	_, e := os.Stat("/usr/sbin/ethtool")
	s.Ethtool = e == nil
	s.Links = []Link{}
	if !s.Ethtool {
		if r.Action == "list" {
			return nil
		}
		return errors.New("请检查 ethtool 安装状态")
	}
	s.Links = links(ctx)
	if r.Action == "list" {
		return nil
	}
	for _, l := range s.Links {
		if l.Name != r.ID || !l.Supported || l.Enabled == r.Enable {
			continue
		}
		unit := "barenas-wol-" + l.Name + ".service"
		path := "/etc/systemd/system/" + unit
		value := "d"
		if r.Enable {
			value = "g"
		}
		body := func(v string) string {
			return fmt.Sprintf("[Unit]\nDescription=Wake on LAN for %s\nAfter=network.target\n\n[Service]\nType=oneshot\nExecStart=/usr/sbin/ethtool -s %s wol %s\n\n[Install]\nWantedBy=multi-user.target\n", l.Name, l.Name, v)
		}
		old, e := os.ReadFile(path)
		if !os.IsNotExist(e) && string(old) != body("g") && string(old) != body("d") {
			return changed
		}
		if c := r.Preview; c != nil {
			c.Diff(path, string(old), body(value))
			c.Actions = []string{"systemctl enable --now " + unit}
			return nil
		}
		if e = write(path, []byte(body(value))); e != nil {
			return e
		}
		ctl := func(args ...string) bool { return exec.CommandContext(ctx, "/usr/bin/systemctl", args...).Run() == nil }
		if ctl("daemon-reload") && ctl("enable", "--now", unit) {
			for _, next := range links(ctx) {
				if next.Name == l.Name && next.Supported && next.Enabled == r.Enable {
					return nil
				}
			}
		}
		if old != nil {
			write(path, old)
			ctl("daemon-reload")
			ctl("start", unit)
		} else {
			ctl("disable", unit)
			os.Remove(path)
			ctl("daemon-reload")
		}
		return errors.New("网络唤醒未通过检查，请核对网卡状态")
	}
	return changed
}
