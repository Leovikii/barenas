package maintenance

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"os"
	"os/exec"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

var secret = regexp.MustCompile(`(?i)(wwn|0x[0-9a-f]{16}|eui\.[0-9a-f]{16}|password|passwd|password_hash|passphrase|authorization|cookie|token|secret|api[._ -]?key|bearer\s|private key|//[^/\s]+:[^/\s]+@|密码|设置码|令牌)`)

func Redact(line string) string {
	if secret.MatchString(line) {
		return "[敏感内容已隐藏]"
	}
	return strings.Map(func(r rune) rune {
		if r < 32 || r == 127 {
			return ' '
		}
		return r
	}, line)
}

type Request struct {
	Source string
	Follow bool
	Cursor string
}
type Batch struct {
	Lines  []string
	Cursor string
	Error  string
}

var cursor = regexp.MustCompile("^[a-zA-Z0-9;=_-]{1,512}$")

func entry(d *json.Decoder, us units) (string, string, error) {
	return entryAt(d, us, nil)
}
func entryAt(d *json.Decoder, us units, current func() *time.Location) (string, string, error) {
	var record struct {
		ManagerUnit any    `json:"UNIT"`
		Priority    any    `json:"PRIORITY"`
		UID         string `json:"_UID"`
		Object      any    `json:"OBJECT_SYSTEMD_UNIT"`
		Crash       any    `json:"COREDUMP_UNIT"`
		ID          any    `json:"MESSAGE_ID"`
		Cursor      string `json:"__CURSOR"`
		Timestamp   string `json:"__REALTIME_TIMESTAMP"`
		Identifier  any    `json:"SYSLOG_IDENTIFIER"`
		Unit        string `json:"_SYSTEMD_UNIT"`
		PID         string `json:"_PID"`
		Message     any    `json:"MESSAGE"`
	}
	if err := d.Decode(&record); err != nil {
		return "", "", err
	}
	if !cursor.MatchString(record.Cursor) {
		return "", "", io.ErrUnexpectedEOF
	}
	u, _ := record.ManagerUnit.(string)
	if us != nil && !us.matches(record.Unit) && !(record.PID == "1" && us.matches(u)) && !(record.UID == "0" && (us.matches(record.Object) || record.ID == crashID && us.matches(record.Crash))) {
		return "", record.Cursor, nil
	}
	if record.PID == "1" && noisy(u) && (record.Priority == "5" || record.Priority == "6" || record.Priority == "7") {
		return "", record.Cursor, nil
	}
	stamp, err := strconv.ParseInt(record.Timestamp, 10, 64)
	if err != nil {
		return "", "", err
	}
	text, ok := record.Message.(string)
	if !ok {
		text = "[记录过长]"
	}
	name, _ := record.Identifier.(string)
	if name == "" {
		name = record.Unit
	}
	if record.PID != "" {
		name += "[" + record.PID + "]"
	}
	zone := time.Local
	if current != nil {
		zone = current()
	}
	return Redact(time.UnixMicro(stamp).In(zone).Format(time.RFC3339) + " " + name + ": " + text), record.Cursor, nil
}
func page(data io.Reader, us units) Batch {
	b := Batch{Lines: []string{}}
	d := json.NewDecoder(data)
	for {
		line, id, err := entry(d, us)
		if err == io.EOF {
			break
		}
		if err != nil {
			return Batch{Error: "日志格式错误"}
		}
		if line == "" {
			continue
		}
		b.Lines = append(b.Lines, line)
		if len(b.Lines) == 100 {
			b.Cursor = id
			break
		}
	}
	slices.Reverse(b.Lines)
	return b
}

func PolicyAudit(start time.Time, reason string, applied int) {
	log.Printf("module=power action=policy duration=%s success=%t applied=%d partial=%t reason=%q", time.Since(start), reason == "", applied, reason != "" && applied > 0, Redact(reason))
}
func Audit(module, action string, start time.Time, reason string) {
	switch action {
	case "list", "presets":
		return
	case "password":
		action = "change-credentials"
	case "apply", "setup", "disable", "enable", "install", "service", "add-user", "remove-user", "create", "edit", "delete", "idle", "policy", "auto", "disable-auto", "hold", "wol", "ethtool", "deploy", "redeploy", "mount", "unmount", "format", "update", "permissions", "beeper.enable", "beeper.disable", "test.battery.start.quick", "suspend", "reboot", "poweroff":
	default:
		action = "invalid"
	}
	log.Printf("module=%s action=%s duration=%s success=%t reason=%q", module, action, time.Since(start), reason == "", Redact(reason))
}

