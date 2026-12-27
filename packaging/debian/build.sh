#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
npm --prefix web run build
CGO_ENABLED=0 go build -trimpath -o build/barenas ./cmd/barenas
CGO_ENABLED=0 go build -trimpath -o build/barenas-helper ./cmd/barenas-helper
version=$(build/barenas version | sed 's/-/~/')
case "$version" in
    *~*) ;;
    *)
        if grep -rn 'PRE_RELEASE_[C]OMPAT' cmd internal web/src packaging templates; then
            echo "Remove pre-release compatibility code before stable packaging" >&2
            exit 1
        else
            test "$?" -eq 1
        fi ;;
esac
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
mkdir -p "$stage/usr/lib/sysusers.d" "$stage/DEBIAN"
echo 'u barenas - "BareNAS service" /var/lib/barenas' > "$stage/usr/lib/sysusers.d/barenas.conf"
install -m755 packaging/debian/postinst packaging/debian/prerm packaging/debian/postrm "$stage/DEBIAN/"
cat > "$stage/DEBIAN/control" <<EOF
Package: barenas
Version: $version
Architecture: $arch
Maintainer: BareNAS developers <barenas@localhost>
Depends: systemd, init-system-helpers, util-linux
Description: Web interface for Debian NAS administration
EOF
dpkg-deb --root-owner-group --build "$stage" build/
