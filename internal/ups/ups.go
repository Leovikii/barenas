package ups

import (
	"barenas/internal/native"
	"barenas/internal/storage"
	"context"
	"crypto/sha256"
	"embed"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"slices"
	"strings"
	"time"
)

//go:embed barenas-ups.* protect.sh
var files embed.FS

const limits = "/etc/nut/barenas-limits"

var validName = regexp.MustCompile(`^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,62}$`)

type Request struct {
	Preview                  *native.Changes `json:"-"`
	Action, Device, Revision string
	Delay, Charge, Runtime   int
}
type State struct {
	Request
	Error                      string
	Installed, Monitor, Active bool
	Values                     map[string]string
	Commands                   []string
}

func parse(text string) map[string]string {
	values := map[string]string{}
	for _, line := range strings.Split(text, "\n") {
		k, v, ok := strings.Cut(line, ": ")
		if !ok {
			continue
		}
		switch k {
		case "driver.name", "ups.model", "ups.status", "battery.charge", "battery.runtime", "ups.load", "ups.beeper.status", "ups.test.result":
			values[k] = strings.TrimSpace(v)
		}
	}
	return values
}
func command(ctx context.Context, bin string, args ...string) bool {
	return exec.CommandContext(ctx, "/usr/bin/"+bin, args...).Run() == nil
}
func nutTool(ctx context.Context, tool, password string, args ...string) string {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	base := []string{"--quiet", "--pipe", "--wait", "--collect", "--uid=nobody", "/usr/bin/" + tool}
	cmd := exec.CommandContext(ctx, "/usr/bin/systemd-run", append(base, args...)...)
	if password != "" {
		cmd.Stdin = strings.NewReader(password + "\n")
		out, e := cmd.CombinedOutput()
		if e != nil || !strings.HasSuffix(strings.TrimSpace(string(out)), "SUCCESS") {
			return ""
		}
		return "SUCCESS"
	}
	out, e := cmd.Output()
	if e != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}
func query(ctx context.Context, args ...string) string {
	return nutTool(ctx, "upsc", "", args...)
}

var controls = []string{"beeper.enable", "beeper.disable", "test.battery.start.quick"}

func capabilities(list string) []string {
	var result []string
	for _, line := range strings.Split(list, "\n") {
		cmd, _, ok := strings.Cut(line, " - ")
		if ok && slices.Contains(controls, cmd) {
			result = append(result, cmd)
		}
	}
	return result
}

var operator = regexp.MustCompile(`(?m)^\[barenas-control\]\n password = ([a-zA-Z0-9]{26,64})$`)

func controlPassword() string {
	b, err := os.ReadFile("/etc/nut/upsd.users")
	if err == nil {
		if match := operator.FindSubmatch(b); match != nil {
			return string(match[1])
		}
	}
	return ""
}

