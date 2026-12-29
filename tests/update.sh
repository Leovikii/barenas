#!/bin/sh
# Use two builds of the current source. The higher version is a local fixture.
set -eu
cd "$(dirname "$0")/.."
image=$(realpath "$1")
pkg=$(realpath "$2")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/web" "$work/tests"
cp -r cmd internal templates packaging go.mod go.sum LICENSE "$work/"
cp -r web/src web/public web/*.go web/*.html web/*.json web/*.ts "$work/web/"
ln -s "$PWD/web/node_modules" "$work/web/node_modules"
sed -i 's/^const Version = .*/const Version = "99.0.0-alpha.1"/' "$work/internal/config/config.go"
sh "$work/packaging/debian/build.sh"
export VM_UPDATE=1
unshare -Urn sh -ec '
    ip link set lo up
    echo 0 > /proc/sys/net/ipv4/ip_unprivileged_port_start
    exec unshare --user --map-user=1000 --map-group=1000 python3 tests/debian.py "$@"
' sh "$image" "$pkg" "$work/build/barenas_99.0.0~alpha.1_amd64.deb"
