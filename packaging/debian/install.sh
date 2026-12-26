#!/bin/sh
set -eu
case ${LANG:-} in
  zh*) usage='用法: sh install.sh <本地 deb 或 HTTPS 地址> <可信 SHA256>'; invalid='需要 Debian 13、systemd 和 root 权限'; verify='安装包校验失败' ;;
  *) usage='Usage: sh install.sh <local deb or HTTPS URL> <trusted SHA256>'; invalid='Requires Debian 13, systemd and root'; verify='Package verification failed' ;;
esac
[ "$#" = 2 ] || { echo "$usage" >&2; exit 2; }
. /etc/os-release
[ "$(id -u):$ID:$VERSION_ID" = 0:debian:13 ] && [ -d /run/systemd/system ] || { echo "$invalid" >&2; exit 1; }
dir=$(mktemp -d)
pkg=$dir/barenas.deb
trap 'rm -f "$pkg"; rmdir "$dir"' EXIT
case $1 in
  https://*) curl -fsSL --proto '=https' --proto-redir '=https' -o "$pkg" -- "$1" ;;
  *) cp -- "$1" "$pkg" ;;
esac
digest=$(sha256sum "$pkg")
[ "${digest%% *}" = "$2" ] && [ "$(dpkg-deb -f "$pkg" Package)" = barenas ] || { echo "$verify" >&2; exit 1; }
chmod 755 "$dir"
chmod 644 "$pkg"
apt-get --no-remove install "$pkg"
systemctl start barenas.service
barenas status
printf 'http://%s/\n' "$(hostname)"
