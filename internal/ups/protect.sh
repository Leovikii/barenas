#!/bin/sh
set -eu
# Invoked by the root-owned timer. Elapsed time uses the current boot's monotonic clock.
state=/run/barenas-ups/onbattery
case "$DELAY:$CHARGE:$RUNTIME" in
    *[!0-9:]*) exit 1 ;;
    0:0:0) exit 1 ;;
    0:0:*) mode=runtime ;;
    0:*:0) mode=charge ;;
    *:0:0) mode=delay ;;
    *) exit 1 ;;
esac
sample() {
    readings=$(upsc "$DEVICE@127.0.0.1" 2>/dev/null) || { echo "upsc: failed" >&2; return 1; }
    printf '%s\n' "$readings" | awk '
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
    case "$mode" in
        charge) [ "$2" != - ] && [ "$2" -le "$CHARGE" ] ;;
        runtime) [ "$3" != - ] && [ "$3" -le "$RUNTIME" ] ;;
        delay)
            read -r uptime rest </proc/uptime
            now=${uptime%.*}
            start=
            if [ -f "$state" ]; then read -r start <"$state" || start=; fi
            case "$start" in ''|*[!0-9]*|0?*) start= ;; esac
            if [ -z "$start" ] || ! [ "$start" -le "$now" ] 2>/dev/null; then
                echo "$now" >"$state" || exit 1
                return 1
            fi
            [ "$((now-start))" -ge "$DELAY" ] ;;
    esac
}
if check $(sample) && check $(sample); then
    upsmon -c fsd
fi
