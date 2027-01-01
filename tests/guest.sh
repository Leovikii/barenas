#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
suite=$1
shift
case "$suite" in
    storage) packages="fdisk xfsprogs e2fsprogs mergerfs smartmontools" ;;
    samba) packages="samba smbclient wsdd2 smartmontools ${VM_FILES:+rsync}" ;;
    ups) packages="nut-server nut-client hd-idle ethtool" ;;
    *) exit 2 ;;
esac
if [ "$#" != 3 ]; then
    echo "Usage: sh tests/$suite.sh debian-nocloud.qcow2 previous.deb current.deb" >&2
    exit 2
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# Resolve packages against the test image, not the developer's installed packages.
sh tests/guest-status.sh "$1" "$work"
(
    cd "$work"
    mkdir -p packages/partial repo
    apt-get -o Dir::State::status="$work/guest.status" -o Dir::Cache::archives="$work/packages" --download-only -y install $packages
    for pkg in packages/*.deb; do
        ln "$pkg" "repo/$(dpkg-deb -f "$pkg" Package).deb"
    done
    cd repo
    dpkg-scanpackages . /dev/null >Packages
    tar cf "$work/$suite.tar" ./*.deb Packages
)
unshare -Urn sh -ec '
    ip link set lo up
    echo 0 > /proc/sys/net/ipv4/ip_unprivileged_port_start
    exec unshare --user --map-user=1000 --map-group=1000 python3 tests/debian.py "$@"
' sh "$@" "$work/$suite.tar"
