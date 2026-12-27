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
	Blocks   []Block `json:"blocks,omitempty"`
	Revision string  `json:"revision,omitempty"`
	Error    string  `json:"error,omitempty"`
}

var mountPoint = regexp.MustCompile(`^/srv/[a-zA-Z0-9][a-zA-Z0-9_]{0,47}$`)
var diskName = regexp.MustCompile(`^(sd[a-z]+[0-9]*|nvme[0-9]+n[0-9]+(p[0-9]+)?)$`)
var uuid = regexp.MustCompile(`^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$`)
var stable = regexp.MustCompile(`^(0x|eui\.|uuid\.)[a-fA-F0-9-]{16,36}$`)
var unsafeDisk = errors.New("设备已变化、正在使用或无法确认安全")

func (d Device) canFormat(devices []Device) bool {
	return d.formatBlock(devices) == ""
}
func (d Device) formatBlock(devices []Device) string {
	if d.Type != "disk" || d.Parent != "" || !diskName.MatchString(d.Name) {
		return "unsupported"
	}
	if d.ReadOnly {
		return "readonly"
	}
	matches := 0
	parts := d.PartitionTable != ""
	formatted := d.FileSystem != "" || d.UUID != ""
	supported := d.FileSystem == "xfs" || d.FileSystem == "ext4"
	mounted := false
	for _, other := range devices {
		if other.Type == "disk" && other.WWN == d.WWN {
			matches++
		}
		if other.Parent == d.Name {
			parts = true
			formatted = formatted || other.FileSystem != ""
			supported = supported || other.FileSystem == "xfs" || other.FileSystem == "ext4"
		}
		if other.Name == d.Name || other.Parent == d.Name {
			for _, p := range other.Mounts {
				if p == "/" || p == "/boot" || p == "/boot/efi" || p == "[SWAP]" {
					return "system"
				}
				mounted = true
			}
		}
	}
	if len(d.Mounts) > 0 || mounted {
		return "mounted"
	}
	if formatted && !supported {
		return "unknownfs"
	}
	if formatted {
		return "filesystem"
	}
	if parts {
		return "partition"
	}
	if !stable.MatchString(d.WWN) || d.Seq == 0 || matches != 1 {
		return "identity"
	}
	if d.Size < 512<<20 {
		return "size"
	}
	return ""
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
func checkBlank(ctx context.Context, d Device) error {
	path := "/dev/" + d.Name
	holders, err := os.ReadDir("/sys/class/block/" + d.Name + "/holders")
	if err != nil || len(holders) > 0 {
		return unsafeDisk
	}
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_EXCL|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return unsafeDisk
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.Mode()&os.ModeDevice == 0 {
		return unsafeDisk
	}
	out, err := exec.CommandContext(ctx, "/usr/sbin/wipefs", "--no-act", "--noheadings", "--output", "TYPE", path).Output()
	if err != nil || strings.TrimSpace(string(out)) != "" {
		return errors.New("存在磁盘签名或无法确认空白")
	}
	return nil
}

func Lock() (*os.File, error) {
	lock, err := os.OpenFile("/run/barenas-storage.lock", os.O_CREATE|os.O_RDWR|syscall.O_NOFOLLOW, 0600)
	if err != nil {
		return nil, errors.New("无法锁定存储配置")
	}
	if syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		lock.Close()
		return nil, errors.New("已有存储操作在执行")
	}
	return lock, nil
}

func Execute(ctx context.Context, op Operation) Result {
	lock, err := Lock()
	if err != nil {
		return Result{Error: err.Error()}
	}
	defer lock.Close()
	result, err := operate(ctx, op)
	if err != nil {
		return Result{Error: err.Error()}
	}
	return result
}
func operate(ctx context.Context, op Operation) (Result, error) {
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
			for _, tool := range []string{"/usr/sbin/sfdisk", "/usr/sbin/mkfs." + v.FS, "/usr/bin/udevadm"} {
				if _, err := exec.LookPath(tool); err != nil {
					return Result{}, fmt.Errorf("缺少 %s", filepath.Base(tool))
				}
			}
			if err = checkBlank(ctx, d); err != nil {
				return Result{}, err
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
		return Result{}, changeMount(ctx, string(before), after, v)
	}
	spec, err := json.Marshal(v)
	if err != nil {
		return Result{}, err
	}
	revision := fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%s:%#v:%s", spec, d, before))))
	if op.Revision == "" {
		return Result{Revision: revision}, nil
	}
	if op.Revision != revision {
		return Result{}, errors.New("确认无效或配置已变化，请重新预览")
	}
	return Result{}, initialize(ctx, d, v)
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

func initialize(ctx context.Context, d Device, v Volume) error {
	devices, err := Devices(ctx)
	again, check := selectDevice(devices, v)
	if err != nil || check != nil || again.Seq != d.Seq {
		return unsafeDisk
	}
	if err = checkBlank(ctx, again); err != nil {
		return err
	}
	path := fmt.Sprintf("/dev/disk/by-diskseq/%d", d.Seq)
	if actual, err := filepath.EvalSymlinks(path); err != nil || actual != "/dev/"+d.Name {
		return unsafeDisk
	}
	cmd := exec.CommandContext(ctx, "/usr/sbin/sfdisk", "--lock=nonblock", "--wipe=never", "--wipe-partitions=never", path)
	cmd.Stdin = strings.NewReader(gptScript)
	if cmd.Run() != nil {
		return errors.New("分区未能确认，请重新检查磁盘")
	}
	part := d.Name + "1"
	if nvme.MatchString(d.Name) {
		part = d.Name + "p1"
	}
	if run(ctx, "/usr/bin/udevadm", "settle", "--timeout=15") != nil {
		return errors.New("分区完成，设备尚未就绪")
	}
	devices, err = Devices(ctx)
	if err != nil {
		return unsafeDisk
	}
	var p Device
	found := false
	for _, item := range devices {
		if item.Name == d.Name && item.WWN == d.WWN && item.Seq == d.Seq && item.PartitionTable == "gpt" {
			found = true
		}
		if item.Parent == d.Name {
			if item.Name != part || item.Type != "part" || item.ReadOnly || len(item.Mounts) > 0 || item.FileSystem != "" || item.UUID != "" || item.Size == 0 {
				return unsafeDisk
			}
			p = item
		}
	}
	if !found || p.Name == "" || checkBlank(ctx, p) != nil {
		return errors.New("分区完成，无法确认新分区为空，已停止")
	}
	partPath := path + "-part1"
	if actual, err := filepath.EvalSymlinks(partPath); err != nil || actual != "/dev/"+part {
		return unsafeDisk
	}
	if run(ctx, "/usr/sbin/mkfs."+v.FS, partPath) != nil {
		return errors.New("分区完成，格式化未能确认，请重新检查")
	}
	if run(ctx, "/usr/bin/udevadm", "settle", "--timeout=15") != nil {
		return errors.New("格式化完成，请稍后单独挂载")
	}
	for range 10 {
		devices, err = Devices(ctx)
		if err != nil {
			break
		}
		for _, item := range devices {
			if item.Name == part && item.Parent == d.Name && item.FileSystem == v.FS && item.UUID != "" {
				v.Name, v.ID, v.Size, v.Action = part, item.UUID, item.Size, "mount"
				if item.Type == "part" && !item.ReadOnly && len(item.Mounts) == 0 && uuid.MatchString(v.ID) && verifyUUID(ctx, v) == nil {
					return nil
				}
			}
		}
		time.Sleep(200 * time.Millisecond)
	}
	return errors.New("格式化完成，无法确认 UUID，请重新检查")
}
