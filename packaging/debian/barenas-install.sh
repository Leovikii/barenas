#!/bin/sh
set -eu

say() {
    case ${LC_ALL:-${LC_MESSAGES:-${LANG:-}}} in
        zh*) printf '%s\n' "$1" ;;
        *) printf '%s\n' "$2" ;;
    esac
}
green='' cyan='' red='' dim='' reset=''
if [ -t 1 ] && [ -z "${NO_COLOR+x}" ]; then
    green=$(printf '\033[1;32m')
    cyan=$(printf '\033[1;36m')
    red=$(printf '\033[1;31m')
    dim=$(printf '\033[2m')
    reset=$(printf '\033[0m')
fi
fail() { say "$red$1$reset" "$red$2$reset" >&2; exit 1; }
verify_failed() { fail '安装包校验失败' 'Package verification failed'; }
fetch() {
    curl -q -fsSL --proto '=https' --proto-redir '=https' --connect-timeout 15 --max-time 180 -o "$2" -- "$1"
}

if [ "$(id -u)" != 0 ] || [ ! -d /run/systemd/system ]; then
    fail '需要 systemd 和 root 权限' 'Requires systemd and root'
fi
for tool in apt-get dpkg dpkg-query dpkg-deb systemctl; do
    command -v "$tool" >/dev/null || fail "缺少 $tool" "Missing $tool"
done

installed=$(dpkg-query -W -f='${db:Status-Status} ${Version}' barenas 2>/dev/null || :)
case $installed in
    'installed '*) installed=${installed#* } ;;
    *) installed= ;;
esac

if [ "$#" = 0 ]; then
    printf 'BareNAS\n\n'
    say '1  安装正式版' '1  Install stable release'
    say '2  安装最新版（包含预览版）' '2  Install latest release (include prereleases)'
    say '3  卸载' '3  Uninstall'
    say '请选择 1–3，直接回车退出' 'Choose 1–3 or press Enter to exit'
    IFS= read -r choice || exit 0
    case $choice in
        '') exit 0 ;;
        1|2) ;;
        3)
            if [ -z "$installed" ]; then
                say '尚未安装 BareNAS' 'BareNAS is not installed'
                exit 0
            fi
            say '将停止并卸载 BareNAS，保留原生服务、配置和数据。' 'BareNAS will stop. Native services, configuration and data will remain.'
            exec apt-get remove barenas
            ;;
        *) say '无效选项' 'Invalid choice' >&2; exit 2 ;;
    esac
    if ! command -v curl >/dev/null || ! command -v python3 >/dev/null; then
        fail '在线安装需要 curl 和 python3' 'Online installation requires curl and python3'
    fi
elif [ "$#" != 2 ]; then
    say '用法: sh barenas-install.sh [本地 deb 或 HTTPS 地址 可信 SHA256]' 'Usage: sh barenas-install.sh [deb-or-HTTPS-URL SHA256]' >&2
    exit 2
fi

