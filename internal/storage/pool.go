package storage

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
)

type Pool struct {
	Mounts   []Volume `json:"mounts,omitempty"`
	Target   string   `json:"target"`
	Members  []string `json:"members"`
	Policy   string   `json:"policy"`
	Minimum  int      `json:"minimum"`
	Revision string   `json:"revision"`
	Mounted  bool     `json:"mounted"`
}

func (p Pool) line() string {
	opts := fmt.Sprintf("nofail,allow_other,nodev,nosuid,category.create=%s,minfreespace=%dG,fsname=%s", p.Policy, p.Minimum, p.Target[5:])
	for _, path := range p.Members {
		opts += ",x-systemd.requires=" + path
	}
	return strings.Join(p.Members, ":") + " " + p.Target + " mergerfs " + opts + " 0 0"
}
func (p Pool) valid() bool {
	if !mountPoint.MatchString(p.Target) || p.Minimum < 0 || p.Minimum > 1048576 || len(p.Members) < 1 || len(p.Members) > 32 || p.Policy != "epmfs" && p.Policy != "mfs" {
		return false
	}
	seen := map[string]bool{p.Target: true}
	for _, path := range p.Members {
		if !mountPoint.MatchString(path) || seen[path] {
			return false
		}
		seen[path] = true
	}
	return true
}

func parsePools(table string) []Pool {
	result := []Pool{}
	for _, row := range strings.Split(table, "\n") {
		fields := strings.Fields(row)
		if len(fields) != 6 || fields[2] != "mergerfs" {
			continue
		}
		p := Pool{Target: fields[1], Members: strings.Split(fields[0], ":")}
		for _, o := range strings.Split(fields[3], ",") {
			k, v, _ := strings.Cut(o, "=")
			switch k {
			case "category.create":
				p.Policy = v
			case "minfreespace":
				p.Minimum, _ = strconv.Atoi(strings.TrimSuffix(v, "G"))
			}
		}
		if !p.valid() || p.line() != row {
			continue
		}
		p.Revision = fmt.Sprintf("%x", sha256.Sum256([]byte(row)))
		result = append(result, p)
	}
	return result
}
func Pools() ([]Pool, error) {
	data, err := os.ReadFile("/etc/fstab")
	if err != nil {
		return nil, err
	}
	pools := parsePools(string(data))
	for i, p := range pools {
		pools[i].Mounted = mounted(Volume{Target: p.Target, FS: "mergerfs"})
	}
	return pools, nil
}
func poolTable(before string, v Volume) (string, error) {
	p := v.Pool
	if p == nil || !p.valid() || v.FS != "mergerfs" || p.Target != v.Target || v.ID != v.Target || v.Name != "" {
		return "", errors.New("存储池配置无效")
	}
	if v.Action == "create" && len(p.Members) < 2 {
		return "", errors.New("请至少选择两个成员")
	}
	for _, m := range p.Mounts {
		if v.Action != "create" || m.Pool != nil || m.Action != "mount" || !slices.Contains(p.Members, m.Target) || !uuid.MatchString(m.ID) || !diskName.MatchString(m.Name) || (m.FS != "ext4" && m.FS != "xfs") {
			return "", unsafeDisk
		}
		var err error
		if before, err = editTable(before, m); err != nil {
			return "", err
		}
	}
	var prev string
	for _, old := range parsePools(before) {
		if old.Target == p.Target && old.Revision == p.Revision {
			prev = old.line()
		}
	}
	if v.Action != "create" && v.Action != "update" && v.Action != "delete" || v.Action == "create" && p.Revision != "" || v.Action != "create" && prev == "" {
		return "", errors.New("存储池已变化，请刷新")
	}
	if prev != "" {
		rows := strings.SplitAfter(before, "\n")
		for i, row := range rows {
			if strings.TrimSuffix(row, "\n") == prev {
				rows[i] = ""
				break
			}
		}
		before = strings.Join(rows, "")
	}
	for _, row := range strings.Split(before, "\n") {
		f := strings.Fields(row)
		if len(f) > 1 && (references(f[1], p.Target) || references(f[0], p.Target)) {
			return "", errors.New("存储池路径被占用")
		}
	}
	if v.Action == "delete" {
		return before, nil
	}
	return strings.TrimSuffix(before, "\n") + "\n" + p.line() + "\n", nil
}
func checkPool(ctx context.Context, devices []Device, table string, v Volume) error {
	if _, err := exec.LookPath("/usr/sbin/mount.mergerfs"); err != nil {
		return errors.New("未安装 mergerfs")
	}
	if v.Action == "create" {
		if err := emptyTarget(v.Target); err != nil {
			return err
		}
	} else if !mounted(v) {
		return errors.New("无法确认当前存储池挂载")
	}
	if v.Action == "delete" {
		return nil
	}
	for _, m := range v.Pool.Mounts {
		if _, err := selectDevice(devices, m); err != nil {
			return err
		}
		if err := emptyTarget(m.Target); err != nil {
			return err
		}
		if err := verifyUUID(ctx, m); err != nil {
			return err
		}
	}
	for _, path := range v.Pool.Members {
		if slices.ContainsFunc(v.Pool.Mounts, func(m Volume) bool { return m.Target == path }) {
			continue
		}
		valid := false
		for _, d := range devices {
			if len(d.Mounts) == 0 || d.Mounts[0] != path {
				continue
			}
			member := Volume{Action: "unmount", Name: d.Name, ID: d.UUID, Size: d.Size, FS: d.FileSystem, Target: path}
			if _, err := selectDevice(devices, member); err == nil && mounted(member) && strings.Contains("\n"+table+"\n", "\n"+line(member)+"\n") && verifyUUID(ctx, member) == nil {
				valid = true
				break
			}
		}
		if !valid {
			return errors.New("成员缺失或与持久挂载配置不符")
		}
	}
	return nil
}
