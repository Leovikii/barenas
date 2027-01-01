package power

import (
	"barenas/internal/native"
	"context"
	"crypto/sha256"
	_ "embed"
	"errors"
	"fmt"
	"net/netip"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

//go:embed wake.sh
var wake string

const serviceFile = "/etc/systemd/system/barenas-auto.service"
const timerFile = "/etc/systemd/system/barenas-auto.timer"
const params = "/etc/default/barenas-auto"
const reasonDir = "/run/barenas-auto"

type Schedule struct {
	From, Until, WakeTime, Days, Hosts string
	Idle, Interval                     int
}

func (p Schedule) valid() bool {
	for _, v := range []string{p.From, p.Until, p.WakeTime} {
		t, e := time.Parse("15:04", v)
		if e != nil || t.Format("15:04") != v {
			return false
		}
	}
	if p.From == p.Until || p.Idle < 5 || p.Idle > 1440 || p.Interval < 1 || p.Interval > p.Idle || p.Interval > 60 || !regexp.MustCompile(`^[1-7]{1,7}$`).MatchString(p.Days) {
		return false
	}
	ips := strings.Fields(p.Hosts)
	if len(ips) > 12 || strings.Join(ips, " ") != p.Hosts {
		return false
	}
	for _, v := range ips {
		ip, e := netip.ParseAddr(v)
		if e != nil || !ip.Is4() || !ip.IsPrivate() {
			return false
		}
	}
	return true
}

const unit = `[Unit]
Description=NAS idle shutdown check
After=network.target

[Service]
SyslogIdentifier=barenas-auto
Type=oneshot
RuntimeDirectory=barenas-auto
RuntimeDirectoryPreserve=yes
EnvironmentFile=/etc/default/barenas-auto
ExecStart=/bin/sh /var/lib/barenas-policy/auto.sh
TimeoutStartSec=55
NoNewPrivileges=yes
`

func (p Schedule) config() string {
	return fmt.Sprintf("FROM=%s\nUNTIL=%s\nIDLE=%d\nINTERVAL=%d\nWAKE=%s\nDAYS=%s\nHOSTS=%s\n", strings.ReplaceAll(p.From, ":", ""), strings.ReplaceAll(p.Until, ":", ""), p.Idle, p.Interval, p.WakeTime, p.Days, p.Hosts)
}
func (p Schedule) timer() string {
	return fmt.Sprintf(`[Unit]
Description=NAS idle timer

[Timer]
OnBootSec=5min
OnUnitActiveSec=%dmin
AccuracySec=5s

[Install]
WantedBy=timers.target
`, p.Interval)
}
func parseSchedule(unit string) (Schedule, error) {
	var p Schedule
	args, rest, _ := strings.Cut(unit, "\nHOSTS=")
	var from, until string
	n, e := fmt.Sscanf(strings.ReplaceAll(args, "\n", " "), "FROM=%s UNTIL=%s IDLE=%d INTERVAL=%d WAKE=%s DAYS=%s", &from, &until, &p.Idle, &p.Interval, &p.WakeTime, &p.Days)
	if e != nil || n != 6 || len(from) != 4 || len(until) != 4 {
		return p, changed
	}
	p.From = from[:2] + ":" + from[2:]
	p.Until = until[:2] + ":" + until[2:]
	p.Hosts = strings.TrimSuffix(rest, "\n")
	if !p.valid() || p.config() != unit {
		return p, changed
	}
	return p, nil
}
func (s *State) automatic(ctx context.Context, r Change, revision string) error {
	ctl := func(args ...string) bool { return native.Systemctl(ctx, args...) }
	s.Auto = ctl("is-active", "--quiet", "barenas-auto.timer")
	reason, _ := os.ReadFile(reasonDir + "/reason")
	s.Reason = strings.TrimSpace(string(reason))
	if _, e := os.Stat(reasonDir + "/hold"); e == nil {
		s.Hold = true
	}
	var err error
	old := map[string][]byte{}
	for _, file := range []string{serviceFile, timerFile, params} {
		b, e := policyFile(file)
		if e != nil && !os.IsNotExist(e) {
			return e
		}
		old[file] = b
	}
	if old[params] != nil {
		s.Schedule, err = parseSchedule(string(old[params]))
		if err != nil {
			return errors.New("请核对本机自动关机文件")
		}
	}
	s.autoRevision = fmt.Sprintf("%x-%t-%t", sha256.Sum256([]byte(fmt.Sprintf("%q", old))), s.Auto, s.Hold)
	if r.Action == "list" {
		if s.Auto && old[params] != nil {
			cmd := exec.CommandContext(ctx, "/bin/sh", "-c", wake+"\nalarm=$(next_wake) && date -d \"@$alarm\" '+%F %R %Z'")
			cmd.Env = []string{"PATH=/usr/bin:/bin", "DAYS=" + s.Schedule.Days, "WAKE=" + s.Schedule.WakeTime}
			if out, err := cmd.Output(); err == nil {
				s.NextWake = strings.TrimSpace(string(out))
			}
		}
		return nil
	}
	if revision != s.autoRevision {
		return errors.New("自动关机策略已变化，请刷新")
	}
	if r.Action == "disable-auto" && s.Auto {
		if !ctl("disable", "--now", "barenas-auto.timer") || !ctl("stop", "barenas-auto.service") {
			return errors.New("请检查自动关机服务")
		}
		os.Remove(reasonDir + "/since")
		return nil
	}
	if r.Action == "hold" && s.Auto {
		if err := os.Remove(reasonDir + "/since"); err != nil && !os.IsNotExist(err) {
			return errors.New("无法重置空闲计时")
		}
		if r.Enable {
			if os.MkdirAll(reasonDir, 0755) != nil {
				return changed
			}
			return native.WriteFile(reasonDir+"/hold", nil, 0644, nil)
		}
		return os.Remove(reasonDir + "/hold")
	}
	if r.Action != "auto" || !r.Schedule.valid() {
		return errors.New("请检查时段、空闲分钟数、检测间隔及局域网 IP")
	}
	if _, e := os.Stat("/sys/class/rtc/rtc0/wakealarm"); e != nil {
		return errors.New("RTC 不可用")
	}
	if r.Schedule.Hosts != "" {
		if _, e := os.Stat("/usr/bin/ping"); e != nil {
			return errors.New("请先安装 iputils-ping")
		}
	}
	if old[serviceFile] != nil && string(old[serviceFile]) != unit || old[timerFile] != nil && string(old[timerFile]) != s.Schedule.timer() {
		return errors.New("请核对本机自动关机文件")
	}
	next := map[string][]byte{params: []byte(r.Schedule.config()), serviceFile: []byte(unit), timerFile: []byte(r.Schedule.timer())}
	for file, b := range next {
		if native.WriteFile(file, b, 0644, nil) != nil {
			err = changed
			break
		}
	}
	os.Remove(reasonDir + "/since")
	if err == nil && ctl("daemon-reload") && ctl("enable", "barenas-auto.timer") && ctl("restart", "barenas-auto.timer") {
		return nil
	}
	ctx, cancel := native.Rollback()
	defer cancel()
	for file, b := range old {
		if b == nil {
			os.Remove(file)
		} else {
			native.WriteFile(file, b, 0644, nil)
		}
	}
	ctl("daemon-reload")
	if s.Auto {
		ctl("restart", "barenas-auto.timer")
	} else {
		ctl("disable", "--now", "barenas-auto.timer")
	}
	return errors.New("自动关机设置失败，请检查 systemd")
}
