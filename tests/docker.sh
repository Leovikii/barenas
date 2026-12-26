#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ "$#" != 4 ]; then
    echo "Usage: sh tests/docker.sh debian-nocloud.qcow2 previous.deb current.deb docker-debs" >&2
    exit 2
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/repo/partial"
for pkg in docker-ce docker-ce-cli containerd.io docker-compose-plugin; do
    test "$(dpkg-deb -f "$4/$pkg.deb" Package)" = "$pkg"
    cp "$4/$pkg.deb" "$work/repo/"
done
sh tests/guest-status.sh "$1" "$work"
(
    cd "$work/repo"
    apt-get -o Dir::State::status="$work/guest.status" -o Dir::Cache::archives="$PWD" --no-install-recommends --download-only -y install docker-registry ${VM_POOL:+mergerfs} ${VM_SSH:+openssh-server} ./*.deb
    dpkg-scanpackages . /dev/null >Packages
    tar cf "$work/docker.tar" ./*.deb Packages
)
unshare -Urn sh -ec '
    ip link set lo up
    echo 0 > /proc/sys/net/ipv4/ip_unprivileged_port_start
    exec unshare --user --map-user=1000 --map-group=1000 python3 tests/debian.py "$@"
' sh "$1" "$2" "$3" "$work/docker.tar"
