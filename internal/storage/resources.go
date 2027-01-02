package storage

import (
	"errors"
	"os"
	"slices"
	"strings"
	"syscall"
)

// Resolve pools to their physical members without opening data volumes.
func Resources(targets ...Target) ([]string, error) {
	b, err := os.ReadFile("/etc/fstab")
	if err != nil {
		return nil, badFolder
	}
	return resources(string(b), targets)
}
func resources(table string, targets []Target) ([]string, error) {
	sources := map[string]string{}
	for line := range strings.Lines(table) {
		f := strings.Fields(line)
		if len(f) < 2 || strings.HasPrefix(f[0], "#") {
			continue
		}
		if _, ok := sources[f[1]]; ok {
			sources[f[1]] = ""
			continue
		}
		sources[f[1]] = f[0]
	}
	pools := parsePools(table)
	var out []string
	for _, t := range targets {
		if t.Path == "" {
			continue
		}
		if !mountPoint.MatchString(t.Path) {
			return nil, badFolder
		}
		paths := []string{t.Path}
		source := sources[t.Path]
		for _, p := range pools {
			if p.Target == t.Path && source == strings.Join(p.Members, ":") {
				paths = p.Members
				source = strings.TrimPrefix(p.Target, "/srv/")
				break
			}
		}
		if t.Source != "" && source != t.Source {
			return nil, badFolder
		}
		for _, path := range paths {
			id, ok := strings.CutPrefix(sources[path], "UUID=")
			if !ok || !uuid.MatchString(id) {
				return nil, badFolder
			}
			out = append(out, "vol:"+strings.ToLower(id), "mount:"+path+"="+strings.ToLower(id))
		}
	}
	slices.Sort(out)
	return slices.Compact(out), nil
}

type Locks []*os.File

func (locks Locks) Close() {
	for _, f := range locks {
		f.Close()
	}
}

// Shared gate keeps global changes and automatic shutdown out. Per-volume
// locks also protect against helpers left running across a server restart.
func Shared(class string, resources []string) (Locks, error) {
	gate, err := os.OpenFile("/run/barenas-storage.lock", os.O_CREATE|os.O_RDWR|syscall.O_NOFOLLOW, 0600)
	if err != nil {
		return nil, errors.New("无法锁定存储配置")
	}
	locks := Locks{gate}
	if syscall.Flock(int(gate.Fd()), syscall.LOCK_SH|syscall.LOCK_NB) != nil {
		locks.Close()
		return nil, errors.New("已有存储操作在执行")
	}
	keys := []string{class}
	if class == "timezone" {
		keys = []string{"power", "docker"}
	}
	for _, key := range resources {
		if id, ok := strings.CutPrefix(key, "vol:"); ok && uuid.MatchString(id) {
			keys = append(keys, id)
		}
	}
	slices.Sort(keys)
	for _, key := range slices.Compact(keys) {
		f, err := lockFile("/run/barenas-op-" + key + ".lock")
		if err != nil {
			locks.Close()
			return nil, err
		}
		locks = append(locks, f)
	}
	return locks, nil
}
