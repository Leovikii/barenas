#!/bin/sh
set -eu
# Use only an unpacked NUT suite, a private loopback listener and synthetic data.
base=${1:?path to unpacked NUT root}
work=$(mktemp -d)
export LD_LIBRARY_PATH="$base/usr/lib/$(dpkg-architecture -qDEB_HOST_MULTIARCH)"
export NUT_CONFPATH=$work NUT_STATEPATH=$work NUT_ALTPIDPATH=$work NUT_PIDPATH=$work
trap 'for p in ${server:-} ${driver:-}; do kill "$p" 2>/dev/null || :; done; wait; rm -rf "$work"' EXIT
printf '[fixture]\n driver = dummy-ups\n port = %s/data.dev\n' "$work" >"$work/ups.conf"
printf 'LISTEN 127.0.0.1 43493\n' >"$work/upsd.conf"
printf '[barenas-control]\n password = test-only\n instcmds = driver.reload\n' >"$work/upsd.users"
printf 'ups.status: OL\nbattery.charge: 98\nbattery.runtime: 1200\n' >"$work/data.dev"
"$base/usr/lib/nut/dummy-ups" -F -u "$(id -un)" -a fixture >"$work/driver.log" 2>&1 &
driver=$!
sleep 1
"$base/usr/lib/nut/upsd" -F -u "$(id -un)" >"$work/server.log" 2>&1 &
server=$!
for status in OL OB OL; do
    printf 'ups.status: %s\nbattery.charge: 98\nbattery.runtime: 1200\n' "$status" >"$work/tmp"
    mv "$work/tmp" "$work/data.dev"
    for i in $(seq 1 12); do
        sleep 1
        if "$base/usr/bin/upsc" fixture@127.0.0.1:43493 >"$work/state" 2>/dev/null && grep -qx "ups.status: $status" "$work/state"; then break; fi
    done
    grep -qx "ups.status: $status" "$work/state" || { cat "$work/driver.log" "$work/server.log"; exit 1; }
    grep -qx 'battery.charge: 98' "$work/state"
    echo "PASS NUT $status"
done
# dummy-ups has no battery or beeper. Verify the credential channel with a harmless driver reload.
printf 'test-only\n' | timeout 10 setsid "$base/usr/bin/upscmd" -u barenas-control -w -t 5 fixture@127.0.0.1:43493 driver.reload 2>&1 | grep 'SUCCESS$'
