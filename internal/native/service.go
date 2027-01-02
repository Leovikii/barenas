package native

import (
	"context"
	"errors"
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
func serviceStatus(ctx context.Context, unit string) string {
	out, err := exec.CommandContext(ctx, "/usr/bin/systemctl", "show", "--property=ActiveState,UnitFileState", unit).Output()
	if err != nil {
		return "unknown"
	}
	fields := map[string]string{}
	for line := range strings.Lines(string(out)) {
		k, v, _ := strings.Cut(strings.TrimSpace(line), "=")
		fields[k] = v
	}
	return fields["ActiveState"] + "/" + fields["UnitFileState"]
}
func ServiceMatches(ctx context.Context, unit string, on bool) bool {
	return serviceStatus(ctx, unit) == expected(on)
}
func expected(on bool) string {
	active, enabled := "inactive", "disabled"
	if on {
		active, enabled = "active", "enabled"
	}
	return active + "/" + enabled
}
func VerifyServices(ctx context.Context, ok, on bool, units ...string) error {
	var results []string
	for _, unit := range units {
		state := serviceStatus(ctx, unit)
		results = append(results, unit+" "+state)
		ok = ok && state == expected(on)
	}
	if !ok {
		return errors.New("服务状态未达到预期：" + strings.Join(results, ", "))
	}
	return nil
}
