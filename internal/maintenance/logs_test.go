package maintenance

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os/exec"
	"strings"
	"testing"
	"time"
)

func TestLogBurst(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/usr/bin/cat")
	cmd.Stdin = strings.NewReader(strings.Repeat("old\n", 2000) + "password=sample\n" + strings.Repeat("x", 100000) + "\nlast\n")
	var w bytes.Buffer
	Stream(ctx, &w, cmd, false)
	var b Batch
	if json.Unmarshal(w.Bytes(), &b) != nil || len(b.Lines) != 100 || b.Lines[99] != "last" || b.Lines[98] != "[记录过长]" || b.Lines[97] != "[敏感内容已隐藏]" || strings.Contains(w.String(), "sample") {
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
	cmd := exec.CommandContext(ctx, "/bin/sh", "-c", "echo first; exec sleep 10")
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
	b := page(data.Bytes())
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