arch=$(dpkg --print-architecture)
dir=$(mktemp -d)
pkg=$dir/barenas.deb
trap 'rm -f "$pkg" "$dir/SHA256SUMS"; rmdir "$dir"' EXIT
trap 'exit 1' HUP INT TERM
version=
if [ "$#" = 0 ]; then
    repo=Leovikii/barenas
    tag=$(python3 -I - "$repo" "$choice" "$arch" <<'PY'
import json, re, subprocess, sys

repo, choice, arch = sys.argv[1:]
include_preview = choice == "2"
pattern = r"(?:0|[1-9][0-9]*)"
tag_format = re.compile(pattern + r"\." + pattern + r"\." + pattern +
                        r"(?:-(?:alpha|beta|rc)\." + pattern + r")?")
best = ""
page = 1
while True:
    url = f"https://api.github.com/repos/{repo}/releases?per_page=100&page={page}"
    data = subprocess.run(["curl", "-qfsSL", "--proto", "=https", "--max-time", "30", url], stdout=subprocess.PIPE)
    if data.returncode:
        sys.exit(1)
    try:
        releases = json.loads(data.stdout)
    except ValueError:
        sys.exit(1)
    if not isinstance(releases, list):
        sys.exit(1)
    for release in releases:
        if not isinstance(release, dict) or release.get("draft") is not False:
            continue
        tag = release.get("tag_name")
        if not isinstance(tag, str) or len(tag) > 100 or not tag_format.fullmatch(tag):
            continue
        preview = "-" in tag
        if release.get("prerelease") is not preview or (preview and not include_preview):
            continue
        names = [a.get("name") for a in release.get("assets", []) if isinstance(a, dict)]
        if "SHA256SUMS" not in names or f"barenas_{tag}_{arch}.deb" not in names:
            continue
        if not best or subprocess.call(["dpkg", "--compare-versions", tag.replace("-", "~"), "gt", best.replace("-", "~")]) == 0:
            best = tag
    if len(releases) < 100:
        break
    page += 1
print(best)
PY
    ) || fail '无法获取官方版本清单' 'Could not retrieve official releases'
    if [ -z "$tag" ]; then
        if [ "$choice" = 1 ]; then
            fail '当前架构暂无正式版' 'No stable release for this architecture'
        fi
        fail '当前架构暂无可用版本' 'No release for this architecture'
    fi
    version=$(printf '%s' "$tag" | tr '-' '~')
    if [ -n "$installed" ] && dpkg --compare-versions "$installed" ge "$version"; then
        say '已安装相同或更高版本，未做更改' 'Same or newer version installed. No changes made.'
        exit 0
    fi
    printf 'BareNAS %s (%s)\n' "$tag" "$arch"
    name=barenas_${tag}_${arch}.deb
    base=https://github.com/$repo/releases/download/$tag
    fetch "$base/SHA256SUMS" "$dir/SHA256SUMS"
    expected=$(awk -v pkg="$name" '$2 == pkg {print $1}' "$dir/SHA256SUMS")
    [ "${#expected}" = 64 ] || verify_failed
    fetch "$base/$name" "$pkg"
else
    expected=$2
    case $1 in
        https://*) fetch "$1" "$pkg" ;;
        *) cp -- "$1" "$pkg" ;;
    esac
fi
digest=$(sha256sum "$pkg")
[ "${digest%% *}" = "$expected" ] || verify_failed
[ "$(dpkg-deb -f "$pkg" Package)" = barenas ] || verify_failed
[ "$(dpkg-deb -f "$pkg" Architecture)" = "$arch" ] || verify_failed
if [ -n "$version" ]; then
    [ "$(dpkg-deb -f "$pkg" Version)" = "$version" ] || verify_failed
fi
chmod 755 "$dir"
chmod 644 "$pkg"
apt-get -s --no-remove install "$pkg" >/dev/null || fail '依赖不可用' 'Dependencies unavailable'
apt-get --no-remove install "$pkg"
say "${green}安装完成$reset" "${green}Installation complete$reset"
if ! barenas status; then
    fail '已安装，无法确认服务状态。请运行 journalctl -b -u barenas' 'Installed, but service status is unknown. Run journalctl -b -u barenas'
fi
addresses=$(ip -4 -o addr show scope global up 2>/dev/null | awk '
    $2 !~ /^(lo$|docker|veth|br-[[:xdigit:]]+$|virbr|podman|cni|tun|tap|wg|tailscale)/ {
        split($4, addr, "/")
        if (addr[1] && !seen[addr[1]]++) print addr[1]
    }')
for address in ${addresses:-"<NAS-IP>"}; do
    printf '%sWebUI: http://%s/%s\n' "$cyan" "$address" "$reset"
done
printf '%sCLI: barenas status | barenas reset-admin%s\n' "$dim" "$reset"
