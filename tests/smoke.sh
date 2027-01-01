#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
# Keep the test HTTP listener and its low-port permission inside a fresh network namespace.
run_smoke() {
  unshare -Urn sh -ec '
  ip link set lo up
  ip addr add 192.0.2.10/32 dev lo
  echo 0 > /proc/sys/net/ipv4/ip_unprivileged_port_start
  exec unshare --user --map-user=1000 --map-group=1000 node tests/smoke.cjs
  '
}
run_smoke
if [ -z "${FILES_ONLY:-}" ]; then
  FILES_ONLY=1 run_smoke
fi