const crashID = "fc2e22bc6ee647b6b90729ab34a250b1"

type units []string

var sources = map[string]units{
	"system":      {"systemd-logind", "systemd-timesyncd", "systemd-udevd", "systemd-journald"},
	"barenas":     {"barenas", "barenas-helper@*", "barenas-apt"},
	"samba":       {"smbd", "wsdd2"},
	"docker":      {"docker", "containerd"},
	"ups":         {"nut-monitor", "nut-server", "nut-driver-enumerator", "nut-driver@*", "barenas-ups"},
	"idle":        {"hd-idle"},
	"auto":        {"barenas-auto"},
	"maintenance": {"xfs_scrub_all", "xfs_scrub@*", "fstrim"},
}

func (us units) matches(value any) bool {
	name, ok := value.(string)
	if !ok || !strings.HasSuffix(name, ".service") {
		return false
	}
	name = strings.TrimSuffix(name, ".service")
	for _, u := range us {
		if prefix, instance := strings.CutSuffix(u, "*"); instance {
			if strings.HasPrefix(name, prefix) && len(name) > len(prefix) {
				return true
			}
		} else if name == u {
			return true
		}
	}
	return false
}

func noisy(u string) bool {
	return u == "barenas-auto.service" || u == "barenas-ups.service" || strings.HasPrefix(u, "barenas-helper@")
}

func args(r Request) []string {
	if sources[r.Source] == nil || r.Cursor != "" && (r.Follow || !cursor.MatchString(r.Cursor)) {
		return nil
	}
	a := []string{"--no-pager", "--quiet", "--no-hostname", "--output=json", "--output-fields=MESSAGE,SYSLOG_IDENTIFIER,_PID,_UID,_SYSTEMD_UNIT,UNIT,PRIORITY,OBJECT_SYSTEMD_UNIT,COREDUMP_UNIT,MESSAGE_ID"}
	if r.Follow {
		a = append(a, "--follow", "--no-tail")
	} else {
		a = append(a, "--reverse")
		if r.Cursor != "" {
			a = append(a, "--after-cursor="+r.Cursor)
		}
	}
	return a
}

func (us units) native() []string {
	var a []string
	for _, u := range us {
		a = append(a, "-u", u+".service")
	}
	return a
}

// Expand only fields with few instances. PID 1's helper UNIT list can have thousands.
func (us units) historyFilter(ctx context.Context) []string {
	// Leave room for the environment and argv pointers under Debian's exec limit.
	budget := 256 << 10
	var a []string
	for _, field := range []string{"_SYSTEMD_UNIT", "OBJECT_SYSTEMD_UNIT", "UNIT"} {
		var names []string
		for _, u := range us {
			if field == "UNIT" && noisy(u+".service") {
				continue
			}
			if !strings.HasSuffix(u, "*") {
				names = append(names, u+".service")
				continue
			}
			cmd := exec.CommandContext(ctx, "/usr/bin/journalctl", "--quiet", "--no-pager", "-F", field)
			out, err := cmd.StdoutPipe()
			if err != nil || cmd.Start() != nil {
				return us.native()
			}
			const limit = 1 << 20
			data, err := io.ReadAll(io.LimitReader(out, limit+1))
			out.Close()
			if cmd.Wait() != nil || err != nil || len(data) > limit {
				return us.native()
			}
			for line := range strings.Lines(string(data)) {
				name := strings.TrimSuffix(line, "\n")
				if us.matches(name) && strings.HasPrefix(name, strings.TrimSuffix(u, "*")) {
					budget -= len(field) + len(name) + 10
					if budget < 0 || len(name) > 255 {
						return us.native()
					}
					names = append(names, name)
				}
			}
		}
		if len(names) == 0 {
			continue
		}
		switch field {
		case "OBJECT_SYSTEMD_UNIT":
			a = append(a, "+", "_UID=0")
		case "UNIT":
			a = append(a, "+", "_PID=1")
		}
		for _, name := range names {
			a = append(a, field+"="+name)
		}
	}
	// journald assigns a priority to every record. Recheck service identity in entry.
	return append(a, "+", "_PID=1", "PRIORITY=0", "PRIORITY=1", "PRIORITY=2", "PRIORITY=3", "PRIORITY=4", "+", "_UID=0", "MESSAGE_ID="+crashID)
}

