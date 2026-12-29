#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
if grep -rn 'PRE_RELEASE_[C]OMPAT' cmd internal web/src packaging templates tests; then
    echo "Remove pre-release compatibility code" >&2
    exit 1
else
    test "$?" -eq 1
fi
npm --prefix web run build
CGO_ENABLED=0 go build -trimpath -o build/barenas ./cmd/barenas
CGO_ENABLED=0 go build -trimpath -o build/barenas-helper ./cmd/barenas-helper
version=$(build/barenas version)

arch=$(dpkg --print-architecture)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
chmod 755 "$stage"
install -Dm755 build/barenas "$stage/usr/bin/barenas"
install -Dm644 packaging/debian/barenas.service "$stage/usr/lib/systemd/system/barenas.service"
install -Dm755 build/barenas-helper "$stage/usr/libexec/barenas-helper"
install -m644 packaging/debian/barenas-helper.socket packaging/debian/barenas-helper@.service "$stage/usr/lib/systemd/system/"
policy="$stage/usr/share/barenas"
mkdir -p "$policy"
cat internal/power/wake.sh internal/power/auto.sh >"$policy/auto.sh"
install -m644 internal/ups/protect.sh "$policy/"
install -Dm644 LICENSE "$stage/usr/share/doc/barenas/copyright"
cat >> "$stage/usr/share/doc/barenas/copyright" <<\EOF

OpenList icon (web/public/apps/openlist.svg)
Design by @ubnm, HD remaster by @meethuthu, conversion by @cxw620.
Source: https://github.com/OpenListTeam/Logo via homarr-labs/dashboard-icons
Distributed separately under CC BY-NC-SA 4.0, noncommercial use only.
https://creativecommons.org/licenses/by-nc-sa/4.0/
EOF
mkdir -p "$stage/usr/lib/sysusers.d" "$stage/DEBIAN"
echo 'u barenas - "BareNAS service" /var/lib/barenas' > "$stage/usr/lib/sysusers.d/barenas.conf"
install -m755 packaging/debian/postinst packaging/debian/prerm packaging/debian/postrm "$stage/DEBIAN/"
cat > "$stage/DEBIAN/control" <<EOF
Package: barenas
Version: $(printf '%s' "$version" | sed 's/-/~/')
Architecture: $arch
Maintainer: BareNAS developers <barenas@localhost>
Depends: systemd, init-system-helpers, util-linux
Description: Web interface for Debian NAS administration
EOF
dpkg-deb --root-owner-group --build "$stage" "build/barenas_${version}_${arch}.deb"
