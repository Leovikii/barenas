#!/bin/sh
set -eu
check="$PWD/packaging/debian/check-compat.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
mkdir -p cmd internal web/src packaging templates tests
sh "$check" 1.0.0
printf '%s%s\n' PRE_RELEASE_ COMPAT > web/src/example.ts
for stage in alpha beta rc; do
    sh "$check" "1.0.0-$stage.1" 2>log
    grep -q 'web/src/example.ts:1:' log
    grep -q 'Warning:' log
done
if sh "$check" 1.0.0 2>log; then exit 1; fi
grep -q 'Release blocked:' log
rmdir tests
if sh "$check" 1.0.0-alpha.1 2>log; then exit 1; fi
echo "PASS pre-release warnings, stable gate and scan errors"
