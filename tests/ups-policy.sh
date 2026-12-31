#!/bin/sh
set -eu
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
sed "s|^state=.*|state=$dir/start|" internal/ups/protect.sh >"$dir/protect"
cd "$dir"
printf '#!/bin/sh\necho SSL >&2\ncat sample\nexit ${FAIL:-0}\n' >upsc
printf '#!/bin/sh\necho "$@" >>actions\n' >upsmon
chmod +x upsc upsmon
export PATH="$dir:/usr/bin:/bin" DEVICE=fixture DELAY=60 CHARGE=0 RUNTIME=0
if CHARGE=20 sh protect; then exit 1; fi
printf 'ups.status: OB\n' >sample
FAIL=1 sh protect 2>errors
grep -qx "upsc: failed" errors
test ! -f start
sh protect 2>errors
test ! -s errors
test -s start && test ! -e actions
for invalid in '' bad 08 99999999999999999999999; do
    printf '%s\n' "$invalid" >start
    sh protect
    test "$(cat start)" != "$invalid" && test ! -e actions || exit 1
done
: >start
sh protect
test -s start
printf 'ups.status: OL CHRG\n' >sample
sh protect
test ! -e start
for value in 'battery.charge: 20.9' 'battery.runtime: 119.0' 'battery.charge: 0'; do
    printf 'ups.status: OB\n%s\n' "$value" >sample
    case "$value" in
        battery.charge*) DELAY=0 CHARGE=20 sh protect ;;
        *) DELAY=0 RUNTIME=120 sh protect ;;
    esac
done
test "$(grep -cx -- '-c fsd' actions)" = 3
printf 'ups.status: OB OL\nbattery.charge: 0\n' >sample
sh protect
test "$(wc -l <actions)" = 3
echo 'ups.status: OB' >sample
echo 0 >start
DELAY=1 sh protect
test "$(wc -l <actions)" = 4
echo "PASS simulated threshold, delay, missing readings, restored power"
