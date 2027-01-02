package storage

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"
)

type Volume struct {
	Pool   *Pool  `json:"pool,omitempty"`
	Action string `json:"action"`
	Name   string `json:"name"`
	ID     string `json:"id"`
	Size   uint64 `json:"size"`
	FS     string `json:"fs"`
	Target string `json:"target"`
}
type Operation struct {
	Volume   Volume
	Revision string
}
type Result struct {
	Accepted bool     `json:"accepted,omitempty"`
	Layout   []Device `json:"layout,omitempty"`
	Blocks   []Block  `json:"blocks,omitempty"`
	Revision string   `json:"revision,omitempty"`
	Error    string   `json:"error,omitempty"`
}

var mountPoint = regexp.MustCompile(`^/srv/[a-zA-Z0-9][a-zA-Z0-9_]{0,47}$`)
var diskName = regexp.MustCompile(`^(sd[a-z]+[0-9]*|nvme[0-9]+n[0-9]+(p[0-9]+)?)$`)
var uuid = regexp.MustCompile(`^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$`)
var stable = regexp.MustCompile(`^(0x|eui\.|uuid\.)[a-fA-F0-9-]{16,36}$`)
var unsafeDisk = errors.New("设备已变化、正在使用或无法确认安全")

func (d Device) canFormat(devices []Device) bool {
	return d.formatBlock(devices) == ""
}
func (d Device) SystemDisk(devices []Device) bool { return d.formatBlock(devices) == "system" }
func (d Device) formatBlock(devices []Device) string {
	if d.Type != "disk" || d.Parent != "" || !diskName.MatchString(d.Name) {
		return "unsupported"
	}
	matches := 0
	tree := map[string]bool{d.Name: true}
	for changed := true; changed; {
		changed = false
		for _, x := range devices {
			if tree[x.Parent] && !tree[x.Name] {
				tree[x.Name] = true
				changed = true
			}
		}
	}
	mounted, ro := false, false
	for _, x := range devices {
		if x.Type == "disk" && x.WWN == d.WWN {
			matches++
		}
		if !tree[x.Name] {
			continue
		}
		ro = ro || x.ReadOnly
		for _, p := range x.Mounts {
			if p == "/" || p == "/boot" || p == "/boot/efi" || p == "[SWAP]" {
				return "system"
			}
			mounted = true
		}
	}
	if mounted {
		return "mounted"
	}
	if ro {
		return "readonly"
	}
	for _, x := range devices {
		if tree[x.Name] && x.Name != d.Name && (x.Type != "part" || x.Parent != d.Name || !diskName.MatchString(x.Name)) {
			return "busy"
		}
	}
	if !stable.MatchString(d.WWN) || d.Seq == 0 || matches != 1 {
		return "identity"
	}
	if d.Size == 0 {
		return "size"
	}
	return ""
}

func firstPart(name string) string {
	if nvme.MatchString(name) {
		return name + "p1"
	}
	return name + "1"
}
func (d Device) layout(devices []Device) []Device {
	layout := []Device{d}
	for _, p := range devices {
		if p.Parent == d.Name && p.Type == "part" {
			layout = append(layout, p)
		}
	}
	return layout
}

func selectDevice(devices []Device, v Volume) (Device, error) {
	if (v.Action == "format" && v.Target != "") || (v.Action != "format" && !mountPoint.MatchString(v.Target)) || !diskName.MatchString(v.Name) || v.Size == 0 || (v.FS != "ext4" && v.FS != "xfs") {
		return Device{}, errors.New("请核对磁盘、文件系统和挂载路径")
	}
	var target Device
	var matches int
	for _, d := range devices {
		if d.Name == v.Name {
			target = d
		}
		if d.UUID == v.ID {
			matches++
		}
	}
	if v.Action == "format" {
		if target.WWN != v.ID || target.Size != v.Size || !target.canFormat(devices) {
			return Device{}, unsafeDisk
		}
		return target, nil
	}
	if matches != 1 || target.ReadOnly || target.Size != v.Size || target.Type != "disk" && target.Type != "part" {
		return Device{}, errors.New("设备身份、容量或读写状态不匹配")
	}
	if !uuid.MatchString(v.ID) || target.UUID != v.ID || target.FileSystem != v.FS {
		return Device{}, errors.New("卷 UUID 或文件系统类型已变化")
	}
	if v.Action == "mount" && len(target.Mounts) == 0 {
		return target, nil
	}
	if v.Action == "unmount" && len(target.Mounts) > 0 {
		for _, m := range target.Mounts {
			if m != v.Target {
				return Device{}, errors.New("卷另有挂载点")
			}
		}
		return target, nil
	}
	return Device{}, errors.New("挂载状态不匹配")
}

