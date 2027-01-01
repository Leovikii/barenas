package maintenance

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os/exec"
	"strings"
	"testing"
	"time"
)

func TestTimezoneAudit(t *testing.T) {
	var out bytes.Buffer
	previous := log.Writer()
	log.SetOutput(&out)
	defer log.SetOutput(previous)
	Audit("timezone", "apply", time.Now(), "")
	Audit("timezone", "apply", time.Now(), "系统不支持该时区")
	if strings.Count(out.String(), "module=timezone action=apply") != 2 || !strings.Contains(out.String(), "success=true") || !strings.Contains(out.String(), "success=false") {
		t.Fatal(out.String())
	}
}

func TestLogBurst(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/usr/bin/cat")
	row := func(msg string) string {
		return fmt.Sprintf("{\"__CURSOR\":\"s=1\",\"__REALTIME_TIMESTAMP\":\"123456\",\"MESSAGE\":%s}\n", msg)
	}
	cmd.Stdin = strings.NewReader(strings.Repeat(row("\"old\""), 2000) + row("\"password=sample\"") + row("null") + row("\"last\""))
	var w bytes.Buffer
	Stream(ctx, &w, cmd, false)
	var b Batch
	if json.Unmarshal(w.Bytes(), &b) != nil || len(b.Lines) != 100 || !strings.HasSuffix(b.Lines[99], "last") || !strings.HasSuffix(b.Lines[98], "[记录过长]") || b.Lines[97] != "[敏感内容已隐藏]" || strings.Contains(w.String(), "sample") {
		t.Fatal("log limit or redaction")
	}
}

func TestLogDisconnect(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/usr/bin/sleep", "10")
	var w bytes.Buffer
	time.AfterFunc(100*time.Millisecond, cancel)
	Stream(ctx, &w, cmd, true)
	if ctx.Err() != context.Canceled || w.Len() != 0 {
		t.Fatal("disconnect")
	}
}

type brokenWriter struct{}

func (brokenWriter) Write([]byte) (int, error) { return 0, io.ErrClosedPipe }
func TestLogWriteFailure(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/bin/sh", "-c", "echo '{\"__CURSOR\":\"s=1\",\"__REALTIME_TIMESTAMP\":\"123\",\"MESSAGE\":\"first\"}'; exec sleep 10")
	Stream(ctx, brokenWriter{}, cmd, true)
	if ctx.Err() != nil || cmd.ProcessState == nil {
		t.Fatal("reader survived failed write")
	}
}

func TestHistory(t *testing.T) {
	var data bytes.Buffer
	for i := 100; i > 0; i-- {
		fmt.Fprintf(&data, "{\"__CURSOR\":\"s=%d\",\"__REALTIME_TIMESTAMP\":\"123456\",\"MESSAGE\":\"entry-%d\"}\n", i, i)
	}
	b := page(&data)
	if b.Cursor != "s=1" || len(b.Lines) != 100 || !strings.HasSuffix(b.Lines[0], "entry-1") || !strings.HasSuffix(b.Lines[99], "entry-100") {
		t.Fatal(b)
	}
	if args(Request{Source: "barenas", Cursor: "-u foo"}) != nil || !strings.Contains(strings.Join(args(Request{Source: "ups", Cursor: b.Cursor}), " "), "--after-cursor=s=1") {
		t.Fatal("cursor")
	}
	if strings.Contains(Redact("drive 0x5000000000000001"), "5000") {
		t.Fatal("identifier")
	}
}

func TestNoise(t *testing.T) {
	var data bytes.Buffer
	for i := 0; i < 100; i++ {
		for _, unit := range []string{"barenas-helper@1.service", "barenas-auto.service", "barenas-ups.service", "barenas.service"} {
			fmt.Fprintf(&data, `{"__CURSOR":"s=%d","__REALTIME_TIMESTAMP":"123456","UNIT":%q,"_PID":"1","PRIORITY":"6","MESSAGE":"%s"}`+"\n", i, unit, unit)
		}
	}
	prefix := `{"__CURSOR":"s=123","__REALTIME_TIMESTAMP":"123456","UNIT":"barenas-auto.service","_PID":"1","PRIORITY":"4","MESSAGE":"warning"}
{"__CURSOR":"s=124","__REALTIME_TIMESTAMP":"123456","_SYSTEMD_UNIT":"barenas-helper@1.service","_PID":"12","PRIORITY":"6","MESSAGE":"audit"}
`
	b := page(io.MultiReader(strings.NewReader(prefix), &data))
	if len(b.Lines) != 100 || b.Cursor != "s=97" || !strings.Contains(b.Lines[99], "warning") || !strings.Contains(b.Lines[98], "audit") || !strings.Contains(b.Lines[0], "barenas.service") {
		t.Fatal(b.Cursor, b.Error)
	}
	for src, unit := range map[string]string{"idle": "hd-idle.service", "auto": "barenas-auto.service"} {
		a := args(Request{Source: src})
		if a[len(a)-1] != unit || strings.Count(strings.Join(a, " "), "-u ") != 1 {
			t.Fatal(a)
		}
	}
}
