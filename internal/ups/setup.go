package ups

import (
	"barenas/internal/native"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"syscall"
	"time"
)

var notBlank = errors.New("保留现有 NUT 配置，请在本机核对")
var hidField = regexp.MustCompile(`(?m)^\s*(driver|vendorid|productid)\s*=\s*"?([a-zA-Z0-9_-]+)"?\s*$`)
var usbID = regexp.MustCompile(`^[0-9a-fA-F]{4}$`)

func hid(text string) map[string]string {
	if strings.Count(text, "[") != 1 {
		return nil
	}
	values := map[string]string{}
	for _, m := range hidField.FindAllStringSubmatch(text, -1) {
		if values[m[1]] != "" {
			return nil
		}
		values[m[1]] = m[2]
	}
	if values["driver"] != "usbhid-ups" || !usbID.MatchString(values["vendorid"]) || !usbID.MatchString(values["productid"]) {
		return nil
	}
	return values
}
func initial(files, device map[string]string, password string) (map[string]string, error) {
	for name, data := range files {
		for _, line := range strings.Split(data, "\n") {
			line = strings.TrimSpace(line)
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			switch name {
			case "nut.conf":
				if line != "MODE=none" {
					return nil, notBlank
				}
			case "ups.conf":
				if line != "maxretry = 3" {
					return nil, notBlank
				}
			case "upsmon.conf":
				if strings.HasPrefix(line, "MONITOR") || strings.HasPrefix(line, "NOTIFYCMD") {
					return nil, notBlank
				}
			default:
				return nil, notBlank
			}
		}
	}
	if !strings.Contains("\n"+files["nut.conf"]+"\n", "\nMODE=none\n") {
		return nil, notBlank
	}
	driver := fmt.Sprintf("[nas]\n driver = usbhid-ups\n port = auto\n vendorid = %s\n productid = %s\n", device["vendorid"], device["productid"])
	control := "\n[barenas-control]\n password = " + rand.Text() + "\n instcmds = " + strings.Join(controls, "\n instcmds = ") + "\n"
	return map[string]string{
		"nut.conf":    strings.TrimPrefix(strings.Replace("\n"+files["nut.conf"], "\nMODE=none", "\nMODE=standalone", 1), "\n"),
		"ups.conf":    files["ups.conf"] + "\n" + driver,
		"upsd.users":  files["upsd.users"] + "\n[localmonitor]\n password = " + password + "\n upsmon primary\n" + control,
		"upsmon.conf": files["upsmon.conf"] + "\nMONITOR nas@localhost 1 localmonitor " + password + " primary\n",
	}, nil
}
func setup(ctx context.Context, progress func(string)) error {
	progress("识别 USB 设备")
	before := map[string]string{}
	names := []string{"upsd.users", "upsmon.conf", "ups.conf", "nut.conf"}
	for _, name := range append(names, "upsd.conf") {
		path := "/etc/nut/" + name
		f, e := os.Lstat(path)
		if e != nil || !f.Mode().IsRegular() || f.Sys().(*syscall.Stat_t).Uid != 0 || f.Mode()&0022 != 0 {
			return notBlank
		}
		data, e := os.ReadFile(path)
		if e != nil {
			return notBlank
		}
		before[name] = string(data)
	}
	out, e := exec.CommandContext(ctx, "/usr/bin/nut-scanner", "-U", "-N").Output()
	driver := hid(string(out))
	if e != nil || driver == nil {
		return errors.New("请连接一台支持 USB HID 的 UPS")
	}
	next, e := initial(before, driver, rand.Text())
	if e != nil {
		return e
	}
	progress("配置访问权限")
	if e := prepareUSB(ctx, strings.ToLower(driver["vendorid"]), strings.ToLower(driver["productid"])); e != nil {
		return e
	}
	ctl := func(args ...string) bool { return native.Systemctl(ctx, args...) }
	const watch = "nut-driver-enumerator.path"
	if ctl("is-active", "--quiet", watch) {
		if !ctl("stop", watch) {
			return notBlank
		}
		defer func() { stop, cancel := native.Rollback(); defer cancel(); native.Systemctl(stop, "start", watch) }()
	}
	const dir = "/etc/nut/"
	done := []string{}
	success := false
	defer func() {
		if success {
			return
		}
		rollback, cancel := native.Rollback()
		defer cancel()
		ctx = rollback
		for _, name := range done {
			os.Rename(dir+name+".barenas.bak", dir+name)
		}
		ctl("restart", "nut-driver-enumerator.service")
		ctl("restart", "nut.target")
	}()
	for _, name := range names {
		path := dir + name
		old, e := os.ReadFile(path)
		if e != nil || string(old) != before[name] {
			return notBlank
		}
		info, e := os.Stat(path)
		if e != nil {
			return notBlank
		}
		if os.Link(path, path+".barenas.bak") != nil {
			return notBlank
		}
		if native.WriteFile(path, []byte(next[name]), 0640, func(tmp string) error { return os.Chown(tmp, 0, int(info.Sys().(*syscall.Stat_t).Gid)) }) != nil {
			os.Remove(path + ".barenas.bak")
			return notBlank
		}
		done = append(done, name)
	}
	progress("启动驱动")
	// Enumeration can start the driver. Restart only the services that read the new configuration.
	if ctl("restart", "nut-driver-enumerator.service") && ctl("enable", "--now", "nut.target") && ctl("restart", "nut-server.service", "nut-monitor.service") {
		progress("等待设备响应")
		for i := 0; i < 10 && ctx.Err() == nil; i++ {
			if query(ctx, "nas@127.0.0.1", "ups.status") != "" && ctl("is-active", "--quiet", "nut-monitor.service") {
				success = true
				return nil
			}
			time.Sleep(time.Second)
		}
	}
	return errors.New("UPS 初始化失败，请检查 NUT 日志和备份")
}
