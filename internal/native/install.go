package native

import (
	"context"
	"os/exec"
	"slices"
)

// Run APT outside the helper's private network, accepting only known package sets.
func Install(ctx context.Context, component string) bool {
	packages := map[string][]string{
		"docker": {"docker-ce", "docker-ce-cli", "containerd.io", "docker-compose-plugin"},
		"nut":    {"nut-server", "nut-client"},
		"samba":  {"samba"}, "wsdd2": {"wsdd2"}, "hd-idle": {"hd-idle"}, "ethtool": {"ethtool"},
	}[component]
	return install(ctx, packages)
}

func install(ctx context.Context, packages []string) bool {
	if len(packages) == 0 {
		return false
	}
	for _, args := range [][]string{{"update"}, append([]string{"--no-remove", "--no-install-recommends", "-y", "install"}, packages...)} {
		base := []string{"--quiet", "--collect", "--wait", "--setenv=DEBIAN_FRONTEND=noninteractive", "/usr/bin/apt-get"}
		if exec.CommandContext(ctx, "/usr/bin/systemd-run", append(base, args...)...).Run() != nil {
			return false
		}
	}
	return true
}

type ToolRequest struct {
	Feature  string
	Packages []string
}

func MissingTools() map[string][]string {
	tools := map[string]string{"fdisk": "sfdisk", "xfsprogs": "mkfs.xfs", "e2fsprogs": "mkfs.ext4", "mergerfs": "mount.mergerfs", "smartmontools": "smartctl"}
	sets := map[string][]string{"xfs": {"fdisk", "xfsprogs"}, "ext4": {"fdisk", "e2fsprogs"}, "pool": {"mergerfs"}, "health": {"smartmontools"}}
	for feature, packages := range sets {
		sets[feature] = slices.DeleteFunc(packages, func(pkg string) bool { _, err := exec.LookPath("/usr/sbin/" + tools[pkg]); return err == nil })
	}
	return sets
}

func InstallTools(ctx context.Context, r ToolRequest) bool {
	missing := MissingTools()[r.Feature]
	return len(missing) > 0 && slices.Equal(r.Packages, missing) && install(ctx, missing) && len(MissingTools()[r.Feature]) == 0
}
