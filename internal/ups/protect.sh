#!/bin/sh
set -eu
# Invoked by the root-owned timer. Elapsed time uses the current boot's monotonic clock.
state=/run/barenas-ups/onbattery
sample() {
    upsc "$DEVICE@127.0.0.1" | awk '
    /^ups.status: / {for(i=2;i<=NF;i++) flags[$i]=1}
    /^battery.charge: [0-9]+(\.[0-9]+)?$/ {charge=int($2)}
    /^battery.runtime: [0-9]+(\.[0-9]+)?$/ {runtime=int($2)}
    END {
        if (flags["OL"] && !flags["OB"]) print "online"
        else if (flags["OB"] && !flags["OL"] && !flags["FSD"] && !flags["OFF"])
            print "battery", charge=="" ? "-" : charge, runtime=="" ? "-" : runtime
    }'
}
check() {
    case "${1:-}" in
        online) rm -f "$state"; return 1 ;;
        battery) ;;
        *) return 1 ;;
    esac
    read -r uptime rest </proc/uptime
    now=${uptime%.*}
    if [ ! -f "$state" ]; then echo "$now" >"$state"; fi
    read -r start <"$state"
    [ "$DELAY" -gt 0 ] && [ "$((now-start))" -ge "$DELAY" ] && return 0
    [ "$CHARGE" -gt 0 ] && [ "$2" != - ] && [ "$2" -le "$CHARGE" ] && return 0
    [ "$RUNTIME" -gt 0 ] && [ "$3" != - ] && [ "$3" -le "$RUNTIME" ] && return 0
    return 1
}
if check $(sample) && check $(sample); then
    upsmon -c fsd
fi
