package power

import (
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

//go:embed auto.sh
var policy string

var script = []byte(wake + "\n" + policy)

func knownScript(data []byte) bool {
	if string(data) == string(script) {
		return true
	}
	switch fmt.Sprintf("%x", sha256.Sum256(data)) {
	case "74ab54fe5a49de2447d652ba92b2ae26be209adf719a95d8cd3efb136ad0b10e", // dev.5
		"7b20a6cdbe0d73f2ea2b572f985e558c2232aeef8405391b475ff5503ff85d04", // dev.6
		"f16d69c1677f717b71d27d1df104529432fe9793d63f74e2e1d83d3f309cde59", // dev.7–8
		"5595b2537dfd3174edecf1f9d868f65894d673b83cc022d4f9c9f96ce096a04e", // dev.9–10
		"5a3d844741ab9f54f93c1324a5470f374bc0e3879931d42a852e0ccd89328c35": // dev.11–15
		return true
	}
	return false
}

const serviceFile = "/etc/systemd/system/barenas-auto.service"
const timerFile = "/etc/systemd/system/barenas-auto.timer"
const program = "/etc/barenas-auto.sh"
const reasonDir = "/run/barenas-auto"

type Schedule struct {
	From, Until, WakeTime, Days, Hosts string
	Idle, Interval                     int
	KeepSeeding                        bool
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
func (p Schedule) unit() string {
	keep := ""
	if p.KeepSeeding {
		keep = "Environment=KEEP_SEEDING=1\n"
	}
	return fmt.Sprintf(`[Unit]
Description=NAS idle shutdown check
After=network.target

[Service]
Type=oneshot
RuntimeDirectory=barenas-auto
RuntimeDirectoryPreserve=yes
Environment=FROM=%s UNTIL=%s IDLE=%d INTERVAL=%d WAKE=%s DAYS=%s "HOSTS=%s"
%sExecStart=/bin/sh /etc/barenas-auto.sh
TimeoutStartSec=55
NoNewPrivileges=yes
`, strings.ReplaceAll(p.From, ":", ""), strings.ReplaceAll(p.Until, ":", ""), p.Idle, p.Interval, p.WakeTime, p.Days, p.Hosts, keep)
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
	_, row, ok := strings.Cut(unit, "Environment=")
	if !ok {
		return p, changed
	}
	args, rest, _ := strings.Cut(row, " \"HOSTS=")
	var from, until string
	n, e := fmt.Sscanf(args, "FROM=%s UNTIL=%s IDLE=%d INTERVAL=%d WAKE=%s DAYS=%s", &from, &until, &p.Idle, &p.Interval, &p.WakeTime, &p.Days)
	if e != nil || n != 6 || len(from) != 4 || len(until) != 4 {
		return p, changed
	}
	p.From = from[:2] + ":" + from[2:]
	p.Until = until[:2] + ":" + until[2:]
	p.Hosts, _, _ = strings.Cut(rest, "\"")
	p.KeepSeeding = strings.Contains(unit, "\nEnvironment=KEEP_SEEDING=1\n")
	if !p.valid() || p.unit() != unit {
		return p, changed
	}
	return p, nil
}
func (s *State) automatic(ctx context.Context, r Request) error {
	ctl := func(args ...string) bool { return exec.CommandContext(ctx, "/usr/bin/systemctl", args...).Run() == nil }
	s.Auto = ctl("is-active", "--quiet", "barenas-auto.timer")
	reason, _ := os.ReadFile(reasonDir + "/reason")
	s.Reason = strings.TrimSpace(string(reason))
	if _, e := os.Stat(reasonDir + "/hold"); e == nil {
		s.Hold = true
	}
	var err error
	old := map[string][]byte{}
	for _, file := range []string{serviceFile, timerFile, program} {
		b, e := os.ReadFile(file)
		if e != nil && !os.IsNotExist(e) {
			return e
		}
		old[file] = b
	}
	if old[serviceFile] != nil {
		s.Schedule, err = parseSchedule(string(old[serviceFile]))
		if err != nil || s.Schedule.timer() != string(old[timerFile]) || !knownScript(old[program]) {
			return errors.New("请核对本机自动关机文件")
		}
	} else if old[timerFile] != nil || old[program] != nil {
		return changed
	}
	s.AutoRevision = fmt.Sprintf("%x-%t-%t", sha256.Sum256(old[serviceFile]), s.Auto, s.Hold)
	if r.Action == "list" {
		if s.Auto && old[serviceFile] != nil {
			s.UpdatePolicy = string(old[program]) != string(script)
			cmd := exec.CommandContext(ctx, "/bin/sh", "-c", wake+"\nalarm=$(next_wake) && date -d \"@$alarm\" '+%F %R %Z'")
			cmd.Env = []string{"PATH=/usr/bin:/bin", "DAYS=" + s.Schedule.Days, "WAKE=" + s.Schedule.WakeTime}
			if out, err := cmd.Output(); err == nil {
				s.NextWake = strings.TrimSpace(string(out))
			}
		}
		return nil
	}
	if r.Revision != s.AutoRevision {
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
			return write(reasonDir+"/hold", nil)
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
	next := map[string][]byte{program: script, serviceFile: []byte(r.Schedule.unit()), timerFile: []byte(r.Schedule.timer())}
	for file, b := range next {
		if write(file, b) != nil {
			err = changed
			break
		}
	}
	os.Remove(reasonDir + "/since")
	if err == nil && ctl("daemon-reload") && ctl("enable", "barenas-auto.timer") && ctl("restart", "barenas-auto.timer") {
		return nil
	}
	for file, b := range old {
		if b == nil {
			os.Remove(file)
		} else {
			write(file, b)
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
