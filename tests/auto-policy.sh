#!/bin/sh
set -eu
# Exercise a temporary copy without host power, hardware or service access.
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
sed -e "s|^dir=.*|dir=$work|" -e "s|^rtc=.*|rtc=$work/rtc|" \
    -e "s|/run/barenas-storage.lock|$work/lock|" -e "s|/run/barenas|$work/queue|g" -e "s|/sys/block|$work/block|g" \
    -e "s|/usr/bin/|$work/|g" -e "s|/etc/killpower|$work/kill|" \
    -e 's/systemctl poweroff/record_action/' -e 's/systemctl is-active/nut_active/' -e '/^main$/d' internal/power/auto.sh > "$work/script"
! grep -q 'systemctl\|/sys/\|/run/' "$work/script" || exit 1
. ./internal/power/wake.sh
. "$work/script"
FROM=2300 UNTIL=500 IDLE=5 INTERVAL=5 WAKE=08:00 DAYS=1234567 HOSTS=
window 2330
window 100
! window 500 || exit 1
! window 1200 || exit 1
export TZ=UTC
epoch=$(date -d "2026-12-28 01:00" +%s)
date(){
    case "$1" in
        +%H%M) echo 0100 ;;
        +%s) echo "$epoch" ;;
        *) command date "$@" ;;
    esac
}
nut_active(){ [ "${NUT:-0}" = 1 ]; }
ps(){ echo "${PROC:-sleep}"; }
ss(){ echo ""; }
record_action(){ echo ok >"$work/record"; }
: >"$rtc"
mkdir "$work/queue"
(
    exec 7<"$work/queue"
    flock -s 7
    (main)
    grep -q 任务 "$work/reason"
)
(main) >"$work/log"
(main) >>"$work/log"
test "$(grep -cx "idle: waiting 5m" "$work/log")" = 1
test -s "$work/since"
(PROC=fstrim; main)
test ! -e "$work/since"
grep -q 维护 "$work/reason"
touch "$work/hold"
(main)
test ! -e "$work/since"
rm "$work/hold"
read -r up rest </proc/uptime
now=${up%.*}
echo "$((now-301)) $now" >"$work/since"
(main) >"$work/log"
grep -q "^poweroff: wake " "$work/log"
test -s "$work/record" && test -s "$rtc"
rm "$work/record"
echo "$((now-301)) $now" >"$work/since"
(main)
test ! -e "$work/record"
grep -q RTC "$work/reason"
ready() {
    : >"$rtc"
    echo "$((now-301)) $now" >"$work/since"
}
for when in 01:00 01:01 01:05; do
    ready
    (WAKE=$when; DAYS=1; main)
    grep -q 临近唤醒时间 "$work/reason"
    test ! -s "$rtc" && test ! -e "$work/record" && test ! -e "$work/since" || exit 1
done
ready
(WAKE=01:06; DAYS=1; main)
test "$(cat "$rtc")" = "$((epoch+360))"
test -s "$work/record"
rm "$work/record"
test "$(DAYS=1 WAKE=00:59 next_wake)" = "$(date -d '2027-01-04 00:59' +%s)"
test "$(DAYS=7 WAKE=12:00 next_wake)" = "$(date -d '2027-01-03 12:00' +%s)"
ready
(TZ=Europe/Berlin; epoch=$(date -d '2026-03-29 01:00' +%s); DAYS=7; WAKE=02:30; main)
grep -q 唤醒时间无效 "$work/reason"
test ! -s "$rtc" && test ! -e "$work/record" || exit 1
echo "PASS near alarm, week rollover, invalid DST time"
ready
(record_action(){ return 1; }; main)
grep -q 关机失败 "$work/reason"
test "$(cat "$rtc")" = 0
NUT=1
touch "$work/upsc"
chmod +x "$work/upsc"
upsc(){
    if [ "$1" = -l ]; then echo fixture
    elif [ -s "$rtc" ]; then echo OB
    else echo OL CHRG; fi
}
ready
(main)
grep -q UPS "$work/reason"
test "$(cat "$rtc")" = 0
test ! -e "$work/record"
ready
(mains(){ if [ -s "$rtc" ]; then echo 42 >"$rtc"; fi; }; main)
grep -q RTC校验失败 "$work/reason"
test "$(cat "$rtc")" = 42
test ! -e "$work/record"
NUT=0
rm "$work/upsc"
! grep -q "smartctl " "$work/script" || exit 1
test "$(PROC=smartctl; main)" = "blocked: 维护或传输中"
test -z "$(PROC=smartctl; main)"
test "$(ss(){ echo \":445 established\"; }; main)" = "blocked: SSH或共享连接"
ready
(HOSTS=192.168.0.2; ping(){ return 0; }; main)
grep -q 指定设备在线 "$work/reason"
ready
(PROC=qbittorrent-nox; main)
test -s "$work/record"
echo "PASS midnight, maintenance, hold, RTC conflict, rollback, late UPS outage and simulated shutdown"

( alarm=1; rtc="$work/missing"; cancel_alarm ) 2>"$work/err"
grep -q "cancel_alarm: failed" "$work/err"
( NUT=1; upsc(){ echo "Init SSL without certificate database" >&2; echo OL; }; mains ) 2>"$work/err"
test ! -s "$work/err"
