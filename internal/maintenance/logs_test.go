package maintenance

import (
	"bytes"
	"context"
	"encoding/json"
	"os/exec"
	"strings"
	"testing"
	"time"
)

func TestLogBurst(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/usr/bin/cat")
	cmd.Stdin = strings.NewReader(strings.Repeat("old\n", 2000) + "password=sample\n" + strings.Repeat("x", 5000) + "\nlast\n")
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
