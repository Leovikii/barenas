package native

import (
	"context"
	"os/exec"
	"strings"
)

func ServiceState(ctx context.Context, unit string) (running, failed bool) {
	out, _ := exec.CommandContext(ctx, "/usr/bin/systemctl", "is-active", unit).Output()
	switch strings.TrimSpace(string(out)) {
	case "active":
		return true, false
	case "inactive":
		return false, false
	default:
		return false, true
	}
}
