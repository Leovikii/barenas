package power

import (
	"barenas/internal/native"
	"barenas/internal/storage"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

const defaults = "/etc/default/hd-idle"
const prefix = `HD_IDLE_OPTS="-i 0`

var idOK = regexp.MustCompile(`^0x[0-9a-fA-F]{16,32}$`)
var changed = errors.New("设备或休眠配置已变化，请刷新")
var external = errors.New("保留外部 hd-idle 参数，请在本机核对")
var idleAssignment = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z_0-9]*=("[^"\\]*"|'[^']*'|[a-zA-Z0-9_.:/+-]*)$`)

type Disk struct {
	Model, Name, ID, State string
	Minutes                int
}
type Change struct {
	Action, ID string
	Enable     bool
	Schedule   Schedule
}
type Request struct {
	Changes          []Change
	Action, Revision string
	Timers           map[string]int
}
type State struct {
	NextWake                             string
	Auto, Hold                           bool
	Schedule                             Schedule
	autoRevision, PolicyRevision, Reason string
	wolFiles                             native.PolicyFiles
	Applied                              int
	Ethtool                              bool
	Links                                []Link
	Error, Revision, Wake                string
	Installed, Active                    bool
	Disks                                []Disk
}

func options(text string) (map[string]int, error) {
	var out map[string]int
	start := false
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, _, _ := strings.Cut(line, "=")
		if key == "START_HD_IDLE" {
			if start || (line != "START_HD_IDLE=false" && line != "START_HD_IDLE=true") {
				return nil, external
			}
			start = true
			continue
		}
		if key != "HD_IDLE_OPTS" && idleAssignment.MatchString(line) {
			continue
		}
		if out != nil || !strings.HasPrefix(line, prefix) || !strings.HasSuffix(line, "\"") {
			return nil, external
		}
		out = map[string]int{}
		args := strings.Fields(strings.TrimSuffix(strings.TrimPrefix(line, prefix), "\""))
		for len(args) > 0 {
			if len(args) < 4 || args[0] != "-a" || args[2] != "-i" {
				return nil, external
			}
			id, ok := strings.CutPrefix(args[1], "/dev/disk/by-id/wwn-")
			seconds, e := strconv.Atoi(args[3])
			if !ok || !idOK.MatchString(id) || e != nil || seconds < 60 || seconds > 86400 || seconds%60 != 0 || out[id] != 0 {
				return nil, external
			}
			out[id] = seconds / 60
			args = args[4:]
		}
	}
	return out, nil
}