func emptyTarget(path string) error {
	for _, p := range []string{"/srv", path} {
		info, err := os.Lstat(p)
		if p == path && os.IsNotExist(err) {
			return nil
		}
		if err != nil || !info.IsDir() || info.Sys().(*syscall.Stat_t).Uid != 0 || info.Mode().Perm()&0022 != 0 {
			return errors.New("挂载目录必须由 root 管理，且不能是链接")
		}
	}
	entries, err := os.ReadDir(path)
	if err != nil || len(entries) != 0 {
		return errors.New("挂载目录非空或不可用")
	}
	return nil
}
func run(ctx context.Context, bin string, args ...string) error {
	return exec.CommandContext(ctx, bin, args...).Run()
}
func exclusive(path string) error {
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_EXCL, 0)
	if err != nil {
		return unsafeDisk
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.Mode()&os.ModeDevice == 0 {
		return unsafeDisk
	}
	return nil
}

func Lock() (*os.File, error) {
	return lockFile("/run/barenas-storage.lock")
}
func lockFile(path string) (*os.File, error) {
	lock, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR|syscall.O_NOFOLLOW, 0600)
	if err != nil {
		return nil, errors.New("无法锁定存储配置")
	}
	if syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		lock.Close()
		return nil, errors.New("已有存储操作在执行")
	}
	return lock, nil
}

func Execute(ctx context.Context, op Operation, accept func() error) Result {
	lock, err := Lock()
	if err != nil {
		return Result{Error: err.Error()}
	}
	defer lock.Close()
	result, err := operate(ctx, op, accept)
	if err != nil {
		return Result{Error: err.Error()}
	}
	return result
}
func operate(ctx context.Context, op Operation, accept func() error) (Result, error) {
	v := op.Volume
	if v.Action == "format" && v.Pool != nil {
		return Result{}, unsafeDisk
	}
	devices, err := Devices(ctx)
	if err != nil {
		return Result{}, unsafeDisk
	}
	var d Device
	if v.Pool == nil {
		d, err = selectDevice(devices, v)
		if err != nil {
			return Result{}, err
		}
	}
	before, err := os.ReadFile("/etc/fstab")
	if err != nil {
		return Result{}, errors.New("无法读取 fstab")
	}
	var after string
	if v.Action != "format" {
		if v.Action == "unmount" {
			var refs []Block
			for _, p := range parsePools(string(before)) {
				if slices.Contains(p.Members, v.Target) {
					refs = append(refs, Block{"pool", p.Target, v.Target})
				}
			}
			if len(refs) > 0 {
				return Result{Error: "挂载点或设备已被其他配置引用", Blocks: append(refs, consumers(ctx, v.Target)...)}, nil
			}
		}
		after, err = editTable(string(before), v)
		if err != nil {
			return Result{}, err
		}
	}
	if v.Action == "unmount" || v.Action == "delete" || v.Action == "update" {
		if blocks := consumers(ctx, v.Target); len(blocks) > 0 {
			message := "挂载点正在使用"
			switch blocks[0].Code {
			case "share":
				message = "请先解除文件共享"
			case "container":
				message = "请先移除相关容器部署"
			case "engine":
				message = "无法核对容器挂载，请先启动 Docker"
			case "docker":
				message = "无法核对容器挂载"
			case "samba":
				message = "无法核对 Samba 共享，已停止"
			}
			return Result{Error: message, Blocks: blocks}, nil
		}
	}
	if v.Pool != nil {
		if err = checkPool(ctx, devices, string(before), v); err != nil {
			return Result{}, err
		}
	} else {
		if v.Action == "mount" {
			if err = emptyTarget(v.Target); err != nil {
				return Result{}, err
			}
		}
		if v.Action == "format" {
			for _, tool := range []string{"/usr/sbin/wipefs", "/usr/sbin/blkid", "/usr/sbin/sfdisk", "/usr/sbin/mkfs." + v.FS, "/usr/bin/udevadm"} {
				if _, err := exec.LookPath(tool); err != nil {
					return Result{}, fmt.Errorf("缺少 %s", filepath.Base(tool))
				}
			}
		} else if v.Action == "unmount" {
			if !mounted(v) {
				return Result{}, errors.New("当前挂载来源不符")
			}
		} else {
			if err = verifyUUID(ctx, v); err != nil {
				return Result{}, err
			}
		}
	}
	if v.Action != "format" {
		if err := accept(); err != nil {
			return Result{}, unsafeDisk
		}
		return Result{}, changeMount(ctx, string(before), after, v)
	}
	layout := d.layout(devices)
	switch formatUse(layout, string(before)) {
	case "fstab":
		return Result{}, errors.New("请先解除 fstab 中的挂载引用")
	case "busy":
		return Result{}, unsafeDisk
	}
	paths, err := formatPaths(layout)
	if err != nil {
		return Result{}, err
	}
	spec, err := json.Marshal(v)
	if err != nil {
		return Result{}, err
	}
	revision := fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%s:%#v:%s", spec, layout, before))))
	if op.Revision == "" {
		return Result{Revision: revision, Layout: layout}, nil
	}
	if op.Revision != revision {
		return Result{}, errors.New("确认无效或配置已变化，请重新预览")
	}
	if err := accept(); err != nil {
		return Result{}, unsafeDisk
	}
	return Result{}, initialize(ctx, d, paths, v)
}

