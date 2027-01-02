package power

import (
	"barenas/internal/native"
	"barenas/internal/storage"
	"context"
	"io/fs"
	"os/exec"
	"slices"
	"strings"
	"time"
)

const timedatectl = "/usr/bin/timedatectl"

type ZoneChange struct{ From, To string }
type ZoneState struct {
	Zone, Local string
	Zones       []string
}

func zoneName(ctx context.Context) string {
	out, err := exec.CommandContext(ctx, timedatectl, "show", "--property=Timezone", "--value").Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

func allowedZone(zone string, zones []string) bool {
	return fs.ValidPath(zone) && zone != "." && !strings.HasPrefix(zone, "-") && slices.Contains(zones, zone)
}

func Timezone(ctx context.Context) (ZoneState, string) {
	out, err := exec.CommandContext(ctx, timedatectl, "list-timezones").Output()
	if err != nil || len(out) == 0 {
		return ZoneState{}, "无法读取系统时区"
	}
	zones := strings.Fields(string(out))
	name := zoneName(ctx)
	if !allowedZone(name, zones) {
		return ZoneState{}, "无法读取系统时区"
	}
	// Go caches time.Local for the life of the service.
	loc, err := time.LoadLocation(name)
	if err != nil {
		return ZoneState{}, "无法读取系统时区"
	}
	return ZoneState{name, time.Now().In(loc).Format("2006-01-02 15:04 MST"), zones}, ""
}

func SetTimezone(ctx context.Context, r ZoneChange) string {
	lock, err := storage.Shared("timezone", nil)
	if err != nil {
		return "请等待存储或组件操作完成"
	}
	defer lock.Close()
	current, reason := Timezone(ctx)
	if reason != "" {
		return reason
	}
	if !allowedZone(r.To, current.Zones) {
		return "系统不支持该时区"
	}
	if current.Zone != r.From {
		return "时区已变化，请刷新"
	}
	if current.Zone == r.To {
		return ""
	}
	ok := native.Command(ctx, timedatectl, "set-timezone", r.To)
	actual := zoneName(ctx)
	if ok && actual == r.To {
		return ""
	}
	if !ok && actual == r.To {
		rollback, cancel := native.Rollback()
		defer cancel()
		native.Command(rollback, timedatectl, "set-timezone", current.Zone)
		actual = zoneName(rollback)
	}
	if actual != current.Zone {
		return "无法确认时区设置结果，请刷新"
	}
	return "设置时区失败，原时区未改变"
}
