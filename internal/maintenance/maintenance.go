package maintenance

import (
	"context"
	"os/exec"
	"strings"
	"time"
)

type Timer struct {
	Name, Enabled, Last, Next, State, Result, Finished string
}

func fields(text string) map[string]string {
	m := map[string]string{}
	for _, row := range strings.Split(text, "\n") {
		k, v, ok := strings.Cut(row, "=")
		if ok && v != "n/a" {
			switch k {
			case "LastTriggerUSec", "NextElapseUSecRealtime", "ExecMainExitTimestamp":
				at, err := time.Parse("Mon 2006-01-02 15:04:05 UTC", v)
				if err != nil {
					continue
				}
				v = at.Format(time.RFC3339)
			}
			m[k] = v
		}
	}
	return m
}
func show(ctx context.Context, unit, properties string) map[string]string {
	cmd := exec.CommandContext(ctx, "/usr/bin/systemctl", "show", "--timestamp=utc", "--no-pager", "--property="+properties, unit)
	cmd.Env = append(cmd.Environ(), "LC_ALL=C", "TZ=UTC")
	out, e := cmd.Output()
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
