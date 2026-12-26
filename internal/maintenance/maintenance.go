package maintenance

import (
	"context"
	"os/exec"
	"strings"
)

type Timer struct {
	Name, Enabled, Last, Next, State, Result, Finished string
}

func fields(text string) map[string]string {
	m := map[string]string{}
	for _, row := range strings.Split(text, "\n") {
		k, v, ok := strings.Cut(row, "=")
		if ok && v != "n/a" {
			m[k] = v
		}
	}
	return m
}
func show(ctx context.Context, unit, properties string) map[string]string {
	out, e := exec.CommandContext(ctx, "/usr/bin/systemctl", "show", "--no-pager", "--property="+properties, unit).Output()
	if e != nil {
		return nil
	}
	return fields(string(out))
}
func Inspect(ctx context.Context) []Timer {
	list := []Timer{}
	for _, name := range []string{"xfs_scrub_all", "fstrim"} {
		t := show(ctx, name+".timer", "LoadState,UnitFileState,LastTriggerUSec,NextElapseUSecRealtime")
		s := show(ctx, name+".service", "ActiveState,Result,ExecMainExitTimestamp")
		item := Timer{Name: name, Enabled: t["UnitFileState"], Last: t["LastTriggerUSec"], Next: t["NextElapseUSecRealtime"], State: s["ActiveState"], Finished: s["ExecMainExitTimestamp"]}
		if t["LoadState"] == "not-found" {
			item.Enabled = "missing"
		}
		if item.Finished != "" {
			item.Result = s["Result"]
		}
		list = append(list, item)
	}
	return list
}
