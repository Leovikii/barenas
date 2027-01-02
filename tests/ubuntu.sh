#!/bin/sh
# Use an official Ubuntu Server amd64 cloud image. All writes go to a disposable overlay.
set -eu
image=$(realpath "$1")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp "$2" "$work/barenas.deb"
cp "$(dirname "$0")/../packaging/debian/barenas-install.sh" "$work/install.sh"
cd "$work"
cat >user-data <<'CLOUD'
#!/bin/bash
exec >/dev/ttyS0 2>&1
set -e
trap 'echo BARENAS_EXIT=$?; systemctl poweroff' EXIT
. /etc/os-release
echo CHECK_OS="$PRETTY_NAME"
mkdir -p /mnt/seed
mount -o ro /dev/sr0 /mnt/seed
cd /mnt/seed
export DEBIAN_FRONTEND=noninteractive
lsblk --version
sh install.sh barenas.deb "$(sha256sum barenas.deb|cut -d' ' -f1)"
systemctl is-active barenas
barenas version
python3 - <<'PY'
import http.cookiejar, json, platform, re, secrets, time
import urllib.request as u
o="http://127.0.0.1"
c=u.build_opener(u.HTTPCookieProcessor(http.cookiejar.CookieJar()))
def call(p,b=None):
 r=c.open(u.Request(o+"/api/v1/"+p,data=json.dumps(b).encode() if b else None,headers={"Content-Type":"application/json","Origin":o}),timeout=20)
 return json.loads(r.read() or b"null")
call("setup",{"username":"test","password":secrets.token_hex(16)})
os=platform.freedesktop_os_release()
assert call("overview")["os"] == os["PRETTY_NAME"]
assert call("components")["DockerRepository"] == "https://download.docker.com/linux/ubuntu "+os["VERSION_CODENAME"]
call("timezone",{"from":call("timezone")["Zone"],"to":"America/Los_Angeles"})
time.sleep(1)
stream=c.open(o+"/api/v1/logs?source=barenas&follow=1",timeout=20)
def batch():
 for raw in stream:
  if raw.startswith(b"data: "):return json.loads(raw[6:])["Lines"]
assert any(re.search(r"-0[78]:00 ",l) for l in batch())
s=call("timezone")
call("timezone",{"from":s["Zone"],"to":"Asia/Shanghai"})
assert call("timezone")["Zone"]=="Asia/Shanghai"
for _ in range(5):
 lines=batch()
 if any("+08:00" in l and "module=timezone" in l for l in lines):break
else:raise Exception("follow time")
stream.close()
history=call("logs?source=barenas")["Lines"]
assert any("module=timezone" in l for l in history)
assert all("+08:00" in l and not re.search(r"\d{4}/\d{2}/\d{2} \d\d:",l) for l in history)
print("FOLLOW_OK")
for p in ["maintenance","storage","docker","shares","power","ups"]:
 assert isinstance(call(p),(list,dict)),p
PY
echo keep >/srv/fixture
apt-get -y remove barenas
dpkg -i ./barenas.deb
barenas status
grep keep /srv/fixture
echo SMOKE_OK
CLOUD
echo 'instance-id: barenas-test' >meta-data
genisoimage -quiet -o seed.iso -volid cidata -joliet -rock user-data meta-data barenas.deb install.sh
qemu-img create -q -f qcow2 -F qcow2 -b "$image" test.qcow2 6G
timeout 600 qemu-system-x86_64 -m 1536 -smp 2 -display none -serial stdio -monitor none \
    -nic user,model=virtio-net-pci,restrict=on -no-reboot -drive file=test.qcow2,if=virtio -cdrom seed.iso >console 2>&1
if ! grep -q '^BARENAS_EXIT=0' console; then
    grep -A8 -E 'Traceback|Error:|^BARENAS_EXIT=' console || true
    exit 1
fi
grep -E '^CHECK_OS=|^FOLLOW_OK|^SMOKE_OK' console
