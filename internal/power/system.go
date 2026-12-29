package power

import (
	"barenas/internal/native"
	"barenas/internal/storage"
	"context"
	"os"
	"slices"
	"strings"
	"time"
)

func CanSuspend() bool {
	data, err := os.ReadFile("/sys/power/state")
	states := strings.Fields(string(data))
	return err == nil && (slices.Contains(states, "mem") || slices.Contains(states, "freeze") || slices.Contains(states, "standby"))
}

func SystemAction(action string) bool {
	return action == "suspend" || action == "reboot" || action == "poweroff"
}

func System(ctx context.Context, action string, ack func() error) string {
	if !SystemAction(action) {
		return "请求格式错误"
	}
	if action == "suspend" && !CanSuspend() {
		return "此设备不支持睡眠"
	}
	lock, err := storage.Lock()
	if err != nil {
		return "请等待存储或组件操作完成"
	}
	defer lock.Close()
	if native.Systemctl(ctx, "is-active", "--quiet", "barenas-apt.service") {
		return "请等待存储或组件操作完成"
	}
	if ack() != nil {
		return "请求已中断"
	}
	select {
	case <-ctx.Done():
		return "请求已中断"
	case <-time.After(500 * time.Millisecond):
	}
	if !native.Systemctl(ctx, action) {
		return "系统电源操作失败，请检查系统日志"
	}
	return ""
}