func (r Request) config() (string, error) {
	if !validName.MatchString(r.Device) || r.Delay < 0 || r.Delay > 86400 || r.Charge < 0 || r.Charge > 100 || r.Runtime < 0 || r.Runtime > 86400 || r.Delay+r.Charge+r.Runtime == 0 {
		return "", errors.New("请设置至少一个有效阈值")
	}
	return fmt.Sprintf("DEVICE=%s\nDELAY=%d\nCHARGE=%d\nRUNTIME=%d\n", r.Device, r.Delay, r.Charge, r.Runtime), nil
}
func status(ctx context.Context) (State, error) {
	s := State{Values: map[string]string{}}
	if _, e := os.Stat("/usr/bin/upsc"); e != nil {
		return s, nil
	}
	s.Installed = true
	s.Monitor = command(ctx, "systemctl", "is-active", "--quiet", "nut-monitor.service")
	s.Active = command(ctx, "systemctl", "is-active", "--quiet", "barenas-ups.timer")
	data, e := os.ReadFile(limits)
	if e != nil && !os.IsNotExist(e) {
		return s, e
	}
	s.Revision = fmt.Sprintf("%x", sha256.Sum256(data))
	if e == nil {
		_, err := fmt.Sscanf(string(data), "DEVICE=%s\nDELAY=%d\nCHARGE=%d\nRUNTIME=%d\n", &s.Device, &s.Delay, &s.Charge, &s.Runtime)
		want, valid := s.config()
		if err != nil || valid != nil || want != string(data) {
			return s, errors.New("本机策略文件已变更，请核对 " + limits)
		}
	} else {
		name := query(ctx, "-l", "127.0.0.1")
		if validName.MatchString(name) {
			s.Device = name
		}
	}
	if s.Device != "" {
		s.Values = parse(query(ctx, s.Device+"@127.0.0.1"))
		if s.Monitor && s.Values["ups.status"] == "OL" && controlPassword() != "" {
			s.Commands = capabilities(nutTool(ctx, "upscmd", "", "-l", s.Device+"@127.0.0.1"))
		}
	}
	return s, nil
}
func Handle(ctx context.Context, r Request) State {
	if r.Action != "list" {
		lock, e := storage.Lock()
		if e != nil {
			return State{Error: e.Error()}
		}
		defer lock.Close()
	}
	s, e := status(ctx)
	if e == nil && r.Action != "list" {
		e = apply(ctx, s, r)
	}
	if e != nil {
		return State{Error: e.Error()}
	}
	return s
}
func apply(ctx context.Context, s State, r Request) error {
	fail := errors.New("UPS 操作失败，请检查 NUT 和 systemd 日志")
	if !s.Installed || s.Revision != r.Revision || s.Device != r.Device {
		return errors.New("UPS 配置已变化，请刷新")
	}
	if r.Action == "setup" && s.Device == "" && !s.Monitor {
		return setup(ctx, r.Preview)
	}
	if r.Action == "disable" {
		if command(ctx, "systemctl", "disable", "--now", "barenas-ups.timer") && command(ctx, "systemctl", "stop", "barenas-ups.service") {
			os.Remove("/run/barenas-ups/onbattery")
			return nil
		}
		return fail
	}
	if slices.Contains(controls, r.Action) {
		pass := controlPassword()
		if pass == "" || !slices.Contains(s.Commands, r.Action) || query(ctx, s.Device+"@127.0.0.1", "ups.status") != "OL" {
			return errors.New("请检查 UPS 能力、市电与控制权限")
		}
		if nutTool(ctx, "upscmd", pass, "-u", "barenas-control", "-w", "-t", "5", s.Device+"@127.0.0.1", r.Action) != "SUCCESS" {
			return errors.New("驱动未确认操作，请核对设备状态")
		}
		return nil
	}
	if r.Action != "apply" || !s.Monitor || s.Values["ups.status"] != "OL" {
		return errors.New("请先确认市电供电与 NUT 监控状态")
	}
	data, e := r.config()
	if e != nil {
		return e
	}
	mon, e := os.ReadFile("/etc/nut/upsmon.conf")
	if e != nil || !primary(string(mon), s.Device) {
		return errors.New("仅支持本机唯一的 NUT 主监控设备")
	}
	for name, path := range map[string]string{"protect.sh": "/etc/nut/barenas-protect.sh", "barenas-ups.service": "/etc/systemd/system/barenas-ups.service", "barenas-ups.timer": "/etc/systemd/system/barenas-ups.timer"} {
		b, e := files.ReadFile(name)
		if e != nil {
			return fail
		}
		if c := r.Preview; c != nil {
			old, err := os.ReadFile(path)
			if os.IsNotExist(err) {
				c.Diff(path, "", string(b))
			} else if err != nil || string(old) != string(b) {
				return fail
			}
			continue
		}
		f, e := os.OpenFile(path, os.O_WRONLY|os.O_EXCL|os.O_CREATE, 0644)
		if os.IsExist(e) {
			old, e := os.ReadFile(path)
			if e != nil || string(old) != string(b) {
				return errors.New("保留已修改的 " + path)
			}
			continue
		}
		if e != nil {
			return fail
		}
		_, e = f.Write(b)
		if f.Close() != nil || e != nil {
			return fail
		}
	}
	before, e := os.ReadFile(limits)
	if e != nil && !os.IsNotExist(e) || fmt.Sprintf("%x", sha256.Sum256(before)) != r.Revision {
		return fail
	}
	if c := r.Preview; c != nil {
		c.Diff(limits, string(before), data)
		c.Actions = []string{"systemctl enable --now barenas-ups.timer"}
		return nil
	}
	if write([]byte(data)) != nil {
		return fail
	}
	if !command(ctx, "systemctl", "daemon-reload") || !command(ctx, "systemctl", "enable", "--now", "barenas-ups.timer") {
		if before == nil {
			os.Remove(limits)
		} else if write(before) != nil {
			return errors.New("策略恢复失败，请核对 " + limits)
		}
		return fail
	}
	return nil
}
func primary(text, name string) bool {
	count := 0
	for _, line := range strings.Split(text, "\n") {
		v := strings.Fields(line)
		if len(v) == 0 || v[0] != "MONITOR" {
			continue
		}
		if len(v) < 6 || (v[1] != name+"@localhost" && v[1] != name+"@127.0.0.1") || (v[5] != "primary" && v[5] != "master") {
			return false
		}
		count++
	}
	return count == 1
}
func write(data []byte) error {
	f, e := os.CreateTemp("/etc/nut", ".limits-")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	_, e = f.Write(data)
	if f.Close() != nil || e != nil {
		return errors.New("无法写入 UPS 策略")
	}
	return os.Rename(f.Name(), limits)
}
