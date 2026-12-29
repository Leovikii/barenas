#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -f "$work/check" "$work/calls"; rmdir "$work"' EXIT
{
    sed '/^verify_failed()/,$d' packaging/debian/barenas-install.sh
    cat <<'EOF'
barenas() {
    test "$1" = status
    echo called >> "$calls"
    echo "fixture output"
    return "${result:-0}"
}
ip() {
    printf '%s\n' '1: eth0 inet 192.0.2.2/24' '2: br0 inet 192.0.2.3/24' '3: docker0 inet 192.0.2.4/24' '4: veth123 inet 192.0.2.5/24' '5: br-abcde1234567 inet 192.0.2.6/24'
}
EOF
    sed '1,/^apt-get --no-remove install/d' packaging/debian/barenas-install.sh
} >"$work/check"
export calls="$work/calls" LC_ALL=C
unset NO_COLOR
esc=$(printf '\033')
output=$(sh "$work/check")
test "$(wc -l < "$calls")" = 1
test "$(printf '%s' "$output" | grep -c 'WebUI:')" = 2
case $output in *"$esc"*) exit 1;; esac
printf '%s' "$output" | grep -q 'http://192.0.2.2/'
printf '%s' "$output" | grep -q 'http://192.0.2.3/'
if output=$(result=1 sh "$work/check" 2>&1); then exit 1; fi
printf '%s' "$output" | grep -q 'journalctl -b -u barenas'
script -qec "sh $work/check" /dev/null | grep -q "$esc"
output=$(NO_COLOR='' script -qec "sh $work/check" /dev/null)
case $output in *"$esc"*) exit 1;; esac
echo "PASS single status call, addresses, errors, TTY, pipe and NO_COLOR"
