#!/bin/sh
set -eu
dir=/run/barenas-auto
rtc=/sys/class/rtc/rtc0/wakealarm
block() {
    rm -f "$dir/since"
    if [ ! -s "$dir/reason" ] || [ "$(cat "$dir/reason")" != "$1" ]; then
        echo "$1" >"$dir/reason"
        echo "blocked: $1"
    fi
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
        device=$(upsc -l 127.0.0.1 2>/dev/null) || block UPS状态未知
        status=$(upsc "$device@127.0.0.1" ups.status 2>/dev/null) || block UPS状态未知
        case " $status " in *" OB "*) block UPS非市电 ;; *" OL "*) ;; *) block UPS非市电 ;; esac
    fi
}
cancel_alarm() {
    if current=$(cat "$rtc"); then
        [ "$current" = "$alarm" ] || return 0
        echo 0 >"$rtc" && return 0
    fi
    echo "cancel_alarm: failed" >&2
    echo RTC取消失败 >"$dir/reason"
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
}
main() {
    if [ -d /run/barenas ]; then
        exec 8</run/barenas
        flock -n 8 || block 任务执行或等待中
    fi
    exec 9>/run/barenas-storage.lock
    flock -n 9 || block 存储或服务操作中
    check
    read -r uptime rest </proc/uptime
    now=${uptime%.*}
    start=
    if [ -s "$dir/since" ]; then
        read -r first last <"$dir/since"
        if [ "$((now-last))" -le "$((INTERVAL*60+30))" ]; then start=$first; fi
    fi
    if [ -z "$start" ]; then
        start=$now
        echo "idle: waiting ${IDLE}m"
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
    echo "poweroff: wake $(date -d "@$alarm" "+%F %H:%M")"
    systemctl poweroff || block 关机失败
    trap - EXIT HUP INT TERM
}
main
