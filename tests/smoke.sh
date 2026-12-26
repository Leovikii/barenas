#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
# Keep the test HTTP listener and its low-port permission inside a fresh network namespace.
exec unshare -Urn sh -ec '
  ip link set lo up
  ip addr add 192.0.2.10/32 dev lo
  echo 0 > /proc/sys/net/ipv4/ip_unprivileged_port_start
  exec unshare --user --map-user=1000 --map-group=1000 node tests/smoke.cjs
'