func verifyUUID(ctx context.Context, v Volume) error {
	path := "/dev/" + v.Name
	actual, err := filepath.EvalSymlinks("/dev/disk/by-uuid/" + v.ID)
	if err != nil || actual != path {
		return errors.New("UUID 链接与实际设备不匹配")
	}
	out, err := exec.CommandContext(ctx, "/usr/sbin/blkid", "-p", "-o", "export", path).Output()
	if err != nil || !strings.Contains("\n"+string(out), "\nUUID="+v.ID+"\n") || !strings.Contains("\n"+string(out), "\nTYPE="+v.FS+"\n") {
		return errors.New("文件系统签名不匹配")
	}
	return nil
}

const gptScript = "label: gpt\ntype=linux\n"

func referenced(table string, layout []Device) bool {
	decode := strings.NewReplacer(`\040`, " ", `\011`, "\t", `\134`, "\\")
	for line := range strings.Lines(table) {
		f := strings.Fields(line)
		if len(f) < 2 || strings.HasPrefix(f[0], "#") {
			continue
		}
		src := strings.Trim(f[0], "\"'")
		src = decode.Replace(src)
		if strings.HasPrefix(src, "/dev/") {
			if real, e := filepath.EvalSymlinks(src); e == nil {
				src = real
			}
		}
		key, value, _ := strings.Cut(src, "=")
		value = strings.Trim(value, "\"'")
		for _, p := range layout {
			if src == "/dev/"+p.Name {
				return true
			}
			if value == "" {
				continue
			}
			switch key {
			case "UUID":
				if strings.EqualFold(value, p.UUID) {
					return true
				}
			case "PARTUUID":
				if strings.EqualFold(value, p.PartUUID) {
					return true
				}
			case "LABEL":
				if value == p.Label {
					return true
				}
			case "PARTLABEL":
				if value == p.PartLabel {
					return true
				}
			}
		}
	}
	return false
}
func formatUse(layout []Device, table string) string {
	if referenced(table, layout) {
		return "fstab"
	}
	for _, p := range layout {
		if holders, err := os.ReadDir("/sys/class/block/" + p.Name + "/holders"); err != nil || len(holders) != 0 {
			return "busy"
		}
	}
	return ""
}