// Only replace the two managed assignments in an already validated file.
func idleConfig(text, args string) string {
	var kept strings.Builder
	for raw := range strings.SplitAfterSeq(text, "\n") {
		key, _, _ := strings.Cut(strings.TrimSpace(raw), "=")
		if key != "START_HD_IDLE" && key != "HD_IDLE_OPTS" {
			kept.WriteString(raw)
		}
	}
	if kept.Len() > 0 && !strings.HasSuffix(kept.String(), "\n") {
		kept.WriteByte('\n')
	}
	fmt.Fprintf(&kept, "START_HD_IDLE=%t\n%s%s\"\n", args != "", prefix, args)
	return kept.String()
}
func service(ctx context.Context, args ...string) bool {
	return native.Systemctl(ctx, append(args, "hd-idle.service")...)
}
func Handle(ctx context.Context, r Request) State {
	var s State
	if e := s.handle(ctx, r); e != nil {
		s.Error = e.Error()
	}
	return s
}
func (s *State) handle(ctx context.Context, r Request) error {
	if r.Action != "list" {
		lock, e := storage.Shared("power", nil)
		if e != nil {
			return e
		}
		defer lock.Close()
	}
	if r.Action == "list" || r.Action == "policy" {
		if e := s.policy(ctx, r); e != nil || r.Action == "policy" {
			return e
		}
	} else if r.Action != "idle" {
		return changed
	}
	s.Disks = []Disk{}
	if data, e := os.ReadFile("/sys/class/rtc/rtc0/wakealarm"); e == nil {
		s.Wake = strings.TrimSpace(string(data))
		if s.Wake == "" {
			s.Wake = "0"
		}
	}
	_, e := os.Stat("/usr/sbin/hd-idle")
	s.Installed = e == nil
	var data []byte
	if s.Installed {
		files, err := native.ReadPolicy(defaults)
		if err != nil || files[defaults] == nil {
			return external
		}
		data = files[defaults]
		s.Active = !native.IdleDisabled(string(data)) && service(ctx, "is-active", "--quiet")
	}
	s.Revision = fmt.Sprintf("%x", sha256.Sum256(data))
	timers, e := options(string(data))
	if e != nil {
		return e
	}
	disks, e := storage.Devices(ctx)
	if e != nil {
		return e
	}
	found := 0
	var args strings.Builder
	for _, d := range disks {
		if d.Type != "disk" || !idOK.MatchString(d.WWN) || strings.HasPrefix(d.Name, "nvme") || d.Transport == "sas" || d.SystemDisk(disks) {
			continue
		}
		rota, e := os.ReadFile("/sys/block/" + d.Name + "/queue/rotational")
		if e != nil || strings.TrimSpace(string(rota)) != "1" {
			continue
		}
		path := "/dev/disk/by-id/wwn-" + d.WWN
		real, e := filepath.EvalSymlinks(path)
		if e != nil || real != "/dev/"+d.Name {
			continue
		}
		m := timers[d.WWN]
		// Debian 13 hd-idle(8) defaults to ten minutes without HD_IDLE_OPTS.
		if timers == nil && s.Active {
			m = 10
		}

		if minutes, ok := r.Timers[d.WWN]; ok {
			if minutes < 0 || minutes > 1440 {
				return changed
			}
			found++
			m = minutes
		}
		state := "未知"
		if r.Action == "list" && d.Transport == "sata" {
			// Only query power mode. Do not request SMART attributes or self-test logs.
			cmd := exec.CommandContext(ctx, "/usr/sbin/smartctl", "-d", "sat", "-n", "standby,90,91", path)
			if cmd.Run() == nil {
				state = "运行中"
			} else if cmd.ProcessState != nil && cmd.ProcessState.ExitCode() == 90 {
				state = "休眠"
			}
		}
		s.Disks = append(s.Disks, Disk{d.Model, d.Name, d.WWN, state, m})
		if m != 0 {
			fmt.Fprintf(&args, " -a %s -i %d", path, m*60)
		}
	}
	if r.Action == "list" {
		return nil
	}
	if r.Action != "idle" || !s.Installed || found == 0 || found != len(r.Timers) || s.Revision != r.Revision {
		return changed
	}
	before := native.PolicyFiles{defaults: data}
	enabled := service(ctx, "is-enabled", "--quiet")
	active := args.Len() > 0
	next := []byte(idleConfig(string(data), args.String()))
	if e = native.WriteFile(defaults+".barenas.bak", data, 0600, nil); e != nil {
		return e
	}
	// Debian retries its enabled unit with START_HD_IDLE=false. A disabled unit may already be unloaded.
	if active && enabled && native.IdleDisabled(string(data)) {
		if !service(ctx, "stop") || !service(ctx, "reset-failed") {
			return errors.New("无法启用休眠，请检查 hd-idle 服务")
		}
	}
	if before.Replace(defaults, next) != nil {
		return changed
	}
	if active && service(ctx, "enable") && service(ctx, "restart") && service(ctx, "is-active", "--quiet") || !active && service(ctx, "disable", "--now") {
		return nil
	}
	if (native.PolicyFiles{defaults: next}).Restore(before) != nil {
		return errors.New("恢复休眠配置失败，请检查 " + defaults)
	}
	ctx, cancel := native.Rollback()
	defer cancel()
	if enabled {
		service(ctx, "enable")
	} else {
		service(ctx, "disable")
	}
	if s.Active {
		service(ctx, "restart")
	} else {
		service(ctx, "stop")
	}
	return errors.New("休眠策略未生效，已恢复配置")
}
