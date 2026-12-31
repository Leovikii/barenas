package maintenance

import (
	"context"
	"encoding/json"
	"io"
	"log"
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
	newest string
	Lines  []string
	Cursor string
	Error  string
}

var cursor = regexp.MustCompile("^[a-zA-Z0-9;=_-]{1,512}$")

func entry(d *json.Decoder) (string, string, error) {
	var record struct {
		ManagerUnit string `json:"UNIT"`
		Priority    string `json:"PRIORITY"`

		Cursor     string `json:"__CURSOR"`
		Timestamp  string `json:"__REALTIME_TIMESTAMP"`
		Identifier string `json:"SYSLOG_IDENTIFIER"`
		Unit       string `json:"_SYSTEMD_UNIT"`
		PID        string `json:"_PID"`
		Message    any    `json:"MESSAGE"`
	}
	if err := d.Decode(&record); err != nil {
		return "", "", err
	}
	if !cursor.MatchString(record.Cursor) {
		return "", "", io.ErrUnexpectedEOF
	}
	u := record.ManagerUnit
	if record.PID == "1" && (record.Priority == "5" || record.Priority == "6" || record.Priority == "7") && (u == "barenas-auto.service" || u == "barenas-ups.service" || strings.HasPrefix(u, "barenas-helper@")) {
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
	name := record.Identifier
	if name == "" {
		name = record.Unit
	}
	if record.PID != "" {
		name += "[" + record.PID + "]"
	}
	return Redact(time.UnixMicro(stamp).Format(time.RFC3339) + " " + name + ": " + text), record.Cursor, nil
}
func page(data io.Reader) Batch {
	b := Batch{Lines: []string{}}
	d := json.NewDecoder(data)
	for {
		line, id, err := entry(d)
		if err == io.EOF {
			break
		}
		if err != nil {
			return Batch{Error: "日志格式错误"}
		}
		if b.newest == "" {
			b.newest = id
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

func Audit(module, action string, start time.Time, reason string) {
	switch action {
	case "list", "presets":
		return
	case "password":
		action = "change-credentials"
	case "apply", "setup", "disable", "enable", "install", "service", "add-user", "remove-user", "create", "edit", "delete", "idle", "auto", "disable-auto", "hold", "wol", "ethtool", "deploy", "redeploy", "mount", "unmount", "format", "update", "permissions", "beeper.enable", "beeper.disable", "test.battery.start.quick", "suspend", "reboot", "poweroff":
	default:
		action = "invalid"
	}
	log.Printf("module=%s action=%s duration=%s success=%t reason=%q", module, action, time.Since(start), reason == "", Redact(reason))
}

func args(r Request) []string {
	units, ok := map[string][]string{
		"system":      {"systemd-logind", "systemd-timesyncd", "systemd-udevd", "systemd-journald"},
		"barenas":     {"barenas", "barenas-helper@*", "barenas-apt"},
		"samba":       {"smbd", "wsdd2"},
		"docker":      {"docker", "containerd"},
		"ups":         {"nut-monitor", "nut-server", "nut-driver-enumerator", "nut-driver@*", "barenas-ups"},
		"idle":        {"hd-idle"},
		"auto":        {"barenas-auto"},
		"maintenance": {"xfs_scrub_all", "xfs_scrub@*", "fstrim"},
	}[r.Source]
	if !ok {
		return nil
	}
	a := []string{"--no-pager", "--quiet", "--no-hostname", "--output=json", "--output-fields=MESSAGE,SYSLOG_IDENTIFIER,_PID,_SYSTEMD_UNIT,UNIT,PRIORITY"}
	if r.Follow {
		if r.Cursor != "" {
			return nil
		}
		a = append(a, "--follow", "--no-tail")
	} else {
		a = append(a, "--reverse")
		if r.Cursor != "" {
			if !cursor.MatchString(r.Cursor) {
				return nil
			}
			a = append(a, "--after-cursor="+r.Cursor)
		}
	}
	for _, u := range units {
		a = append(a, "-u", u+".service")
	}
	return a
}
func Logs(ctx context.Context, r Request, w io.Writer) {
	enc := json.NewEncoder(w)
	a := args(r)
	if a == nil {
		enc.Encode(Batch{Error: "日志来源无效"})
		return
	}
	if r.Follow {
		// Start after the newest scanned record, including filtered service messages.
		b := history(ctx, args(Request{Source: r.Source}))
		if enc.Encode(b) != nil || b.Error != "" {
			return
		}
		if b.newest != "" {
			a = append(a, "--after-cursor="+b.newest)
		}
		Stream(ctx, w, exec.CommandContext(ctx, "/usr/bin/journalctl", a...), true)
		return
	}
	enc.Encode(history(ctx, a))
}
func history(ctx context.Context, a []string) Batch {
	cmd := exec.CommandContext(ctx, "/usr/bin/journalctl", a...)
	out, err := cmd.StdoutPipe()
	if err != nil || cmd.Start() != nil {
		return Batch{Error: "无法读取日志"}
	}
	b := page(out)
	if b.Cursor != "" || b.Error != "" {
		cmd.Process.Kill()
	}
	if cmd.Wait() != nil && b.Cursor == "" && b.Error == "" {
		b.Error = "无法读取日志"
	}
	return b
}
func Stream(ctx context.Context, w io.Writer, cmd *exec.Cmd, follow bool) {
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
		var e error
		for {
			line, _, err := entry(reader)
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