// Keep the disk last so wipefs removes child signatures before the partition table.
func formatPaths(layout []Device) ([]string, error) {
	d := layout[0]
	path := fmt.Sprintf("/dev/disk/by-diskseq/%d", d.Seq)
	paths := make([]string, 0, len(layout))
	for i, p := range layout {
		link := path
		if i != 0 {
			n := strings.TrimPrefix(strings.TrimPrefix(p.Name, d.Name), "p")
			link += "-part" + n
		}
		if real, e := filepath.EvalSymlinks(link); e != nil || real != "/dev/"+p.Name {
			return nil, unsafeDisk
		}
		if i != 0 {
			paths = append(paths, link)
		}
	}
	paths = append(paths, path)
	for _, link := range paths {
		if exclusive(link) != nil {
			return nil, unsafeDisk
		}
	}
	return paths, nil
}
func initialize(ctx context.Context, d Device, paths []string, v Volume) error {
	path := paths[len(paths)-1]
	if run(ctx, "/usr/sbin/wipefs", append([]string{"--all", "--lock=yes"}, paths...)...) != nil {
		return errors.New("清除磁盘签名失败，请重新检查磁盘")
	}
	// wipefs requests a partition table reread. Let udev release the old partitions first.
	if run(ctx, "/usr/bin/udevadm", "settle", "--timeout=15") != nil || exclusive(path) != nil {
		return unsafeDisk
	}
	cmd := exec.CommandContext(ctx, "/usr/sbin/sfdisk", "--lock=yes", "--wipe=never", "--wipe-partitions=always", path)
	cmd.Stdin = strings.NewReader(gptScript)
	if cmd.Run() != nil {
		return errors.New("分区未能确认，请重新检查磁盘")
	}
	part := firstPart(d.Name)
	if run(ctx, "/usr/bin/udevadm", "settle", "--timeout=15") != nil {
		return errors.New("分区完成，设备尚未就绪")
	}
	devices, err := Devices(ctx)
	if err != nil {
		return unsafeDisk
	}
	var p Device
	found := false
	for _, item := range devices {
		if item.Name == d.Name && item.WWN == d.WWN && item.Seq == d.Seq && item.PartitionTable == "gpt" && item.Size == d.Size && item.canFormat(devices) {
			found = true
		}
		if item.Parent == d.Name {
			if item.Name != part || item.Type != "part" || item.ReadOnly || len(item.Mounts) > 0 || item.Size == 0 {
				return unsafeDisk
			}
			p = item
		}
	}
	if !found || p.Name == "" || formatUse([]Device{d, p}, "") != "" {
		return unsafeDisk
	}
	partPath := path + "-part1"
	if real, e := filepath.EvalSymlinks(partPath); e != nil || real != "/dev/"+part || exclusive(partPath) != nil {
		return unsafeDisk
	}
	flag := "-F"
	if v.FS == "xfs" {
		flag = "-f"
	}
	if run(ctx, "/usr/sbin/mkfs."+v.FS, flag, partPath) != nil {
		return errors.New("格式化未能确认，请重新检查磁盘")
	}
	if run(ctx, "/usr/bin/udevadm", "settle", "--timeout=15") != nil {
		return errors.New("格式化完成，请稍后单独挂载")
	}
	for range 10 {
		devices, err := Devices(ctx)
		if err != nil {
			break
		}
		for _, item := range devices {
			if item.Name == part && item.Parent == p.Parent && item.FileSystem == v.FS && item.UUID != "" {
				v.Name, v.ID, v.Size, v.Action = part, item.UUID, item.Size, "mount"
				if real, e := filepath.EvalSymlinks(partPath); e == nil && real == "/dev/"+part && item.Type == p.Type && !item.ReadOnly && len(item.Mounts) == 0 && uuid.MatchString(v.ID) && verifyUUID(ctx, v) == nil {
					return nil
				}
			}
		}
		time.Sleep(200 * time.Millisecond)
	}
	return errors.New("格式化完成，无法确认 UUID，请重新检查")
}
