package maintenance

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

var secret = regexp.MustCompile(`(?i)(password|passwd|password_hash|passphrase|authorization|cookie|token|secret|api[._ -]?key|bearer\s|private key|//[^/\s]+:[^/\s]+@|密码|设置码|令牌)`)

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
}
type Batch struct {
	Lines []string
	Error string
}

func args(r Request) []string {
	units, ok := map[string][]string{
		"system":      {"systemd-logind", "systemd-timesyncd", "systemd-udevd", "systemd-journald"},
		"barenas":     {"barenas", "barenas-helper@*"},
		"samba":       {"smbd", "wsdd2"},
		"docker":      {"docker", "containerd"},
		"ups":         {"nut-monitor", "nut-server", "nut-driver@*", "barenas-ups"},
		"idle":        {"hd-idle", "barenas-auto"},
		"maintenance": {"xfs_scrub_all", "xfs_scrub@*", "fstrim"},
	}[r.Source]
	if !ok {
		return nil
	}
	a := []string{"--no-pager", "--quiet", "--no-hostname", "--output=short-iso", "--lines=100"}
	if r.Follow {
		a = append(a, "--follow")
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
	Stream(ctx, w, exec.CommandContext(ctx, "/usr/bin/journalctl", a...), r.Follow)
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
