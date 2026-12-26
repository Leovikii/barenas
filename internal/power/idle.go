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

type Disk struct {
	Model, Name, ID, State string
	Minutes                int
}
type Request struct {
	Schedule             Schedule
	Enable               bool
	Action, Revision, ID string
	Minutes              int
}
type State struct {
	NextWake              string
	UpdatePolicy          bool
	Auto, Hold            bool
	Schedule              Schedule
	AutoRevision, Reason  string
	Ethtool               bool
	Links                 []Link
	Error, Revision, Wake string
	Installed, Active     bool
	Disks                 []Disk
}

func options(text string) (map[string]int, error) {
	out := map[string]int{}
	seen := false
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") || line == "START_HD_IDLE=false" || line == "START_HD_IDLE=true" {
			continue
		}
		if seen || !strings.HasPrefix(line, prefix) || !strings.HasSuffix(line, "\"") {
			return nil, external
		}
		seen = true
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
func service(ctx context.Context, args ...string) bool {
	return exec.CommandContext(ctx, "/usr/bin/systemctl", append(args, "hd-idle.service")...).Run() == nil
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
		lock, e := storage.Lock()
		if e != nil {
			return e
		}
		defer lock.Close()
	}
	if r.Action == "list" || r.Action == "auto" || r.Action == "disable-auto" || r.Action == "hold" {
		if e := s.automatic(ctx, r); e != nil || r.Action != "list" {
			return e
		}
	}
	if r.Action == "list" || r.Action == "wol" || r.Action == "ethtool" {
		if e := s.network(ctx, r); e != nil || r.Action != "list" {
			return e
		}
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
	if r.Action == "install" && !s.Installed {
		// Debian starts hd-idle on installation. Prevent its global default from reaching every disk.
		if _, err := os.Lstat("/run/systemd/system/hd-idle.service"); !os.IsNotExist(err) || !service(ctx, "mask", "--runtime") {
			return errors.New("无法临时屏蔽 hd-idle")
		}
		ok := native.Install(ctx, "hd-idle")
		if !service(ctx, "unmask", "--runtime") || !ok || !service(ctx, "disable", "--now") {
			return errors.New("hd-idle 安装失败")
		}
		return nil
	}
	var data []byte
	if s.Installed {
		data, e = os.ReadFile(defaults)
		if e != nil {
			return e
		}
		s.Active = service(ctx, "is-active", "--quiet")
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
	found := false
	var args strings.Builder
	for _, d := range disks {
		if d.Type != "disk" || !idOK.MatchString(d.WWN) || strings.HasPrefix(d.Name, "nvme") || d.Transport == "sas" {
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
		delete(timers, d.WWN)
		if r.ID == d.WWN {
			found = true
			m = r.Minutes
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
	if r.Action != "idle" || !s.Installed || !found || r.Minutes < 0 || r.Minutes > 1440 || s.Revision != r.Revision || len(timers) != 0 {
		return changed
	}
	before, e := os.ReadFile(defaults)
	if e != nil || string(before) != string(data) {
		return changed
	}
	enabled := service(ctx, "is-enabled", "--quiet")
	active := args.Len() > 0
	next := fmt.Sprintf("START_HD_IDLE=%t\n%s%s\"\n", active, prefix, args.String())
	if e = write(defaults+".barenas.bak", data); e != nil {
		return e
	}
	if e = write(defaults, []byte(next)); e != nil {
		return e
	}
	if active && service(ctx, "enable") && service(ctx, "restart") && service(ctx, "is-active", "--quiet") || !active && service(ctx, "disable", "--now") {
		return nil
	}
	if write(defaults, data) != nil {
		return errors.New("恢复休眠配置失败，请检查 " + defaults)
	}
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
func write(path string, data []byte) error {
	f, e := os.CreateTemp(filepath.Dir(path), ".idle-")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	_, e = f.Write(data)
	if f.Close() != nil || e != nil {
		return errors.New("写入休眠配置失败")
	}
	return os.Rename(f.Name(), path)
}
