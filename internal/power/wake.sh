#!/bin/sh
set -eu
next_wake() {
    epoch=$(date +%s) || return 1
    stamp=$(date -d "@$epoch" '+%F %u') || return 1
    today=${stamp% *}
    weekday=${stamp#* }
    for offset in 0 1 2 3 4 5 6 7; do
        dow=$(((weekday+offset-1)%7+1))
        case "$DAYS" in *"$dow"*) ;; *) continue ;; esac
        day=$(date -d "$today +$offset days" +%F) || return 1
        candidate=$(date -d "$day $WAKE" +%s) || return 1
        if [ "$candidate" -ge "$((epoch-epoch%60))" ]; then
            echo "$candidate"
            return 0
        fi
    done
    return 1
}
