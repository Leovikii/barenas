package native

import (
	"context"
	"os/exec"
	"strings"
)

func IdleDisabled(defaults string) bool {
	for line := range strings.SplitSeq(defaults, "\n") {
		if strings.TrimSpace(line) == "START_HD_IDLE=false" {
			return true
		}
	}
	return false
}
func ServiceState(ctx context.Context, unit string) (running, failed bool) {
	out, _ := exec.CommandContext(ctx, "/usr/bin/systemctl", "is-active", unit).Output()
	return serviceState(strings.TrimSpace(string(out)))
}
func serviceState(state string) (bool, bool) {
	switch state {
	case "active":
		return true, false
	case "inactive", "activating", "reloading", "deactivating", "refreshing":
		return false, false
	default:
		return false, true
	}
}
