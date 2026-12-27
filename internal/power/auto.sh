#!/bin/sh
set -eu
dir=/run/barenas-auto
rtc=/sys/class/rtc/rtc0/wakealarm
block() {
    rm -f "$dir/since"
    echo "$1" >"$dir/reason"
    exit 0
}
window() {
    if [ "$FROM" -lt "$UNTIL" ]; then
        [ "$1" -ge "$FROM" ] && [ "$1" -lt "$UNTIL" ]
    else
        [ "$1" -ge "$FROM" ] || [ "$1" -lt "$UNTIL" ]
    fi
}
mains() {
    [ ! -e /etc/killpower ] || block UPS紧急保护
    if systemctl is-active --quiet nut-server.service nut-monitor.service; then
        device=$(upsc -l 127.0.0.1) || block UPS状态未知
        status=$(upsc "$device@127.0.0.1" ups.status) || block UPS状态未知
        case " $status " in *" OB "*) block UPS非市电 ;; *" OL "*) ;; *) block UPS非市电 ;; esac
    fi
}
cancel_alarm() {
    if [ "$(cat "$rtc")" = "$alarm" ]; then
        echo 0 >"$rtc" || echo RTC取消失败 >"$dir/reason"
    fi
}
check() {
    now=$(date +%H%M)
    window "$((1$now-10000))" || block 非关机时段
    [ ! -e "$dir/hold" ] || block 临时保持开机
    mains
    processes=$(ps -eo comm=) || block 进程状态未知
    for p in $processes; do
        case "$p" in
            sshd-session|sshd-auth|sshd:*) block SSH连接 ;;
            xfs_scrub*|fstrim|apt*|dpkg*|mkfs*|sfdisk|docker-compose|smartctl|rsync|mv) block 维护或传输中 ;;

        esac
    done
    sockets=$(ss -Hnt state established) || block 连接状态未知
    if echo "$sockets" | grep -Eq ':(22|445|139)[[:space:]]'; then block SSH或共享连接; fi

    for ip in $HOSTS; do
        ping -n -c 1 -W 2 "$ip" >/dev/null && block 指定设备在线
        [ "$?" = 1 ] || block 设备状态未知
    done
    for disk in /sys/block/sd* /sys/block/nvme*n[0-9]*; do
        [ -d "$disk" ] || continue
        name=${disk##*/}
        case "$name" in
            nvme*)
                info=$(LC_ALL=C smartctl -d nvme -l selftest "/dev/$name") || [ "$(($? & 7))" = 0 ] || block NVMe自检状态未知
                echo "$info" | grep -qi "Self-test status: No self-test in progress" || block NVMe自检状态未知
                continue ;;
        esac
        case "$(lsblk -dnro TRAN "/dev/$name")" in sata) ;; usb) continue ;; *) block 硬盘接口未确认 ;; esac
        info=$(LC_ALL=C smartctl -d sat -n standby,90,91 -c "/dev/$name") || {
            rc=$?
            [ "$rc" = 90 ] && continue
            [ "$((rc & 7))" = 0 ] || block 硬盘状态未知
        }
        echo "$info" | grep -qi 'Self-test execution status:' || block 自检状态未知
        if echo "$info" | grep -qi 'in progress'; then block 自检运行中; fi
    done
}
main() {
    exec 9>/run/barenas-storage.lock
    flock -n 9 || block 存储或服务操作中
    check
    read -r uptime rest </proc/uptime
    now=${uptime%.*}
    start=$now
    if [ -s "$dir/since" ]; then
        read -r first last <"$dir/since"
        if [ "$((now-last))" -le "$((INTERVAL*60+30))" ]; then start=$first; fi
    fi
    echo "$start $now" >"$dir/since"
    [ "$((now-start))" -ge "$((IDLE*60))" ] || { echo 等待连续空闲 >"$dir/reason"; exit 0; }
    [ -w "$rtc" ] && current=$(cat "$rtc") && [ -z "$current" ] || block RTC不可用或已占用
    alarm=$(next_wake) || block 唤醒时间无效
    check
    current=$(cat "$rtc") && [ -z "$current" ] || block RTC已占用
    epoch=$(date +%s) || block 系统时间未知
    [ "$alarm" -gt "$((epoch+300))" ] || block 临近唤醒时间
    echo "$alarm" >"$rtc" || block RTC写入失败
    trap cancel_alarm EXIT
    trap 'exit 1' HUP INT TERM
    mains
    [ ! -e "$dir/hold" ] || block 临时保持开机
    [ "$(cat "$rtc")" = "$alarm" ] || block RTC校验失败
    rm -f "$dir/since"
    systemctl poweroff || block 关机失败
    trap - EXIT HUP INT TERM
}
main
