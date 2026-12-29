package ups

import (
	"barenas/internal/native"
	"context"
	"errors"
	"fmt"
	"os"
	"os/user"
	"strconv"
	"strings"
	"syscall"
)

type usbDevice struct {
	path, node string
}

var missingUSB = errors.New("无法确认唯一的 UPS 设备，请检查 USB 连接并只保留一台同型号设备")

func findUSB(root, vendor, product string) (usbDevice, error) {
	entries, err := os.ReadDir(root)
	if err != nil {
		return usbDevice{}, missingUSB
	}
	var found usbDevice
	for _, entry := range entries {
		path := root + "/" + entry.Name()
		id, err := os.ReadFile(path + "/idVendor")
		if err != nil || strings.TrimSpace(string(id)) != vendor {
			continue
		}
		id, err = os.ReadFile(path + "/idProduct")
		if err != nil {
			return usbDevice{}, missingUSB
		}
		if strings.TrimSpace(string(id)) != product {
			continue
		}
		if found.path != "" {
			return usbDevice{}, missingUSB
		}
		found.path = path
		found.node = "/dev/bus/usb"
		for _, attr := range []string{"busnum", "devnum"} {
			data, err := os.ReadFile(path + "/" + attr)
			n, parseErr := strconv.Atoi(strings.TrimSpace(string(data)))
			if err != nil || parseErr != nil || n < 1 || n > 999 {
				return usbDevice{}, missingUSB
			}
			found.node += fmt.Sprintf("/%03d", n)
		}
	}
	if found.path == "" {
		return usbDevice{}, missingUSB
	}
	return found, nil
}

func (d usbDevice) ready(gid uint32) bool {
	info, err := os.Lstat(d.node)
	return err == nil && info.Mode()&os.ModeCharDevice != 0 &&
		info.Sys().(*syscall.Stat_t).Gid == gid && info.Mode()&0060 == 0060
}

func prepareUSB(ctx context.Context, vendor, product string) error {
	group, err := user.LookupGroup("nut")
	if err != nil {
		return errors.New("找不到 nut 组，请检查 NUT 安装")
	}
	gid, err := strconv.ParseUint(group.Gid, 10, 32)
	if err != nil || gid == 0 {
		return errors.New("请检查 nut 组编号")
	}
	const root = "/sys/bus/usb/devices"
	d, err := findUSB(root, vendor, product)
	if err != nil || d.ready(uint32(gid)) {
		return err
	}
	const udev = "/usr/bin/udevadm"
	if !native.Command(ctx, udev, "control", "--reload-rules") {
		return errors.New("重新加载 UPS 的 udev 规则失败")
	}
	// ProtectKernelTunables makes sysfs read-only inside the helper.
	if !native.Command(ctx, "/usr/bin/systemd-run", "--quiet", "--collect", "--wait", "--property=RuntimeMaxSec=10",
		udev, "trigger", "--action=change", "--attr-match=idVendor="+vendor, "--attr-match=idProduct="+product, d.path) {
		return errors.New("触发 UPS 的 udev 规则失败")
	}
	if !native.Command(ctx, udev, "settle", "--timeout=5") {
		return errors.New("等待 UPS 的 udev 规则生效失败")
	}
	if after, err := findUSB(root, vendor, product); err != nil || after != d {
		return missingUSB
	}
	if !d.ready(uint32(gid)) {
		return errors.New("nut 组仍无法读写 UPS，请检查 USB 设备权限")
	}
	return nil
}
