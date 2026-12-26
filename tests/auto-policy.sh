#!/bin/sh
set -eu
# Exercise a temporary copy without host power, hardware or service access.
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
sed -e "s|^dir=.*|dir=$work|" -e "s|^rtc=.*|rtc=$work/rtc|" \
    -e "s|/run/barenas-storage.lock|$work/lock|" -e "s|/sys/block|$work/block|g" \
    -e "s|/usr/bin/|$work/|g" -e "s|/etc/killpower|$work/kill|" \
    -e 's/systemctl poweroff/record_action/' -e '/^main$/d' internal/power/auto.sh > "$work/script"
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
ps(){ echo "${PROC:-sleep}"; }
ss(){ echo ""; }
record_action(){ echo ok >"$work/record"; }
: >"$rtc"
(main)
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
(main)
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
touch "$work/upsc"
chmod +x "$work/upsc"
upsc(){
    if [ "$1" = -l ]; then echo fixture
    elif [ -s "$rtc" ]; then echo OB
    else echo OL; fi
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
rm "$work/upsc"
mkdir -p "$work/block/sda"
lsblk(){ echo "$TRAN"; }
smartctl(){
    echo "$*" >>"$work/probes"
    return 90
}
for TRAN in usb sas ""; do
    ready
    (main)
    grep -q 硬盘接口 "$work/reason"
    test ! -e "$work/probes"
done
TRAN=sata
ready
(main)
grep -Fxq -- "-d sat -n standby,90,91 -c /dev/sda" "$work/probes"
test -s "$work/record"
rm "$work/record"
for status in 91 127; do
    ready
    (smartctl(){ return "$status"; }; main)
    grep -q 硬盘状态未知 "$work/reason"
    test ! -e "$work/record"
done
rmdir "$work/block/sda"
mkdir "$work/block/nvme0n2"
ready
(main)
grep -Fxq -- "-d nvme -l selftest /dev/nvme0n2" "$work/probes"
grep -q NVMe自检状态未知 "$work/reason"
rmdir "$work/block/nvme0n2"
echo "PASS explicit SMART transport, standby, unsupported devices and missing tools"
touch "$work/docker"
chmod +x "$work/docker"
docker(){
    case "$1" in
        ps) echo "abc lscr.io/linuxserver/qbittorrent:latest fixture" ;;
        top) echo "qbittorrent-nox 123" ;;
        exec) cat >/dev/null; echo "$RESULT" ;;
    esac
}
PROC="qbittorrent-nox 123"
ready
(KEEP_SEEDING=0; RESULT=pending-move; main)
grep -q 未移至保存目录 "$work/reason"
test ! -e "$work/record"
for RESULT in moving checking downloading unknown no-key seeding; do
    ready
    (KEEP_SEEDING=1; main)
    test ! -e "$work/record"
    test ! -e "$work/since"
done
ready
(KEEP_SEEDING=0; main)
test -s "$work/record"
rm "$work/record"
ready
(PROC="qbittorrent-nox 987"; RESULT=idle; main)
test ! -e "$work/record"
grep -q 下载进程 "$work/reason"
echo "PASS download, move, check, optional seeding, unknown state, unmanaged instance"
echo "PASS midnight, maintenance, hold, RTC conflict, rollback, late UPS outage and simulated shutdown"