func Logs(ctx context.Context, r Request, w io.Writer) {
	enc := json.NewEncoder(w)
	a := args(r)
	if a == nil {
		enc.Encode(Batch{Error: "日志来源无效"})
		return
	}
	us := sources[r.Source]
	var anchor struct {
		Cursor string `json:"__CURSOR"`
	}
	dynamic := r.Source == "barenas" || r.Source == "ups"
	if r.Follow || dynamic && r.Cursor == "" {
		// Freeze the upper bound before enumerating instances, even on an empty source.
		data, err := exec.CommandContext(ctx, "/usr/bin/journalctl", "--no-pager", "-q", "-n", "1", "-o", "json", "--output-fields=PRIORITY").Output()
		if err != nil || len(data) > 0 && (json.Unmarshal(data, &anchor) != nil || !cursor.MatchString(anchor.Cursor)) {
			enc.Encode(Batch{Error: "无法读取日志"})
			return
		}
	}
	h := a
	if r.Follow {
		h = args(Request{Source: r.Source})
	}
	if anchor.Cursor != "" {
		h = append(h, "--cursor="+anchor.Cursor)
	}
	b := Batch{Lines: []string{}}
	if !r.Follow || anchor.Cursor != "" {
		filter := us.native()
		if dynamic || r.Source == "auto" {
			filter = us.historyFilter(ctx)
		}
		b = history(ctx, append(h, filter...), us)
	}
	if enc.Encode(b) != nil || b.Error != "" || !r.Follow {
		return
	}
	if anchor.Cursor != "" {
		a = append(a, "--after-cursor="+anchor.Cursor)
	}
	// New instances cannot be enumerated at subscription time.
	if !dynamic && r.Source != "maintenance" {
		a = append(a, us.native()...)
	}
	stream(ctx, w, exec.CommandContext(ctx, "/usr/bin/journalctl", a...), true, us)
}
func history(ctx context.Context, a []string, us units) Batch {
	cmd := exec.CommandContext(ctx, "/usr/bin/journalctl", a...)
	out, err := cmd.StdoutPipe()
	if err != nil || cmd.Start() != nil {
		return Batch{Error: "无法读取日志"}
	}
	b := page(out, us)
	if b.Cursor != "" || b.Error != "" {
		cmd.Process.Kill()
	}
	if cmd.Wait() != nil && b.Cursor == "" && b.Error == "" {
		b.Error = "无法读取日志"
	}
	return b
}
func stream(ctx context.Context, w io.Writer, cmd *exec.Cmd, follow bool, us units) {
	enc := json.NewEncoder(w)
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	out, e := cmd.StdoutPipe()
	if e != nil || cmd.Start() != nil {
		enc.Encode(Batch{Error: "无法读取日志"})
		return
	}
	stop := context.AfterFunc(ctx, func() { cmd.Process.Kill(); out.Close() })
	defer stop()
	lines := make(chan string, 100)
	done := make(chan error, 1)
	finished := make(chan struct{})
	defer func() { cancel(); <-finished }()
	go func() {
		defer close(finished)
		reader := json.NewDecoder(out)
		zone := time.Local
		var lastLink string
		// A follower can outlive timedatectl replacing /etc/localtime.
		current := func() *time.Location {
			if follow {
				if link, err := os.Readlink("/etc/localtime"); err == nil && link != lastLink {
					if data, err := os.ReadFile("/etc/localtime"); err == nil {
						if loc, err := time.LoadLocationFromTZData("Local", data); err == nil {
							zone = loc
							lastLink = link
						}
					}
				}
			}
			return zone
		}
		var e error
		for {
			line, _, err := entryAt(reader, us, current)
			if err == io.EOF {
				break
			}
			if err != nil {
				e = err
				break
			}
			if line == "" {
				continue
			}
			select {
			case lines <- line:
			case <-ctx.Done():
				cmd.Wait()
				return
			}
		}
		if e != nil {
			cmd.Process.Kill()
		}
		if err := cmd.Wait(); err != nil {
			e = err
		}
		done <- e
		close(lines)
	}()
	tick := time.NewTicker(250 * time.Millisecond)
	defer tick.Stop()
	batch := Batch{Lines: []string{}}
	last := time.Time{}
	for {
		select {
		case line, ok := <-lines:
			if !ok {
				if <-done != nil {
					batch.Error = "日志读取中断"
				}
				enc.Encode(batch)
				return
			}
			batch.Lines = append(batch.Lines, line)
			if len(batch.Lines) > 100 {
				batch.Lines = batch.Lines[1:]
			}
		case <-tick.C:
			if !follow || len(batch.Lines) == 0 && time.Since(last) < 5*time.Second {
				continue
			}
			if enc.Encode(batch) != nil {
				return
			}
			last = time.Now()
			batch.Lines = []string{}
		case <-ctx.Done():
			return
		}
	}
}
