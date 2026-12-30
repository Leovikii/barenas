#!/bin/sh
set -eu
if grep -rn 'PRE_RELEASE_[C]OMPAT' cmd internal web/src packaging templates tests >&2; then
    if printf '%s\n' "$1" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+-(alpha|beta|rc)\.[0-9]+$'; then
        echo "Warning: remove pre-release compatibility code before stable release" >&2
    else
        echo "Release blocked: remove pre-release compatibility code" >&2
        exit 1
    fi
else
    test "$?" -eq 1
fi
