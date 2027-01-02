package ups

import (
	"barenas/internal/native"
	"barenas/internal/storage"
	"context"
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

//go:embed barenas-ups.*
var files embed.FS

const limits = "/etc/nut/barenas-limits"

func protection() (native.PolicyFiles, error) {
	return native.ReadPolicy(limits, "/etc/systemd/system/barenas-ups.service", "/etc/systemd/system/barenas-ups.timer")
}

var validName = regexp.MustCompile(`^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,62}$`)

type Request struct {
	Action, Device, Revision string
	Delay, Charge, Runtime   int
}
type State struct {
	Stage string `json:",omitempty"`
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
func online(status string) bool {
	flags := strings.Fields(status)
	return slices.Contains(flags, "OL") && !slices.Contains(flags, "OB")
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

func (r Request) singleCondition() bool {
	return (r.Delay > 0 && r.Charge == 0 && r.Runtime == 0) || (r.Charge > 0 && r.Delay == 0 && r.Runtime == 0) || (r.Runtime > 0 && r.Delay == 0 && r.Charge == 0)
}
func (r Request) config() (string, error) {
	if !r.singleCondition() {
		return "", errors.New("请选择一个关机条件")
	}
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
	if _, e := os.Stat("/usr/sbin/upsd"); e != nil {
		return s, nil
	}
	s.Installed = true
	s.Monitor = native.Systemctl(ctx, "is-active", "--quiet", "nut-monitor.service")
	s.Active = native.Systemctl(ctx, "is-active", "--quiet", "barenas-ups.timer")
	old, e := protection()
	if e != nil {
		return s, errors.New("UPS 配置已变化，请刷新")
	}
	s.Revision = old.Revision()
	if data := old[limits]; data != nil {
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
		if s.Monitor && online(s.Values["ups.status"]) && controlPassword() != "" {
			s.Commands = capabilities(nutTool(ctx, "upscmd", "", "-l", s.Device+"@127.0.0.1"))
		}
	}
	return s, nil
}
func Handle(ctx context.Context, r Request, progress func(string)) State {
	if r.Action != "list" {
		lock, e := storage.Shared("ups", nil)
		if e != nil {
			return State{Error: e.Error()}
		}
		defer lock.Close()
	}
	s, e := status(ctx)
	if e == nil && r.Action != "list" {
		e = apply(ctx, s, r, progress)
		if e == nil && r.Action == "setup" {
			progress("验证监控")
			s, e = status(ctx)
			if e == nil && (!s.Monitor || s.Values["ups.status"] == "") {
				e = errors.New("请检查 NUT 配置和市电供电")
			}
		}
	}
	if e != nil {
		return State{Error: e.Error()}
	}
	return s
}
func clearBatteryTime() error {
	err := os.Remove("/run/barenas-ups/onbattery")
	if os.IsNotExist(err) {
		return nil
	}
	return err
}
func apply(ctx context.Context, s State, r Request, progress func(string)) error {
	fail := errors.New("UPS 操作失败，请检查 NUT 和 systemd 日志")
	if !s.Installed || s.Revision != r.Revision || s.Device != r.Device {
		return errors.New("UPS 配置已变化，请刷新")
	}
	if r.Action == "setup" && !s.Monitor {
		if s.Device == "" {
			return setup(ctx, progress)
		}
		progress("正在恢复监控")
		mon, e := os.ReadFile("/etc/nut/upsmon.conf")
		if e != nil || !primary(string(mon), s.Device) || !online(s.Values["ups.status"]) || !native.Systemctl(ctx, "start", "nut-monitor.service") {
			return errors.New("请检查 NUT 配置和市电供电")
		}
		return nil
	}
	if r.Action == "disable" {
		if !s.Monitor || !online(s.Values["ups.status"]) || r.Delay != 0 || r.Charge != 0 || r.Runtime != 0 {
			return errors.New("请先确认市电供电与 NUT 监控状态")
		}
		old, err := protection()
		if err != nil || old.Revision() != r.Revision {
			return errors.New("UPS 配置已变化，请刷新")
		}
		if native.Systemctl(ctx, "disable", "--now", "barenas-ups.timer") && native.Systemctl(ctx, "stop", "barenas-ups.service") {
			if old[limits] != nil && old.Replace(limits, nil) != nil {
				return fail
			}
			if err := clearBatteryTime(); err != nil {
				return fail
			}
			return nil
		}
		return fail
	}
	if slices.Contains(controls, r.Action) {
		if r.Action == Quick && (testingBattery(s.Values) || !s.Monitor) {
			return errors.New("请检查 UPS 能力、市电与控制权限")
		}
		pass := controlPassword()
		if pass == "" || !slices.Contains(s.Commands, r.Action) || !online(query(ctx, s.Device+"@127.0.0.1", "ups.status")) {
			return errors.New("请检查 UPS 能力、市电与控制权限")
		}
		if r.Action == Quick {
			progress("发送自检命令")
		}
		if nutTool(ctx, "upscmd", pass, "-u", "barenas-control", "-w", "-t", "5", s.Device+"@127.0.0.1", r.Action) != "SUCCESS" {
			return errors.New("驱动未确认操作，请核对设备状态")
		}
		if r.Action == Quick {
			progress("等待自检结果")
			return waitTest(ctx, s.Device, s.Values["ups.test.result"], progress)
		}
		return nil
	}
	if r.Action != "apply" || !s.Monitor || !online(s.Values["ups.status"]) {
		return errors.New("请先确认市电供电与 NUT 监控状态")
	}
	if r.Charge > 0 && s.Values["battery.charge"] == "" || r.Runtime > 0 && s.Values["battery.runtime"] == "" {
		return errors.New("缺少读数的条件不可用")
	}
	data, e := r.config()
	if e != nil {
		return e
	}
	mon, e := os.ReadFile("/etc/nut/upsmon.conf")
	if e != nil || !primary(string(mon), s.Device) {
		return errors.New("仅支持本机唯一的 NUT 主监控设备")
	}
	old, e := protection()
	if e != nil || old.Revision() != r.Revision {
		return errors.New("UPS 配置已变化，请刷新")
	}
	next := native.PolicyFiles{limits: []byte(data)}
	for _, name := range []string{"barenas-ups.service", "barenas-ups.timer"} {
		path := "/etc/systemd/system/" + name
		next[path], e = files.ReadFile(name)
		if e != nil {
			return fail
		}
	}
	written, e := old.Apply(next)
	if e != nil || clearBatteryTime() != nil {
		if written.Restore(old) != nil {
			return errors.New("策略恢复失败，请核对 " + limits)
		}
		return fail
	}
	if native.Systemctl(ctx, "daemon-reload") && native.Systemctl(ctx, "enable", "--now", "barenas-ups.timer") {
		return nil
	}
	ctx, cancel := native.Rollback()
	defer cancel()
	if !s.Active {
		native.Systemctl(ctx, "disable", "--now", "barenas-ups.timer")
	}
	if written.Restore(old) != nil {
		return errors.New("策略恢复失败，请核对 " + limits)
	}
	native.Systemctl(ctx, "daemon-reload")
	return fail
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
