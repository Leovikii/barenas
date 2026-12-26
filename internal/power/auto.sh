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
    if [ -x /usr/bin/upsc ]; then
        device=$(upsc -l 127.0.0.1) || block UPS状态未知
        [ "$(upsc "$device@127.0.0.1" ups.status)" = OL ] || block UPS非市电
    fi
}
cancel_alarm() {
    if [ "$(cat "$rtc")" = "$alarm" ]; then
        echo 0 >"$rtc" || echo RTC取消失败 >"$dir/reason"
    fi
}
# The key and the torrent list stay inside the container.
qbit() {
    docker exec -i --user 911:911 "$1" /usr/bin/python3 -IS - 2>/dev/null <<'PY'
import http.client, json, os, re

def activity(tasks):
    if not isinstance(tasks, list):
        return "unknown"
    states = {task["state"] for task in tasks}
    if "moving" in states:
        return "moving"
    if states & {"checkingDL", "checkingUP", "checkingResumeData", "allocating"}:
        return "checking"
    if states & {"downloading", "forcedDL", "metaDL", "forcedMetaDL", "queuedDL", "stalledDL"}:
        return "downloading"
    states -= {"stoppedDL", "stoppedUP", "pausedDL", "pausedUP"}
    if not states:
        return "idle"
    if states <= {"uploading", "forcedUP", "stalledUP", "queuedUP"}:
        # qBittorrent can seed from the cache after a failed cross-device move.
        for task in tasks:
            if task["state"] not in states:
                continue
            content, save = task.get("content_path"), task.get("save_path")
            if not content or not save:
                return "unknown"
            if content != save and not content.startswith(save.rstrip("/") + "/"):
                return "pending-move"
        return "seeding"
    return "unknown"

def probe():
    with open("/config/qBittorrent/qBittorrent.conf", encoding="utf-8") as f:
        key = re.search(r"(?m)^APIKey=([a-zA-Z0-9_-]{32})$", f.read(1048576))
    if not key:
        return "no-key"
    conn = http.client.HTTPConnection("127.0.0.1", int(os.getenv("WEBUI_PORT", "8080")), timeout=3)
    conn.request("GET", "/api/v2/torrents/info", headers={"Authorization": "Bearer " + key[1]})
    res = conn.getresponse()
    if res.status != 200:
        return "unknown"
    return activity(json.load(res))

print(probe())
PY
}
downloads() {
    pending=$(printf '%s\n' "$processes" | awk '$1 ~ /^qbittorrent/ {print $2}')
    if [ -x /usr/bin/docker ]; then
        containers=$(docker ps --format '{{.ID}} {{.Image}} {{.Names}}') || block 容器状态未知
        while read -r id image name; do
            case "$image" in
                lscr.io/linuxserver/qbittorrent:*)
                    procs=$(docker top "$id" -eo comm,pid) || block 下载状态未知
                    pid=$(printf '%s\n' "$procs" | awk '$1 == "qbittorrent-nox" {print $2}')
                    case "$pid" in ''|*[!0-9]*) block 下载状态未知 ;; esac
                    pending=$(printf '%s\n' "$pending" | awk -v pid="$pid" 'NF && $1 != pid')
                    result=$(qbit "$id") || block 下载状态未知
                    case "$result" in
                        idle) ;;
                        seeding) [ "${KEEP_SEEDING:-0}" = 0 ] || block qBittorrent正在做种 ;;
                        downloading) block qBittorrent正在下载 ;;
                        checking) block qBittorrent正在校验或分配空间 ;;
                        moving) block qBittorrent正在移动文件 ;;
                        pending-move) block qBittorrent文件未移至保存目录 ;;
                        no-key) block 请在qBittorrent中生成API密钥 ;;
                        *) block 下载状态未知 ;;
                    esac ;;
                *) if printf '%s\n' "$image $name" | grep -Eqi 'qbittorrent|transmission|aria2'; then block 下载状态未知; fi ;;
            esac
        done <<END
$containers
END
    fi
    [ -z "$pending" ] || block 下载进程运行中
}
check() {
    now=$(date +%H%M)
    window "$((1$now-10000))" || block 非关机时段
    [ ! -e "$dir/hold" ] || block 临时保持开机
    mains
    processes=$(ps -eo comm=,pid=) || block 进程状态未知
    for p in $processes; do
        case "$p" in
            sshd-session|sshd-auth|sshd:*) block SSH连接 ;;
            xfs_scrub*|fstrim|apt*|dpkg*|mkfs*|sfdisk|docker-compose|smartctl|rsync|mv) block 维护或传输中 ;;
            transmission*|aria2c) block 下载进程运行中 ;;
        esac
    done
    sockets=$(ss -Hnt state established) || block 连接状态未知
    if echo "$sockets" | grep -Eq ':(22|445|139)[[:space:]]'; then block SSH或共享连接; fi
    downloads
    for ip in $HOSTS; do
        ping -n -c 1 -W 2 "$ip" >/dev/null && block 指定设备在线
        [ "$?" = 1 ] || block 设备状态未知
    done
    for disk in /sys/block/sd* /sys/block/nvme*n[0-9]*; do
        [ -d "$disk" ] || continue
        name=${disk##*/}
        case "$name" in
            nvme*)
                info=$(LC_ALL=C smartctl -d nvme -l selftest "/dev/$name") || block NVMe自检状态未知
                echo "$info" | grep -qi "Self-test status: No self-test in progress" || block NVMe自检状态未知
                continue ;;
        esac
        [ "$(lsblk -dnro TRAN "/dev/$name")" = sata ] || block 硬盘接口未确认
        info=$(LC_ALL=C smartctl -d sat -n standby,90,91 -c "/dev/$name") || {
            [ "$?" = 90 ] && continue
            block 硬盘状态未知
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
