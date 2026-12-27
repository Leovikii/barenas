#!/bin/sh
set -eu
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
sed "s|^state=.*|state=$dir/start|" internal/ups/protect.sh >"$dir/protect"
cd "$dir"
printf '#!/bin/sh\ncat sample\n' >upsc
printf '#!/bin/sh\necho "$@" >>actions\n' >upsmon
chmod +x upsc upsmon
export PATH="$dir:/usr/bin:/bin" DEVICE=fixture DELAY=60 CHARGE=20 RUNTIME=120
printf 'ups.status: OB\n' >sample
sh protect
test -s start && test ! -e actions
printf 'ups.status: OL CHRG\n' >sample
sh protect
test ! -e start
for value in 'battery.charge: 20.9' 'battery.runtime: 119.0' 'battery.charge: 0'; do
    printf 'ups.status: OB\n%s\n' "$value" >sample
    sh protect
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
