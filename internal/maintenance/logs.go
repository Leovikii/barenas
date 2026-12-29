package maintenance

import (
	"bufio"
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
	Lines  []string
	Cursor string
	Error  string
}

var cursor = regexp.MustCompile("^[a-zA-Z0-9;=_-]{1,512}$")

func page(data []byte) Batch {
	b := Batch{Lines: []string{}}
	for _, line := range strings.Split(strings.TrimSpace(string(data)), "\n") {
		if line == "" {
			continue
		}
		var record struct {
			Cursor     string `json:"__CURSOR"`
			Timestamp  string `json:"__REALTIME_TIMESTAMP"`
			Identifier string `json:"SYSLOG_IDENTIFIER"`
			Unit       string `json:"_SYSTEMD_UNIT"`
			PID        string `json:"_PID"`
			Message    any    `json:"MESSAGE"`
		}
		if json.Unmarshal([]byte(line), &record) != nil || !cursor.MatchString(record.Cursor) {
			return Batch{Error: "日志格式错误"}
		}
		stamp, err := strconv.ParseInt(record.Timestamp, 10, 64)
		if err != nil {
			return Batch{Error: "日志格式错误"}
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
		b.Lines = append(b.Lines, Redact(time.UnixMicro(stamp).Format(time.RFC3339)+" "+name+": "+text))
		if len(b.Lines) == 100 {
			b.Cursor = record.Cursor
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
		"idle":        {"hd-idle", "barenas-auto"},
		"maintenance": {"xfs_scrub_all", "xfs_scrub@*", "fstrim"},
	}[r.Source]
	if !ok {
		return nil
	}
	a := []string{"--no-pager", "--quiet", "--no-hostname", "--lines=100"}
	if r.Follow {
		if r.Cursor != "" {
			return nil
		}
		a = append(a, "--follow", "--output=short-iso")
	} else {
		a = append(a, "--reverse", "--output=json", "--output-fields=MESSAGE,SYSLOG_IDENTIFIER,_PID,_SYSTEMD_UNIT")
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
	cmd := exec.CommandContext(ctx, "/usr/bin/journalctl", a...)
	if r.Follow {
		Stream(ctx, w, cmd, true)
		return
	}
	data, err := cmd.Output()
	if err != nil {
		enc.Encode(Batch{Error: "无法读取日志"})
		return
	}
	enc.Encode(page(data))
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
		reader := bufio.NewReader(out)
		var e error
		for {
			part, more, err := reader.ReadLine()
			if err != nil {
				if err != io.EOF {
					e = err
				}
				break
			}
			line := string(part)
			if more {
				line = "[记录过长]"
				for more {
					_, more, err = reader.ReadLine()
					if err != nil {
						e = err
						break
					}
				}
			}
			select {
			case lines <- Redact(line):
			case <-ctx.Done():
				cmd.Wait()
				return
			}
			if e != nil {
				break
			}
		}
		if e != nil {
			cancel()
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
