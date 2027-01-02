"""Exercise the local package in a disposable Debian nocloud VM with isolated networking."""
import os
from pathlib import Path
import secrets
import socket
import select
import subprocess
import sys
import time
import tempfile
import tarfile
import re
import json

image, previous, package, *deps = map(Path, sys.argv[1:])
samba_only = len(deps) == 1 and deps[0].name == "samba.tar"
ups_only = len(deps) == 1 and deps[0].name == "ups.tar"
docker_only = len(deps) == 1 and deps[0].name == "docker.tar"
faults = len(deps)==1 and deps[0].name=="storage.tar" and os.environ.get("VM_FAULTS")
sata = len(deps)==1 and deps[0].name=="storage.tar" and os.environ.get("VM_SATA")
presets = os.environ.get("VM_PRESETS") if docker_only else None
remote = docker_only and not presets and os.environ.get("VM_SSH")
update = os.environ.get("VM_UPDATE")
assert image.is_file() and package.is_file()
payload = tempfile.NamedTemporaryFile()
first_size = payload.write(previous.read_bytes())
second_size = payload.write(package.read_bytes())
payload.write(bytes(-payload.tell() % 512))
payload.flush()
args = [
    "qemu-system-x86_64", "-accel", "kvm" if os.access("/dev/kvm", os.R_OK | os.W_OK) else "tcg",
    "-debugcon", "file:build/bios.log", "-global", "isa-debugcon.iobase=0x402",
    "-m", "1024", "-display", "none", "-serial", "stdio", "-monitor", "none",
    "-nic", "user,model=virtio-net-pci,restrict=on,hostfwd=tcp:127.0.0.1:80-:80" if deps else "none",
    "-drive", f"file={image},format=qcow2,if=none,id=osdisk,snapshot=on",
    "-device", "virtio-blk-pci,drive=osdisk,bootindex=1",
    "-drive", f"file={payload.name},format=raw,if=virtio,readonly=on",
]
power_api = os.environ.get("VM_POWER") and not deps and not update
usb_test = ups_only and os.environ.get("VM_USB")
if usb_test:
    args += ["-device", "qemu-xhci", "-device", "usb-tablet"]
if update or power_api:
    if deps or socket.if_nameindex() != [(1, "lo")]:
        raise RuntimeError("Run network tests in a loopback-only namespace without extra disks")
    args[args.index("-nic")+1] = "user,model=virtio-net-pci,restrict=on,hostfwd=tcp:127.0.0.1:80-:80"
if deps:
    if socket.if_nameindex() != [(1,"lo")]:
        raise RuntimeError("Run storage tests inside an isolated network namespace")
    bundle = tempfile.NamedTemporaryFile()
    with tarfile.open(fileobj=bundle, mode="w") as archive:
        for f in deps:
            archive.add(f, arcname=f.name)
    bundle.flush()
    args += ["-drive", f"file={bundle.name},format=raw,if=virtio,readonly=on", "-device", "virtio-scsi-pci,id=scsi"]
    disks = [tempfile.NamedTemporaryFile() for _ in range(6 if faults else 2)]
    for i, disk in enumerate(disks):
        disk.truncate(768 << 20)
        args += ["-drive", f"file={disk.name},if=none,format=raw,id=empty{i}",
                 "-device", f"scsi-hd,drive=empty{i},bus=scsi.0,wwn=0x500000000000000{i+1}"]
if os.environ.get("VM_NVME") and len(deps)==1 and deps[0].name=="storage.tar":
    nvme=[]
    for i, warning in enumerate((0,4)):
        disk=tempfile.NamedTemporaryFile()
        nvme.append(disk)
        disk.truncate(128 << 20)
        args += ["-drive", f"file={disk.name},if=none,format=raw,id=flash{i}",
                 "-device",f"nvme,id=ctrl{i},serial=fixture{i},smart_critical_warning={warning}",
                 "-device",f"nvme-ns,bus=ctrl{i},drive=flash{i},nsid=1,eui64=0x500000000000010{i}"]
if sata:
    ahci = tempfile.NamedTemporaryFile()
    ahci.truncate(768 << 20)
    args += ["-drive",f"file={ahci.name},if=none,format=raw,id=rotating",
             "-device","ich9-ahci,id=ahci",
             "-device","ide-hd,drive=rotating,bus=ahci.0,rotation_rate=5400,serial=fixtureSATA,wwn=0x5000000000000200"]
if remote:
    args[args.index("-nic")+1] += ",hostfwd=tcp:127.0.0.1:2222-:22,hostfwd=tcp:127.0.0.1:18080-:18080"
if presets:
    # The outer network namespace has only loopback, for the local web seed.
    args[args.index("-nic")+1] = "user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:80-:80,hostfwd=tcp:127.0.0.1:8080-:8080,hostfwd=tcp:127.0.0.1:9898-:9898"
    for port in (36881,36882):
        for proto in ("tcp","udp"):
            args[args.index("-nic")+1] += f",hostfwd={proto}:127.0.0.1:{port}-:{port}"
    args[args.index("-m")+1] = "3072"
    # HotSpot in the PeerBanHelper image intermittently segfaults under multi-vCPU TCG.
    args += ["-cpu","host" if "kvm" in args else "max","-smp","2" if "kvm" in args else "1"]
    for app in ("qbittorrent","openlist","peerbanhelper","dockge"):
        args += ["-drive",f"file={Path(presets) / (app+'.tar')},format=raw,if=virtio,readonly=on"]
    extra=tempfile.NamedTemporaryFile()
    extra.truncate(6 << 30)
    args += ["-drive",f"file={extra.name},format=raw,if=virtio"]
    layer=Path(presets)/"vuetorrent.tar.gz"
    mod=tempfile.NamedTemporaryFile()
    mod.write(layer.read_bytes())
    mod.truncate((layer.stat().st_size+511)//512*512)
    mod.flush()
    args += ["-drive",f"file={mod.name},format=raw,if=virtio,readonly=on"]
with subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as vm:
    def wait(marker, silent=False):
        deadline = time.monotonic() + (720 if presets and marker in (b"loaded-ok", b"qbittorrent-ok", b"openlist-ok", b"peerbanhelper-ok", b"apps-ok") else 150)
        data = b""
        while marker not in data:
            if time.monotonic() >= deadline:
                raise TimeoutError(data[-600:])
            if select.select([vm.stdout], [], [], 1)[0]:
                chunk = os.read(vm.stdout.fileno(), 8192)
                if not chunk:
                    raise RuntimeError(data[-600:])
                data = data[-8192:] + chunk
                if not silent:
                    sys.stdout.buffer.write(chunk)
                    sys.stdout.buffer.flush()
                if marker.endswith(b"-ok") and b"localhost login:" in data:
                    raise RuntimeError("guest command failed")

        return data

    def send(command):
        vm.stdin.write((command+"\n").encode())
        vm.stdin.flush()

    def login():
        wait(b"login:")
        send("root")
        wait(b"Password:")
        time.sleep(0.5)
        send(password)
        wait(b"# ")
        send("stty -echo")
        wait(b"# ")
        send("set -e; export SYSTEMD_PAGER=cat")

    def reboot():
        send("sync; systemctl reboot")
        login()
        send("systemctl is-system-running --wait || test $(systemctl is-system-running) = degraded")

    def network():
        send("""iface=$(basename "$(dirname /sys/class/net/*/device)"); ip link set "$iface" up; ip addr replace 10.0.2.15/24 dev "$iface" """)

    def independent():
        reboot()
        network()
        send("test ! -e /usr/bin/barenas; test ! -S /run/barenas/api.sock; mountpoint /srv/data1")

    try:
        wait(b"Press any key")
        send("")
        wait(b"timezone name")
        send("Etc/UTC")
        wait(b"new root password")
        password = secrets.token_hex(16)
        time.sleep(0.5)
        send(password)
        wait(b"again")
        time.sleep(0.5)
        send(password)
        login()
        send(f"head -c {first_size} /dev/vdb > /tmp/barenas.deb")
        send(f"tail -c +{first_size+1} /dev/vdb | head -c {second_size} > /tmp/next.deb")
        if not deps:
            send("umask 0002; dpkg -i /tmp/barenas.deb; umask 0022; test $(stat -c %a /opt/docker) = 755; chmod 700 /opt/docker")
        else:
            send("dpkg -i /tmp/barenas.deb")
        send("systemctl is-enabled barenas; systemctl is-active barenas")
        send("for i in $(seq 1 30); do test -S /run/barenas/api.sock && break; sleep 0.2; done; barenas status")
        send("! runuser -u nobody -- barenas status || exit 1")
        send("echo first-install-ok")
        wait(b"first-install-ok")
        if update or ups_only:
            import base64
            script = base64.b64encode(Path("packaging/debian/barenas-install.sh").read_bytes()).decode()
            for offset in range(0, len(script), 2048):
                send(f"echo {script[offset:offset+2048]} | base64 -d >>/tmp/barenas-install.sh")
            send("""echo 'APT::Get::Assume-Yes "true";' >/tmp/apt.conf; installer() { DEBIAN_FRONTEND=noninteractive APT_CONFIG=/tmp/apt.conf sh /tmp/barenas-install.sh "$@"; }""")
        if update:
            network()
            # The test trust root and HTTPS fixture live only inside this disposable guest.
            send("cd /tmp; echo '127.0.0.1 api.github.com github.com' >> /etc/hosts")
            send("units=/etc/systemd/system; auto=$units/barenas-auto.service; ups=$units/barenas-ups.service")
            send("""printf '%s\\n' '[Service]' ExecStart=/bin/true SyslogIdentifier=custom >$auto; ln -s /dev/null $ups; sha256sum $auto >custom; systemctl daemon-reload""")
            send("openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 -subj /CN=fixture -addext 'subjectAltName=DNS:api.github.com,DNS:github.com' -keyout fixture.key -out fixture.crt")
            send("cat fixture.crt >>/etc/ssl/certs/ca-certificates.crt")
            send(r"""v=$(dpkg-deb -f next.deb Version); tag=${v/\~/-}; pkg=barenas_${tag}_amd64.deb; base=Leovikii/barenas/releases; assets=$base/download/$tag; mkdir -p $assets repos/$base/tags""")
            send("mv next.deb $assets/$pkg; (cd $assets; sha256sum $pkg > SHA256SUMS)")
            send("""printf '{"tag_name":"%s","draft":false,"prerelease":true,"assets":[{"name":"%s"},{"name":"SHA256SUMS"}]}' "$tag" "$pkg" >repos/$base/tags/$tag; printf '[%s]' "$(cat repos/$base/tags/$tag)" >repos/$base/index.html""")
            # Keep the reconnect check in flight when the browser reloads.
            send("""python3 -c 'import http.server as h,ssl,time
class Slow(h.SimpleHTTPRequestHandler):
    def do_GET(self):
        time.sleep(0.4)
        super().do_GET()
s=h.ThreadingHTTPServer(("127.0.0.1",443),Slow)
c=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
c.load_cert_chain("fixture.crt","fixture.key")
s.socket=c.wrap_socket(s.socket,server_side=True)
s.serve_forever()' >/tmp/fixture.log 2>&1 &""")
            send("sleep 1; systemctl restart barenas; echo release-ready-ok")
            wait(b"release-ready-ok")
            send("oldpid=$(systemctl show barenas -p MainPID --value); test \"$oldpid\" -gt 0")
            try:
                subprocess.run(["node", "tests/update.cjs"], check=True, timeout=240)
            finally:
                send("cat /tmp/fixture.log; journalctl -u barenas-apt.service -n 15; echo update-log-ok")
                wait(b"update-log-ok")
            send("""test "$(barenas version)" = "$tag"; test "$(dpkg-query -W -f='${Version}' barenas)" = "$v"; grep -q '"Error":""' /run/barenas-update.json; echo self-update-ok""")
            wait(b"self-update-ok")
            send("""test "$(systemctl show barenas -p MainPID --value)" != "$oldpid"; journalctl -b -u barenas -o cat >/tmp/update-service; if grep -E 'context deadline exceeded|Main process exited|Failed with result' /tmp/update-service; then exit 1; fi; echo clean-stop-ok""")
            wait(b"clean-stop-ok")
            send('sha256sum -c custom; test "$(readlink "$ups")" = /dev/null; echo custom-units-ok')
            wait(b"custom-units-ok")
            send("echo 2 | LANG=C sh barenas-install.sh | grep 'Same or newer version installed'; echo same-version-ok")
            wait(b"same-version-ok")
            send("sha256sum /var/lib/barenas/account.json /var/lib/barenas/update.json >state; echo 3 | installer; test ! -e /usr/bin/barenas; sha256sum -c state; echo menu-remove-ok")
            wait(b"menu-remove-ok")
            send("if echo 1 | LANG=C sh barenas-install.sh >out 2>&1; then exit 1; fi; grep 'No stable release' out; test ! -e /usr/bin/barenas")
            # Both choices must prefer a final release over the same version's alpha.
            send("""stable=${tag%-*}; mkdir -p $base/download/$stable; echo invalid >$base/download/$stable/SHA256SUMS""")
            send("""sed "s/$tag/$stable/g;s/true/false/" repos/$base/tags/$tag >stable.json; printf '[%s,%s]' "$(cat stable.json)" "$(cat repos/$base/tags/$tag)" >repos/$base/index.html""")
            send("""for choice in 1 2; do if echo $choice | LANG=zh_CN.UTF-8 sh barenas-install.sh >out 2>&1; then exit 1; fi; grep -F "BareNAS $stable (amd64)" out; grep '安装包校验失败' out; test ! -e /usr/bin/barenas; done; echo stable-first-ok""")
            wait(b"stable-first-ok")
            # Exercise a real stable artifact alongside a newer prerelease.
            if "~" not in subprocess.check_output(["dpkg-deb", "-f", previous, "Version"], text=True):
                send("""release=$(dpkg-deb -f barenas.deb Version); dir=$base/download/$release; mkdir -p "$dir"; cp barenas.deb "$dir/barenas_${release}_amd64.deb"; (cd "$dir"; sha256sum *.deb >SHA256SUMS)""")
                send("""sed "s/$stable/$release/g" stable.json >current.json; printf '[%s,%s]' "$(cat current.json)" "$(cat repos/$base/tags/$tag)" >repos/$base/index.html; echo 1 | installer; test "$(barenas version)" = "$release"; sha256sum -c state; echo stable-install-ok""")
                wait(b"stable-install-ok")
            send("""printf '[%s]' "$(cat repos/$base/tags/$tag)" >repos/$base/index.html; echo 2 | installer; test "$(barenas version)" = "$tag"; sha256sum -c state; echo menu-install-ok""")
            wait(b"menu-install-ok")
            sys.exit(0)
        send("sha256sum /var/lib/barenas/*.json > /tmp/state")
        if ups_only:
            send("if sh /tmp/barenas-install.sh /tmp/next.deb wrong; then exit 1; fi; echo digest-rejected-ok")
            wait(b"digest-rejected-ok")
            send("""installer /tmp/next.deb "$(sha256sum /tmp/next.deb | cut -d' ' -f1)" </dev/null; echo bootstrap-ok""")
            wait(b"bootstrap-ok")
        else:
            send("dpkg -i /tmp/next.deb; systemctl is-active barenas; barenas version")
        send("for i in $(seq 1 30); do test -S /run/barenas/api.sock && break; sleep 0.2; done; barenas status")
        send("systemctl is-active barenas-helper.socket")
        send("test $(stat -c %a /run/barenas-helper.sock) = 600")
        send("""perl -MIO::Socket::UNIX -e '$s=IO::Socket::UNIX->new(Peer=>"/run/barenas-helper.sock") or die; print $s q({"action":"erase","name":"no-disk","wwn":"fixture"}); $r=<$s>; die unless $r =~ /state/; print $r'""")
        if not deps:
            send("test $(stat -c %a /opt/docker) = 700; echo docker-permissions-ok")
            wait(b"docker-permissions-ok")
            # No NIC. A locked installer must refuse before launching the task.
            request = """perl -MIO::Socket::UNIX -e '$s=IO::Socket::UNIX->new(Peer=>"/run/barenas-helper.sock") or die; print $s q({"SelfUpdate":"99.0.0"}); $r=<$s>; die unless $r =~ /"error":"[^"]+"/; print $r'"""
            send("sha256sum /usr/bin/barenas >/tmp/binary; flock /run/barenas-storage.lock " + request)
            send("test ! -e /run/barenas-update.json; " + request)
            send("""grep -q '"Version":"99.0.0"' /run/barenas-update.json; sha256sum -c /tmp/binary; systemctl is-active barenas; echo update-refused-ok""")
            wait(b"update-refused-ok")
            send("""systemctl stop barenas; perl -MIO::Socket::INET -e 'my $s=IO::Socket::INET->new(LocalAddr=>"127.0.0.1",LocalPort=>80,Listen=>1) or die; print "busy\\n"; sleep 90' & owner=$!""")
            send("""for i in $(seq 1 30); do grep -q '0100007F:0050 ' /proc/net/tcp && break; sleep 0.2; done; grep -q '0100007F:0050 ' /proc/net/tcp""")
            send("""if systemctl start barenas; then exit 1; fi; ! barenas status || exit 1; sha256sum -c /tmp/state""")
            send("""kill "$owner"; wait "$owner" || :; systemctl restart barenas; barenas status; echo port-recovered-ok""")
            wait(b"port-recovered-ok")
        if deps:
            send("mkdir /opt/smb-repo; tar xf /dev/vdc -C /tmp; tar xf /tmp/"+deps[0].name+" -C /opt/smb-repo")
            send("""echo 'Dir::Etc::sourcelist "/opt/smb.list"; Dir::Etc::sourceparts "-";' >/etc/apt/apt.conf.d/99vm""")
            send("echo 'deb [trusted=yes] file:/opt/smb-repo ./' >/opt/smb.list")
            network()
        if samba_only or docker_only or ups_only:
            send("""dev=/dev/disk/by-id/wwn-0x5000000000000001; test "$(lsblk -dn -o WWN "$dev")" = 0x5000000000000001; mkfs.ext4 -q "$dev"; udevadm settle""")
            send("""mkdir /srv/data1; echo UUID=$(blkid -s UUID -o value "$dev") /srv/data1 ext4 defaults,nofail,nodev,nosuid 0 0 >>/etc/fstab; systemctl daemon-reload; systemctl start srv-data1.mount""")
            send("echo samba-ready-ok")
            wait(b"samba-ready-ok")
            passwd = secrets.token_hex(16)
            def ui(phase):
                try:
                    subprocess.run(["node","tests/ups.cjs" if ups_only else "tests/docker.cjs" if docker_only else "tests/samba.cjs",phase], input=json.dumps(passwd).encode(),check=True,timeout=380)
                except subprocess.SubprocessError:
                    send("set +e; ss -Hlnte --cgroup; docker ps -a; tail -16 /var/log/apt/term.log; journalctl -b -n 40; echo diagnose-ok" if docker_only or ups_only else "systemctl is-active smbd; pdbedit -L; testparm -s 2>&1 | tail -30; tail -16 /var/log/apt/term.log; journalctl --no-pager -b -n 30; echo diagnose-ok")
                    wait(b"diagnose-ok")
                    raise
            if presets:
                send("""dev=/dev/disk/by-id/wwn-0x5000000000000002; test "$(lsblk -dn -o WWN "$dev")" = 0x5000000000000002; mkfs.ext4 -q "$dev"; udevadm settle""")
                send("""mkdir /srv/data2; echo UUID=$(blkid -s UUID -o value "$dev") /srv/data2 ext4 defaults,nofail,nodev,nosuid 0 0 >>/etc/fstab; systemctl daemon-reload; systemctl start srv-data2.mount; mountpoint /srv/data2""")
                send("test $(blockdev --getsize64 /dev/vdh) = 6442450944; mkfs.ext4 -q /dev/vdh; mkdir /var/lib/containerd; echo UUID=$(blkid -s UUID -o value /dev/vdh) /var/lib/containerd ext4 defaults 0 0 >>/etc/fstab; systemctl daemon-reload; mount /var/lib/containerd; echo images-ready-ok")
                wait(b"images-ready-ok")
            if samba_only and os.environ.get("VM_FILES"):
                from guest_api import connect
                api,guest=connect(send,wait,passwd,"files",setup=True)
                guest('dev=/dev/disk/by-id/wwn-0x5000000000000002; test "$(lsblk -dn -o WWN "$dev")" = 0x5000000000000002; mkfs.ext4 -q "$dev"; udevadm settle')
                guest("mkdir /srv/data2; echo UUID=$(blkid -s UUID -o value $dev) /srv/data2 ext4 defaults,nofail,nodev,nosuid 0 0 >>/etc/fstab; systemctl daemon-reload; systemctl start srv-data2.mount")
                from files import verify
                verify(api,guest,ui)
                sys.exit(0)
            if samba_only:
                send("useradd -m -s /bin/bash writer; getent passwd writer >/root/writer-entry")
            if presets:
                send("for path in /srv/data1 /srv/data2; do chgrp users $path; chmod 2775 $path; done")
                if not os.environ.get("VM_POOL"):
                    send("mkdir /srv/data1/Anime; chmod 2755 /srv/data1/Anime")
            if usb_test:
                from guest_api import connect
                api,guest=connect(send,wait,passwd,"ups",setup=True)
                packages=["nut-client","nut-server"]
                if usb_test=="batch":
                    packages.append("hd-idle")
                api(dict(Packages=packages,DockerSource=False),"components")
                # A virtual tablet exercises real sysfs and udev. Only the scanner identification is simulated.
                guest(r"""dev=$(dirname "$(grep -l '^0001$' /sys/bus/usb/devices/*/idProduct | grep -v '/usb[0-9]' | head -1)"); test "$(cat "$dev/idVendor")" = 0627; node=$(printf '/dev/bus/usb/%03d/%03d' "$(cat "$dev/busnum")" "$(cat "$dev/devnum")"); test -c "$node"; test "$(stat -c %G "$node")" != nut""")
                guest(r"""printf '%s\n' '#!/bin/sh' 'echo "[fixture]' 'driver = usbhid-ups' 'vendorid = 0627' 'productid = 0001"' >/usr/local/lib/fixture-scanner; chmod 755 /usr/local/lib/fixture-scanner; mount --bind /usr/local/lib/fixture-scanner /usr/bin/nut-scanner; /usr/bin/nut-scanner -U -N | grep -qx "productid = 0001"; sha256sum /etc/nut/{nut.conf,ups.conf,upsmon.conf,upsd.users} >/run/nut-before""")
                state=api()
                req=dict(Action="setup",Device=state["Device"],Revision=state["Revision"])
                api(req,expected="nut 组仍无法读写")
                guest(r"""sha256sum -c /run/nut-before; echo 'SUBSYSTEM=="usb", ATTR{idVendor}=="0627", ATTR{idProduct}=="0001", GROUP="nut", MODE="0664"' >/etc/udev/rules.d/99-fixture.rules""")
                api(req,expected="UPS 初始化失败")
                guest(r"""test "$(stat -c %G:%a "$node")" = nut:664; sha256sum -c /run/nut-before""")
                print("PASS USB permission refusal, targeted udev repair and NUT rollback",usb_test,flush=True)
                sys.exit(0)
            if presets and os.environ.get("VM_ZONE"):
                from guest_api import connect
                api,guest=connect(send,wait,passwd,"docker",setup=True)
                catalog=api(path="components")
                api(dict(Packages=catalog["Features"]["docker"],DockerSource=catalog["DockerSource"],DockerRepository=catalog["DockerRepository"]),"components")
                guest("chmod 2775 /srv/data1/Anime; timedatectl set-timezone Asia/Shanghai")
            else:
                ui("create")
            if presets:
                for dev in (("vde",) if os.environ.get("VM_OPENLIST") else ("vdd",) if os.environ.get("VM_QBIT") else ("vdd","vde","vdf","vdg")):
                    send(f"docker load -q -i /dev/{dev}; echo loaded-ok")
                    wait(b"loaded-ok")
                send(f"head -c {layer.stat().st_size} /dev/vdi >/opt/vue.tar.gz; tar tzf /opt/vue.tar.gz | grep -qx vuetorrent/public/index.html; echo mod-ok")
                wait(b"mod-ok")
                # Only the isolated guest forces local images. Delegate to its real Compose plugin.
                send("""mkdir -p /usr/local/lib/docker/cli-plugins; plugin=/usr/local/lib/docker/cli-plugins/docker-compose; printf '%s\\n' '#!/bin/sh' 'case "$*" in *"/opt/docker/qbittorrent/compose.yml up -d --wait") test -f /opt/docker/qbittorrent/modcache/vuetorrent.vuetorrent-lsio-mod.latest.tar.xz || cp /opt/vue.tar.gz /opt/docker/qbittorrent/modcache/vuetorrent.vuetorrent-lsio-mod.latest.tar.xz;; esac' 'case "$*" in *" up -d --wait") set -- "$@" --pull never;; esac' 'exec /usr/libexec/docker/cli-plugins/docker-compose "$@"' >"$plugin"; chmod +x "$plugin"; echo plugin-ok""")
                wait(b"plugin-ok")
                if os.environ.get("VM_ZONE"):
                    apps=["dockge","openlist","qbittorrent","peerbanhelper"]
                    root = next(t for t in api(dict(Action="roots"),"files")["Targets"] if t["path"]=="/srv/data2")
                    guest("mkdir /srv/data2/dest; touch /srv/data2/{one,two,three}")
                    jobs=[]
                    for app in apps:
                        req=dict(Action="deploy",Template=app)
                        if app=="qbittorrent":
                            req.update(Disk="/srv/data1",Credentials=dict(Username="operator",Password="Qb!"+passwd))
                        jobs.append(api(req,respond_async=True)["ID"])
                    api(req,expected=409)
                    api(dict(Action="disable"),expected=409)
                    for name in ("one","two","three"):
                        jobs.append(api(dict(Action="move", From=root, To=dict(root,Dir="dest"), Names=[name]),"files")["ID"])
                    deadline=time.monotonic()+1100
                    while time.monotonic()<deadline:
                        rows=[t for t in api(path="events")["Tasks"] if t["ID"] in jobs]
                        assert len(rows)==7 and "Qb!" not in json.dumps(rows)
                        assert not any(t["Error"] for t in rows),[(t["Kind"],t["Error"]) for t in rows]
                        if not any(t["Running"] for t in rows):
                            break
                        time.sleep(3)
                    assert [t["ID"] for t in rows if t["Kind"]=="docker" and not t["Running"]]==jobs[:4]
                    assert [t["ID"] for t in rows if t["Kind"]=="move" and not t["Running"]]==jobs[4:]
                    guest("for f in one two three; do test -f /srv/data2/dest/$f; test ! -e /srv/data2/$f; done")
                    print("PASS four queued deployments and three moves",flush=True)
                    for app in apps:
                        guest(f"cd /opt/docker/{app}; id=$(docker compose ps -q); docker inspect -f '{{{{.State.StartedAt}}}}' $id >/tmp/{app}.start; docker exec $id printenv TZ | grep -qx Asia/Shanghai; docker exec $id date +%z")
                        if app=="peerbanhelper":
                            guest("""echo 'class ZoneCheck { public static void main(String[] args) {System.out.println(java.time.ZonedDateTime.now());} }' | docker exec -i "$id" sh -c 'cat >/tmp/ZoneCheck.java; java /tmp/ZoneCheck.java' | tee /tmp/java-clock | grep -F '+08:00[Asia/Shanghai]'""")
                        else:
                            guest("docker exec $id date +%z | grep -qx +0800")
                        print("PASS local time",app,flush=True)
                    api(dict(From="Asia/Shanghai",To="Europe/Berlin"),"timezone")
                    for app in apps:
                        guest(f"cd /opt/docker/{app}; id=$(docker compose ps -q); docker inspect -f '{{{{.State.StartedAt}}}}' $id | cmp - /tmp/{app}.start; docker exec $id printenv TZ | grep -qx Asia/Shanghai")
                    for app in ["openlist","qbittorrent"]:
                        before=api(path="docker?presets")["Settings"][app]
                        assert before["RefreshZone"]
                        api(dict(Action="redeploy",Template=app,Revision=before["Revision"],Disk=before["Disk"]))
                        guest(f"cd /opt/docker/{app}; id=$(docker compose ps -q); docker exec $id printenv TZ | grep -qx Europe/Berlin; test $(docker exec $id date +%z) = $(date +%z)")
                        assert not api(path="docker?presets")["Settings"][app]["RefreshZone"]
                    print("PASS no silent restarts and explicit zone refresh",flush=True)
                    guest("cd /opt/docker/qbittorrent; docker compose config -q; echo '# external change' >>compose.yml; sha256sum compose.yml >/tmp/compose.sum")
                    assert api(path="docker?presets")["Presets"]["qbittorrent"]=="conflict"
                    api(dict(Action="redeploy",Template="qbittorrent",Revision=before["Revision"],Disk=before["Disk"]),expected=409)
                    guest("sha256sum -c /tmp/compose.sum; sed -i '$d' compose.yml; docker compose config -q")
                    assert "qbittorrent" in api(path="docker?presets")["Settings"]
                    print("PASS external Docker edits protected and recognized after restore",flush=True)
                    sys.exit(0)
                if os.environ.get("VM_OPENLIST"):
                    from guest_api import connect
                    api,guest=connect(send,wait,passwd,"docker")
                    guest("echo root >/srv/data1/visible")
                    req=dict(Template="openlist",Disk="/srv/data1")
                    api(dict(req,Action="deploy"))
                    guest("cd /opt/docker/openlist; echo keep >data/marker; docker compose exec -T openlist grep -qx root /storage/visible </dev/null")
                    for sub in ["openlist/storage","Media/TV Show",""]:
                        prior=api(path="docker?presets")["Settings"]["openlist"]
                        api(dict(req,Action="redeploy",Revision=prior["Revision"],Subpath=sub))
                        assert api(path="docker?presets")["Settings"]["openlist"]["Subpath"]==sub
                        guest("grep -qx keep data/marker; grep -q 'create_host_path: false' compose.yml; docker compose exec -T openlist sh -c 'echo test >/storage/check' </dev/null; grep -qx test '/srv/data1/"+sub+"/check'")
                    guest("grep -qx test /srv/data1/openlist/storage/check; grep -qx test '/srv/data1/Media/TV Show/check'; docker compose exec -T openlist grep -qx root /storage/visible </dev/null")
                    guest("docker compose stop </dev/null; systemctl stop srv-data1.mount; test ! -e /srv/data1/visible; test $(stat -c %u:%a /srv/data1) = 0:755; docker compose start </dev/null")
                    guest("docker compose exec -T openlist id -u </dev/null | grep -qx 912; if docker compose exec -T openlist touch /storage/no-disk </dev/null; then exit 1; fi; test ! -e /srv/data1/no-disk")
                    guest("docker compose stop </dev/null; systemctl start srv-data1.mount; docker compose start </dev/null; docker compose exec -T openlist grep -qx root /storage/visible </dev/null")
                    print("PASS OpenList root, legacy folder, nested subpath, preserved config and data",flush=True)
                    sys.exit(0)
                from docker_errors import conflicts
                conflicts(send,wait,passwd)
                ui("deploy")
                if os.environ.get("VM_QBIT"):
                    from guest_api import connect
                    from urllib.parse import urlencode
                    from http.client import HTTPConnection
                    api,guest=connect(send,wait,passwd,"docker")
                    def verify():
                        conn=HTTPConnection("127.0.0.1",8080,timeout=30)
                        conn.request("POST","/api/v2/auth/login",urlencode(dict(username="operator",password="Qb!"+passwd)),{"Content-Type":"application/x-www-form-urlencoded","Referer":"http://127.0.0.1:8080/"})
                        response=conn.getresponse()
                        body=response.read()
                        session=response.getheader("Set-Cookie")
                        assert response.status in (200,204) and session and body in (b"Ok.",b""), (response.status,bool(session),len(body))
                        conn.request("GET","/api/v2/app/version",headers={"Cookie":session.split(";")[0],"Referer":"http://127.0.0.1:8080/"})
                        version=conn.getresponse()
                        assert version.status==200 and version.read().startswith(b"v")
                        conn.close()
                    verify()
                    guest("""cd /opt/docker/qbittorrent; conf=config/qBittorrent/qBittorrent.conf; grep -F Password_PBKDF2 "$conf" | sha256sum >/tmp/hash; ! grep -Fq 'Qb!' compose.yml "$conf" || exit 1; ! journalctl -b | grep -Fq 'Qb!' || exit 1; docker compose restart qbittorrent </dev/null; for i in $(seq 1 90); do (echo >/dev/tcp/127.0.0.1/8080) 2>/dev/null && break; sleep 1; done""")
                    verify()
                    before=api(path="docker?presets")["Settings"]["qbittorrent"]
                    api(dict(Action="redeploy",Template="qbittorrent",Disk=before["Disk"],Cache="",Revision=before["Revision"]))
                    guest('grep -F Password_PBKDF2 "$conf" | sha256sum -c /tmp/hash')
                    verify()
                    print("PASS first login, restart, changed cache, hash preservation and secret checks",flush=True)
                    sys.exit(0)
                for app in ("qbittorrent","peerbanhelper"):
                    send(f"cd /opt/docker/{app}; id=$(docker compose ps -q); test $(docker inspect -f '{{{{.HostConfig.NetworkMode}}}}' $id) = host; test $(docker inspect -f '{{{{len .HostConfig.PortBindings}}}}' $id) = 0; echo host-mode-ok")
                    wait(b"host-mode-ok")
        if ups_only:
            send("systemctl stop nut-driver-enumerator.path; cd /etc/nut; echo MODE=standalone >nut.conf; printf '[fixture]\\n driver = dummy-ups\\n port = /etc/nut/data.dev\\n' >ups.conf")
            send("printf 'ups.status: OL CHRG\\nbattery.charge: 98\\nbattery.runtime: 1200\\n' >data.dev; printf '[fixture]\\n password = mockpass\\n upsmon primary\\n' >upsd.users")
            send("""sed -i 's|^SHUTDOWNCMD .*|SHUTDOWNCMD "/usr/bin/true"|' upsmon.conf; echo MONITOR fixture@localhost 1 fixture mockpass primary >>upsmon.conf""")
            send("systemctl restart nut-driver-enumerator.service; sleep 4; systemctl start nut-driver@fixture; systemctl restart nut-server; sleep 3; systemctl restart nut-monitor; upsc fixture; echo nut-ready-ok")
            wait(b"nut-ready-ok")
            send("if test -r /sys/class/rtc/rtc0/wakealarm; then cat /sys/class/rtc/rtc0/wakealarm >/tmp/before-alarm; fi; echo rtc-initial-ok")
            wait(b"rtc-initial-ok")
            send("cmp /usr/share/barenas/auto.sh /var/lib/barenas-policy/auto.sh; cmp /usr/share/barenas/protect.sh /var/lib/barenas-policy/protect.sh; echo upgrade-policy-ok")
            wait(b"upgrade-policy-ok")
            ui("protect")
            send("grep -qx START_HD_IDLE=true /etc/default/hd-idle.barenas.bak; test $(grep -o wwn- /etc/default/hd-idle.barenas.bak | wc -l) = 1; test $(grep -o wwn- /etc/default/hd-idle | wc -l) = 2")
            from guest_api import connect
            api,guest=connect(send,wait,passwd,"power")
            from ups_quick import verify
            verify(api,guest)
            stale=api()
            guest(r"""sed -i '/^HD_IDLE_OPTS=/s/"$/ -a \/dev\/disk\/by-id\/wwn-0x5000000000000999 -i 1200"/' /etc/default/hd-idle; printf '%s\n' '# local setting' 'EXTRA_OPTION=keep' >>/etc/default/hd-idle""")
            api(dict(Action="idle",Revision=stale["Revision"],Timers={d["ID"]:15 for d in stale["Disks"]}),expected="配置已变化")
            state=api()
            for minutes in (15,0,30):
                api(dict(Action="idle",Revision=state["Revision"],Timers={d["ID"]:minutes for d in state["Disks"]}))
                state=api()
                assert state["Active"]==bool(minutes) and [d["Minutes"] for d in state["Disks"]]==[minutes,minutes]
            print("PASS standby change, disable and re-enable",flush=True)
            guest("! grep 0999 /etc/default/hd-idle || exit 1")
            guest("grep -qx '# local setting' /etc/default/hd-idle; grep -qx EXTRA_OPTION=keep /etc/default/hd-idle")
            print("PASS hd-idle stale edit, preserved comments and extra settings",flush=True)
            guest("mv /opt/smb.list /tmp/vm.list; echo 'deb [trusted=yes] file:/missing ./' >/opt/smb.list")
            api(dict(Packages=["mergerfs"]), "components", "APT 更新失败")
            guest("mv /tmp/vm.list /opt/smb.list")
            api(dict(Packages=["mergerfs"]), "components", "APT 安装失败")
            print("PASS stale WWN and APT failure stages",flush=True)
            send("echo idle-defaults-ok")
            wait(b"idle-defaults-ok")
            send("if test -e /tmp/before-alarm; then cat /sys/class/rtc/rtc0/wakealarm | cmp /tmp/before-alarm -; sh -n /var/lib/barenas-policy/auto.sh; grep -q '^next_wake()' /var/lib/barenas-policy/auto.sh; fi; echo rtc-unchanged-ok")
            wait(b"rtc-unchanged-ok")
            # QEMU's emulated RTC only. Replace shutdown and skip unrelated activity checks.
            send("""if test -e /tmp/before-alarm && ! test -s /tmp/before-alarm; then
                systemd-detect-virt --vm | grep -Ex 'qemu|kvm' || exit 1
                sed -e '/^main$/d' -e 's/systemctl poweroff/record_attempt/' -e 's/echo "poweroff: wake /echo "test: wake /' /var/lib/barenas-policy/auto.sh >/tmp/rtc-policy
                if grep -Eq 'poweroff|shutdown|reboot' /tmp/rtc-policy; then exit 1; fi
                (
                    . /tmp/rtc-policy
                    dir=$(mktemp -d)
                    check() { :; }
                    mains() { :; }
                    record_attempt() { cat "$rtc" >"$dir/attempt"; return 1; }
                    IDLE=0 INTERVAL=1 DAYS=1234567
                    WAKE=$(date -d '+2 minutes' +%R)
                    (main)
                    grep -q 临近唤醒时间 "$dir/reason"
                    test ! -e "$dir/attempt"
                    test -z "$(cat "$rtc")"
                    WAKE=$(date -d '+10 minutes' +%R)
                    expected=$(next_wake)
                    (main)
                    test "$(cat "$dir/attempt")" = "$expected"
                    grep -q 关机失败 "$dir/reason"
                    test -z "$(cat "$rtc")"
                    echo virtual-alarm-rollback-pass
                )
            fi
            echo alarm-test-ok""")
            wait(b"alarm-test-ok")
            send("systemctl is-active hd-idle; grep -E 'HD_IDLE_OPTS=.-i 0 -a /dev/disk/by-id/wwn-0x500000000000000[12] -i 1800' /etc/default/hd-idle; echo idle-ok")
            wait(b"idle-ok")
            send("systemctl is-active barenas-ups.timer; systemctl start barenas-ups.service; test ! -e /run/barenas-ups/onbattery")
            send("sed -i s/OL/OB/ data.dev; sleep 6; upsc fixture ups.status |grep OB; systemctl start barenas-ups.service; test -s /run/barenas-ups/onbattery; echo battery-ok")
            wait(b"battery-ok")
            send("sed -i s/OB/OL/ data.dev; sleep 6; upsc fixture ups.status |grep OL; systemctl start barenas-ups.service; test ! -e /run/barenas-ups/onbattery; echo restored-ok")
            wait(b"restored-ok")
            state=api(path="ups")
            assert state["Delay"]==900 and state["Charge"]==state["Runtime"]==0
            send("sed -i s/CHARGE=0/CHARGE=10/ /etc/nut/barenas-limits; echo invalid-limits-ok")
            wait(b"invalid-limits-ok")
            api(path="ups",expected="本机策略文件已变更")
            send("sed -i s/CHARGE=10/CHARGE=0/ /etc/nut/barenas-limits; echo 1 >/run/barenas-ups/onbattery; echo limits-restored-ok")
            wait(b"limits-restored-ok")
            guest("sha256sum /etc/nut/{nut.conf,ups.conf,upsmon.conf,upsd.users,upsd.conf} >/tmp/nut-native; upsunit=/etc/systemd/system/barenas-ups; sha256sum $upsunit.service $upsunit.timer >/tmp/ups-default")
            for suffix in ("service","timer"):
                guest(f"echo '# local' >>$upsunit.{suffix}; sha256sum $upsunit.service $upsunit.timer /etc/nut/barenas-limits >/tmp/ups-edited")
                api(dict(Action="apply",Device=state["Device"],Revision=state["Revision"],Charge=10),"ups",expected="配置已变化")
                api(dict(Action="disable",Device=state["Device"],Revision=state["Revision"]),"ups",expected="配置已变化")
                guest("sha256sum -c /tmp/ups-edited; test -s /run/barenas-ups/onbattery")
                state=api(path="ups")
            api(dict(Action="apply", Device=state["Device"], Revision=state["Revision"], Charge=10),"ups")
            guest("sha256sum -c /tmp/ups-default; sha256sum -c /tmp/nut-native")
            print("PASS UPS stale service and timer rejected, refreshed save preserves NUT",flush=True)
            send("test ! -e /run/barenas-ups/onbattery; echo timer-cleared-ok")
            wait(b"timer-cleared-ok")
            state=api(path="ups")
            assert state["Charge"]==10 and state["Delay"]==state["Runtime"]==0
            print("PASS switched from outage delay to charge only",flush=True)
            # Only in the disposable guest. No discard or scrub command is run.
            send("""timedatectl set-timezone Asia/Shanghai; systemctl stop fstrim.timer; printf '%s\\n' '[Timer]' 'OnCalendar=2099-01-03 03:10:32' 'AccuracySec=1s' >/run/systemd/system/fstrim.timer""")
            send("""systemctl stop fstrim.timer; printf '%s\\n' '[Service]' 'Type=oneshot' 'ExecStart=/usr/bin/false' >/run/systemd/system/fstrim.service; systemctl daemon-reload; systemctl show fstrim.service -p ExecStart | grep /usr/bin/false""")
            send("if systemctl start fstrim.service; then exit 1; fi; systemctl show fstrim.service -p Result | grep exit-code")
            send("systemctl start fstrim.timer; systemctl show fstrim.service -p ExecMainStartTimestampMonotonic >/tmp/last-run; systemctl show fstrim.timer -p LastTriggerUSec >/tmp/last-trigger")
            send("""printf '%s\\n' 'for i in $(seq 1 250); do' ' for j in $(seq 1 30); do echo "burst-$i-$j"; done' ' echo "password=fixture-hidden"; sleep .2' 'done' >/tmp/burst; systemd-run --unit=xfs_scrub@burst.service /bin/sh /tmp/burst; echo stress-ok""")
            wait(b"stress-ok")
            ui("maintenance")
            send("systemctl show fstrim.service -p ExecMainStartTimestampMonotonic | cmp - /tmp/last-run; systemctl show fstrim.timer -p LastTriggerUSec | cmp - /tmp/last-trigger")
            send("systemctl stop xfs_scrub@burst.service; systemctl reset-failed fstrim.service; echo maintenance-readonly-ok")
            wait(b"maintenance-readonly-ok")
        elif presets:
            pool=bool(os.environ.get("VM_POOL"))
            paths="mountpoint /srv/pool; test -d /srv/pool; test -d incomplete" if pool else "test -d /srv/data1; test -d /srv/data2/qbittorrent/incomplete; test ! -d /srv/data1/openlist/storage; test ! -d incomplete"
            send(f"cd /opt/docker/qbittorrent; test -f config/qBittorrent/categories.json; test $(stat -c %u /opt/docker/openlist/data) = 912; {paths}; echo paths-ok")
            wait(b"paths-ok")
            if not pool:
                from docker_errors import redeploy
                send("""cd /opt/docker/openlist; docker compose exec -T openlist sh -c 'test $(id -u) = 912 && test $(id -g) = 100 && touch /storage/write-check' </dev/null; test $(stat -c %u:%g /srv/data1/write-check) = 912:100; echo identity-ok""")
                wait(b"identity-ok")
                redeploy(send,wait,passwd)
            send("systemctl stop barenas; echo independent-ok")
            wait(b"independent-ok")
            qbit_failed=False
            for app in ("qbittorrent","openlist","peerbanhelper","dockge"):
                send(f"cd /opt/docker/{app}; docker compose ps; echo {app}-ok")
                wait((app+"-ok").encode())
                if app=="qbittorrent":
                    send("docker compose restart qbittorrent </dev/null; for i in $(seq 1 60); do (echo >/dev/tcp/127.0.0.1/8080) 2>/dev/null && break; sleep 1; done; echo ready-ok")
                    wait(b"ready-ok")
                    from qbit import simulate
                    try:
                        verify_link=simulate("Qb!"+passwd,send,wait,pool=pool)
                    except Exception as error:
                        qbit_failed=True
                        import traceback
                        traceback.print_tb(error.__traceback__)
                        print("qBittorrent fixture failed",type(error).__name__,flush=True)
            send("""for port in 8080 5244 9898 5001; do for i in $(seq 1 120); do (echo >/dev/tcp/127.0.0.1/$port) 2>/dev/null && break; sleep 2; done; (echo >/dev/tcp/127.0.0.1/$port); echo listening-$port; done""")
            # Compose must not consume the following commands from the serial console.
            send("docker compose exec -T dockge test -f /opt/docker/qbittorrent/compose.yml </dev/null; echo dockge-mount-ok")
            wait(b"dockge-mount-ok")
            for app in ("qbittorrent", "openlist", "peerbanhelper", "dockge"):
                send(f"cd /opt/docker/{app}; docker compose ls | grep -F /opt/docker/{app}/compose.yml; docker compose ps")
                send("""id=$(docker compose ps --status running -q); count=$(docker inspect --format '{{.RestartCount}}' "$id"); echo restarts=$count""")
                send("""if test "$count" != 0; then
                    docker events --since 0 --until "$(date +%s)" --filter "container=$id" --filter event=oom --filter event=die --format '{{.Time}} {{.Action}} {{index .Actor.Attributes "exitCode"}}'
                    docker logs "$id" 2>&1 | grep -Ei '^#.*(SIG[A-Z]+|JRE version|problematic frame)|^# [CJjV] |error|fatal|killed|restart|out of memory' | grep -Eiv 'password|secret|token|key' | tail -12
                    exit 1
                fi""")
                send("echo restart-check-ok")
                wait(b"restart-check-ok")
            send("echo apps-ok")
            wait(b"apps-ok")
            assert not qbit_failed
            if not pool:
                send("""cd /opt/docker/qbittorrent; docker compose exec -T -u 911:100 qbittorrent touch /storage/volume-write </dev/null; test -f /srv/data1/volume-write; systemctl stop docker.service docker.socket; systemctl stop srv-data1.mount; test ! -e /srv/data1/volume-write; test $(stat -c %u:%a /srv/data1) = 0:755; systemctl start docker.service; echo missing-disk-ok""")
                wait(b"missing-disk-ok")
                send("""for i in $(seq 1 60); do docker compose exec -T -u 911:100 qbittorrent test -d /storage </dev/null && break; sleep 1; done; docker compose exec -T -u 911:100 qbittorrent sh -c 'test -d /storage && ! touch /storage/must-not-write' </dev/null; test -z "$(ls -A /srv/data1)"; systemctl stop docker.service docker.socket; systemctl start srv-data1.mount; test -f /srv/data1/volume-write; systemctl start docker.service; for i in $(seq 1 60); do docker compose exec -T -u 911:100 qbittorrent touch /storage/restored-write </dev/null && break; sleep 1; done; test -f /srv/data1/restored-write; echo protected-ok""")
                wait(b"protected-ok")
                print("PASS data root writable when mounted, empty system mountpoint rejects UID 911 after Docker restart",flush=True)
            send("systemctl start barenas; echo controller-ok")
            wait(b"controller-ok")
        elif docker_only:
            from docker_errors import exercise
            exercise(send, wait, passwd)
            send("DEBIAN_FRONTEND=noninteractive apt-get -qy install docker-registry; printf 'version: 0.1\\nstorage:\\n  filesystem:\\n    rootdirectory: /var/lib/docker-registry\\nhttp:\\n  addr: 127.0.0.1:5000\\n' >/etc/docker/registry/config.yml; systemctl restart docker-registry; echo registry-ready-ok")
            wait(b"registry-ready-ok")
            send("mkdir /opt/docker/demo; cd /opt/docker/demo; echo '{\"services\":{\"worker\":{\"image\":\"localhost:5000/localdemo:latest\",\"command\":[\"/usr/bin/sleep\",\"3600\"]}}}' >compose.yml; docker_image=localhost:5000/localdemo; mkdir data; echo marker > data/marker; tar -c /usr/bin/sleep /lib64 /usr/lib64 /lib /usr/lib/x86_64-linux-gnu/libc.so.6 /usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2 | docker import - localhost:5000/localdemo:latest; docker push -q localhost:5000/localdemo:latest; docker compose up -d; docker run -d --name native-run $docker_image /usr/bin/sleep 3600; echo docker-native-ok")
            wait(b"docker-native-ok")
            ui("manage")
            send("test -f compose.yml; grep -q marker data/marker; echo docker-files-ok")
            wait(b"docker-files-ok")
            from docker_errors import missing_volume
            missing_volume(send,wait,passwd)
            if remote:
                send("""mkdir /opt/docker/independent; printf '%s\\n' services: '  worker:' '    image: localhost:5000/localdemo:latest' "    command: [/usr/bin/sleep, '3600']" "    ports: ['18080:8000']" >/opt/docker/independent/compose.yml""")
        elif samba_only:
            send("DEBIAN_FRONTEND=noninteractive apt-get -qy install smbclient; echo client-ready-ok")
            wait(b"client-ready-ok")
            from guest_api import connect
            api,guest=connect(send,wait,passwd,"shares")
            for enabled in (False, True):
                api(dict(action="service",revision=api()["revision"],enabled=enabled))
                active,boot=("active","enabled") if enabled else ("inactive","disabled")
                guest(f'for unit in smbd wsdd2; do test "$(systemctl is-active $unit)" = {active}; test "$(systemctl is-enabled $unit)" = {boot}; done')
            print("PASS Samba and wsdd2 runtime and boot state",flush=True)
            guest("stat -c %a:%U:%G /srv/data1 /srv/data1/lost+found; getent passwd writer | cmp /root/writer-entry -; id -Gn writer | grep -w users; test $(stat -c %a:%G /srv/data1) = 2775:users; test $(stat -c %a:%G /srv/data1/lost+found) = 700:root")
            guest("getent passwd co-writer | grep /usr/sbin/nologin; test ! -d /home/co-writer")
            send("export PASSWD="+passwd)
            guest("""useradd -m sshuser; printf '%s\\n' "$PASSWD" "$PASSWD" | smbpasswd -s -a sshuser""")
            state=api()
            assert "sshuser" in state["users"]
            for name in ("root","daemon","nobody","barenas"):
                api(dict(action="add-user",user=name,password=passwd,revision=state["revision"]),expected=409)
            target=next(t for t in state["targets"] if t["path"]=="/srv/data1")
            guest("cd /srv/data1; mkdir -m700 legacy; echo original >legacy/item; chmod 600 legacy/item; chown 12345:12345 legacy legacy/item; ln -s /tmp legacy/link; mkdir legacy/nested; mount -t tmpfs tmpfs legacy/nested; chmod 700 legacy/nested; cd /")
            api(dict(target,Subpath="../etc"),"storage/permissions",expected=400)
            aligned=api(dict(target,Subpath="legacy"),"storage/permissions")
            assert aligned["Done"] and not aligned["Error"] and aligned["Skipped"]==2 and aligned["Changed"]==2, aligned
            guest("test $(stat -c %a:%u:%g /srv/data1/legacy) = 2770:12345:100; test $(stat -c %a:%u:%g /srv/data1/legacy/item) = 660:12345:100; test $(stat -c %a /srv/data1/legacy/nested) = 700; umount /srv/data1/legacy/nested; grep -qx original /srv/data1/legacy/item")
            guest("smbclient //127.0.0.1/media -U co-writer -c 'put /etc/hostname legacy/item'; cmp /etc/hostname /srv/data1/legacy/item")
            print("PASS migrated owner, subfolder, nested mount, symlink and SMB write",flush=True)
            guest("mkdir /srv/data1/batch; (cd /srv/data1/batch && seq 40000 | xargs -n 500 touch)")
            ui("align")
            guest("test $(stat -c %g /srv/data1/batch/40000) = 100")
            guest("""testparm -s --parameter-name="socket options" 2>/dev/null | grep -q "TCP_KEEPIDLE=300 TCP_KEEPINTVL=60 TCP_KEEPCNT=3"; journalctl -u barenas -b --no-pager | grep "storage permissions" >/tmp/permission-summary; grep -q "scope=subdirectory .*processed=4 changed=2 skipped=2 failed=false.*link_or_mount:2" /tmp/permission-summary; grep -q "scope=volume " /tmp/permission-summary; ! grep -q legacy /tmp/permission-summary || exit 1""")
            print("PASS Samba keepalive and permission audit scopes",flush=True)
            guest("cp /etc/samba/smb.conf /tmp/managed.conf; sed -i '/^# BareNAS shares$/a # unknown' /etc/samba/smb.conf; sha256sum /etc/samba/smb.conf >/tmp/smb.sum")
            api(path="shares",expected=409)
            guest("sha256sum -c /tmp/smb.sum; cp /tmp/managed.conf /etc/samba/smb.conf")
            assert api(path="shares")["shares"]
            print("PASS Samba configuration guard and native recovery",flush=True)
            # Keep the second group absent in the offline guest repository.
            guest("""echo 'APT::Update::Pre-Invoke { "echo update >>/tmp/update-count; sleep 8"; };' >/etc/apt/apt.conf.d/98slow""")
            selection=dict(Packages=["nut-client","smartmontools"], DockerSource=False)
            api(selection,"components",disconnect_after="for i in $(seq 1 50); do test -s /tmp/update-count && break; sleep .2; done; test -s /tmp/update-count")
            job=api(path="components")["Installation"]
            assert job["Running"] and job["Total"]==2, job
            api(selection,"components",expected="已有任务正在执行")
            api(dict(Action="reboot"),"system/power",expected="已有任务正在执行")
            for _ in range(120):
                result=api(path="components")
                if not result["Installation"]["Running"]:
                    break
                time.sleep(1)
            job=result["Installation"]
            assert job["Group"]=="power" and job["Error"] and result["Installed"]["smartmontools"] and not result["Installed"]["nut-client"], job
            guest("test $(wc -l </tmp/update-count) = 1; rm /etc/apt/apt.conf.d/98slow")
            print("PASS disconnected install, duplicate and reboot blocked, one update, first group retained",flush=True)
            # Use the authorized service source, including the helper template units.
            guest("mkdir -p /var/log/journal; journalctl --flush; systemd-run --wait --unit=barenas-apt.service /bin/sh -c 'for i in $(seq 1 160); do echo record-$i; done; echo token=hide-me'; journalctl --sync")
            history=api(path="logs?source=barenas")
            assert len(history["Lines"])==100 and history["Cursor"] and not any("hide-me" in line for line in history["Lines"])
            from urllib.parse import quote
            previous=api(path="logs?source=barenas&cursor="+quote(history["Cursor"],safe=""))
            records=[int(line.rsplit("record-",1)[1]) for line in previous["Lines"]+history["Lines"] if re.search(r"record-[0-9]+$",line)]
            assert records==list(range(1,161)),records
            print("PASS ordered journal pagination, unique records and redaction",flush=True)
            with api(path="logs?source=barenas&follow=1") as stream:
                batches=(json.loads(line[6:]) for line in stream if line.startswith(b"data: "))
                assert next(batches)["Lines"]==history["Lines"]
                guest("journalctl --rotate; systemd-run --wait --unit=foreign-log /bin/echo unrelated-marker; "
                      "printf '%s\\n' '[Service]' 'Type=oneshot' 'ExecStart=/bin/echo audit-marker' 'ExecStart=/bin/echo <4>warning-marker' >/run/systemd/system/barenas-helper@new.service; "
                      "systemctl daemon-reload; systemctl start barenas-helper@new.service; journalctl --sync")
                lines=[]
                for _ in range(5):
                    batch=next(batches)
                    assert not batch["Error"]
                    lines.extend(batch["Lines"])
                    if any("warning-marker" in line for line in lines) or len(lines)>100:
                        break
                assert sum("audit-marker" in line for line in lines)==1 and sum("warning-marker" in line for line in lines)==1
                assert not any("unrelated-marker" in line or "record-160" in line for line in lines)
            assert any("warning-marker" in line for line in api(path="logs?source=barenas")["Lines"])
            guest("for i in {1..130}; do printf '%s\\n' '[Service]' 'Type=oneshot' \"ExecStart=/bin/echo sample-$i\" >/run/systemd/system/barenas-helper@load$i.service; done; "
                  "systemctl daemon-reload; systemctl start barenas-helper@load{1..130}.service; journalctl --sync")
            first=api(path="logs?source=barenas")
            second=api(path="logs?source=barenas&cursor="+quote(first["Cursor"],safe=""))
            samples=[int(m[1]) for line in first["Lines"]+second["Lines"] if (m:=re.search(r"sample-(\d+)$",line))]
            assert sorted(samples)==list(range(1,131))
            print("PASS follow across rotation, new helper instance, filtering and reconnect",flush=True)
            guest("ln -s /tmp /srv/data1/link; mkdir /srv/data1/existing; echo keep >/srv/data1/existing/file; chmod 750 /srv/data1/existing; stat -c %a:%u:%g /srv/data1/existing >/tmp/existing-mode")
            for path in ("../unsafe","/tmp","link/new"):
                api(dict(action="create",share=dict(target,name="bad",subpath=path,guest=True),revision=state["revision"]),expected=409)
            for name,path in (("8","backup/2026"),("4T-Disk","existing"),("Media2","archives/2026")):
                share=dict(target,name=name,subpath=path,readers=["sshuser"],writers=["writer"])
                api(dict(action="create",share=share,revision=api()["revision"]))
                assert any(s["name"]==name and s["subpath"]==path for s in api()["shares"])
                if name=="8":
                    guest("smbclient //127.0.0.1/8 -U writer -c 'put /etc/hostname check'; cmp /etc/hostname /srv/data1/backup/2026/check")
                api(dict(action="delete",share=share,revision=api()["revision"]))
            guest("stat -c %a:%u:%g /srv/data1/existing | cmp /tmp/existing-mode -; grep keep /srv/data1/existing/file")
            print("PASS native user discovery, root and nested paths, links and preserved modes",flush=True)
            send("echo marker >/tmp/test; smbclient //127.0.0.1/media -U writer -c 'put /tmp/test marker'")
            guest("smbclient //127.0.0.1/media -U co-writer -c 'put /tmp/test marker; mkdir photos'; test $(stat -c %G /srv/data1/marker) = users")
            guest("smbclient //127.0.0.1/media -U writer -c 'put /tmp/test photos/shared'; echo private >/srv/data1/private; chmod 640 /srv/data1/private")
            send("smbclient //127.0.0.1/media -U reader -c 'get marker /tmp/read'; cmp /tmp/test /tmp/read")
            send("! smbclient //127.0.0.1/media -U reader -c 'put /tmp/test denied' || exit 1")
            send("! smbclient //127.0.0.1/media -U outsider -c ls || exit 1")
            send("PASSWD=${PASSWD}2 smbclient //127.0.0.1/IPC$ -U outsider -c quit; ! PASSWD=${PASSWD}2 smbclient //127.0.0.1/media -U outsider -c ls || exit 1")
            send("! smbclient //127.0.0.1/media -N -U '%' -c ls || exit 1")
            send("test ! -f /srv/data1/denied; echo permissions-ok")
            wait(b"permissions-ok")
            ui("guest")
            send("smbclient //127.0.0.1/media -N -U '%' -c 'get marker /tmp/guest'; cmp /tmp/test /tmp/guest")
            send("! smbclient //127.0.0.1/media -N -U '%' -c 'put /tmp/test denied' || exit 1")
            guest("! smbclient //127.0.0.1/media -N -U '%' -c 'get private /tmp/private' || exit 1")
            send("systemctl stop srv-data1.mount; chgrp users /srv/data1; chmod 2775 /srv/data1")
            send("! smbclient //127.0.0.1/media -U writer -c 'put /tmp/test fallback' || exit 1")
            send("test ! -f /srv/data1/fallback; systemctl start srv-data1.mount; echo missing-disk-ok")
            wait(b"missing-disk-ok")
            send("cp /tmp/next.deb /root/next.deb; dpkg -r barenas")
            independent()
            send("systemctl is-active smbd; echo marker >/tmp/test; smbclient //127.0.0.1/media -N -U '%' -c 'get marker /tmp/guest'; cmp /tmp/test /tmp/guest; echo independent-smb-ok")
            wait(b"independent-smb-ok")
            send("dpkg -i /root/next.deb; barenas status; echo samba-reinstalled-ok")
            wait(b"samba-reinstalled-ok")
            send("export PASSWD="+passwd)
            cursor=""
            for _ in range(12):
                page=api(path="logs?source=barenas"+cursor)
                if any(line.endswith("record-160") for line in page["Lines"]):
                    break
                assert page["Cursor"]
                cursor="&cursor="+quote(page["Cursor"],safe="")
            else:
                raise AssertionError("previous boot missing from history")
            print("PASS previous boot journal via cursor",flush=True)
            ui("delete")
            guest("getent passwd outsider; getent passwd writer | cmp /root/writer-entry -")
            send("for s in smbd wsdd2; do systemctl is-active $s; systemctl is-enabled $s; done")
            send("cmp /tmp/test /srv/data1/marker; ! smbclient //127.0.0.1/media -U writer -c ls || exit 1; echo preserved-files-ok")
            wait(b"preserved-files-ok")
        elif deps:
            send("lsblk -o NAME,TYPE,WWN,FSTYPE,DISK-SEQ,TRAN; test ! -e /usr/sbin/mkfs.xfs; test ! -e /usr/sbin/mount.mergerfs")
            send("systemctl mask --runtime srv-failure.mount; echo storage-ready-ok")
            wait(b"storage-ready-ok")
            try:
                passwd=secrets.token_hex(16)
                subprocess.run(["node", "tests/storage.cjs"], input=json.dumps(passwd).encode(), check=True, timeout=600)
            except subprocess.SubprocessError:
                send("journalctl -b -u 'barenas-helper*' -u 'srv-*' --no-pager -n 25; lsblk -f; cat /etc/fstab; echo dump-ok")
                wait(b"dump-ok")
                raise
            if sata:
                from guest_api import connect
                api,guest = connect(send,wait,passwd,"storage")
                disk=next(d for d in api() if d["wwn"]=="0x5000000000000200" and d["type"]=="disk")
                assert disk["tran"]=="sata" and disk["size"]==768<<20 and not disk["mountpoints"]
                path="health?name="+disk["name"]+"&wwn="+disk["wwn"]
                awake=api(path=path)
                assert awake["state"]=="正常" and awake["temp"] is not None and awake["starts"] is not None
                print("PASS: SATA SMART",awake,flush=True)
                def power_state():
                    disks=api(path="power")["Disks"]
                    return next(d["State"] for d in disks if d["ID"]==disk["wwn"])
                assert power_state()=="运行中"
                # QEMU acknowledges STANDBY but immediately reports ACTIVE. Inject the smartctl response only.
                guest("""printf '%s\\n' '#!/bin/sh' '[ "$*" != "-d sat -n standby,90,91 /dev/disk/by-id/wwn-0x5000000000000200" ] || exit 90' 'echo "{\\"smartctl\\":{\\"exit_status\\":3}}"' 'exit 3' >/usr/local/bin/standby-test; chmod 755 /usr/local/bin/standby-test; mount --bind /usr/local/bin/standby-test /usr/sbin/smartctl""")
                assert api(path=path)==dict(awake,state="休眠")
                assert "Standby" not in api(path="services")
                assert power_state()=="休眠"
                guest("umount /usr/sbin/smartctl")
                assert power_state()=="运行中"
                print("PASS: SATA power-only query and recovery",flush=True)
                assert api(path=path)["state"]=="正常"
                print("PASS: simulated standby, cached sample and live SMART recovery",flush=True)
                api(dict(name=disk["name"],wwn=disk["wwn"],action="short"),"health",expected=405)
            if faults:
                from storage_errors import exercise
                exercise(send,wait,passwd)
            send("smartctl --version | head -1; sfdisk --version; mkfs.xfs -V; dpkg-query -W smartmontools fdisk xfsprogs e2fsprogs mergerfs; echo installed-ok")
            wait(b"installed-ok")
            send("findmnt /srv/data1; findmnt /srv/data2; ! grep -q /srv/failure /etc/fstab || exit 1; echo mounts-ok")
            wait(b"mounts-ok")
            send("mountpoint /srv/pool; for i in 1 2; do echo $i >/srv/data$i/test-file$i; cmp /srv/data$i/test-file$i /srv/pool/test-file$i; done")
            send("echo merged >/srv/pool/merged; test $(find /srv/data? -name merged | wc -l) = 1")
            send("sha256sum /srv/data?/test-file? /srv/pool/merged /etc/fstab > /root/checks")
            reboot()
            send("mountpoint /srv/data1; mountpoint /srv/data2; systemctl is-active srv-pool.mount; mountpoint /srv/pool; sha256sum -c /root/checks; barenas status")
            send("echo reboot-ok")
            wait(b"reboot-ok")
        if deps:
            send("""grep '^Commandline: .*apt-get .*install ' /var/log/apt/history.log >/tmp/installs; cat /tmp/installs; if grep -Eq -- '--no-install-recommends|--no-upgrade' /tmp/installs; then exit 1; fi; echo apt-defaults-ok""")
            wait(b"apt-defaults-ok")
        send("dpkg -r barenas")
        if ups_only:
            independent()
            send("systemctl is-active hd-idle; test $(grep -o ' -i 1800' /etc/default/hd-idle | wc -l) = 2; systemctl is-active barenas-ups.timer; systemctl start barenas-ups.service; systemctl is-active nut-monitor; upsc fixture ups.status | grep OL; echo independent-ups-ok")
            wait(b"independent-ups-ok")
            send("""cd /etc/nut; sed -i 's/OL CHRG/OB/;s/charge: 98/charge: 9.5/' data.dev; sleep 6; upsc fixture ups.status | grep OB; systemctl start barenas-ups.service; sleep 2; upsc fixture ups.status | grep FSD; echo fsd-ok""")
            wait(b"fsd-ok")
        elif docker_only:
            if presets:
                independent()
                send("mountpoint /var/lib/containerd; mountpoint /srv/data2; systemctl is-active docker; echo standalone-ok")
                wait(b"standalone-ok")
                verify_link()
            send("systemctl is-active docker; test -f /opt/docker/qbittorrent/compose.yml")
        elif samba_only:
            send("mountpoint /srv/data1; systemctl is-active smbd")
        elif not deps:
            send("sha256sum -c /tmp/state")
        else:
            send("mountpoint /srv/data1; mountpoint /srv/data2; mountpoint /srv/pool; systemctl stop srv-data2.mount")
            send("if mountpoint -q /srv/pool; then exit 1; fi; test ! -e /srv/data2/test-file2; systemctl start srv-pool.mount; mountpoint /srv/data2; sha256sum -c /root/checks; echo pool-recovered-ok")
            wait(b"pool-recovered-ok")
        send("test ! -S /run/barenas/api.sock; test ! -S /run/barenas-helper.sock")
        send("echo preserved-state-ok")
        wait(b"preserved-state-ok")
        if docker_only and not presets:
            from guest_api import connect
            if remote:
                from guest_ssh import exercise
                exercise(send, wait)
                send("cp /tmp/next.deb /root/next.deb")
                independent()
                send("cd /opt/docker/independent; docker compose ps --status running --services | grep -x worker; cp /root/next.deb /tmp/next.deb; echo independent-worker-ok")
                wait(b"independent-worker-ok")
            send("cd /opt/docker/demo; echo '# native-edit' >>compose.yml; docker compose config -q; sha256sum compose.yml >/tmp/native-check")
            send("dpkg -i /tmp/next.deb; barenas status; sha256sum -c /tmp/native-check; echo reinstall-ok")
            wait(b"reinstall-ok")
            api, guest = connect(send,wait,passwd,"docker")
            containers = {p["Name"]: p for p in api()["Containers"]}
            assert "native-run" in containers
            if remote:
                running = containers["independent-worker-1"]
                assert running["State"] == "running" and "18080" in running["Ports"]
            print("PASS rediscovered native containers after reinstall",flush=True)
        if not deps:
            send("dpkg -i /tmp/next.deb; systemctl is-active barenas; barenas status; sha256sum -c /tmp/state; echo reinstall-ok")
            wait(b"reinstall-ok")
            if power_api:
                from guest_api import connect
                network()
                send("echo network-ok")
                wait(b"network-ok")
                api,guest=connect(send,wait,secrets.token_hex(16),"system/power",setup=True)
                guest("cat /sys/block/vdb/stat >/run/zone-disk; cat /sys/class/rtc/rtc0/wakealarm >/run/zone-alarm; systemctl show barenas -p MainPID >/run/zone-pid")
                # The guest's virtio NIC has no magic packet switch. Only emulate ethtool.
                guest(r"""mv /usr/sbin/ethtool /usr/sbin/ethtool.real; echo d >/run/test-wol; printf '%s\n' '#!/bin/sh' 'if [ "$1" = -s ]; then echo "$4" >/run/test-wol; exit; fi' 'echo "Supports Wake-on: g"' 'echo "Wake-on: $(cat /run/test-wol)"' >/usr/sbin/ethtool; chmod 755 /usr/sbin/ethtool""")
                initial=api(path="power")
                nic=initial["Links"][0]["Name"]
                wol=dict(Action="wol",ID=nic,Enable=True)
                schedule=dict(From="23:00",Until="05:00",Idle=30,Interval=5,Hosts="",WakeTime="08:00",Days="1234567")
                batch=dict(Action="policy",Revision=initial["PolicyRevision"],Changes=[dict(Action="auto",Schedule=schedule),dict(Action="hold",Enable=True)])
                api(dict(batch,Changes=batch["Changes"]+[dict(Action="wol",ID="unknown",Enable=True)]),"power",expected=409)
                assert not api(path="power")["Auto"]
                batch["Changes"].append(wol)
                api(batch,"power")
                guest("systemctl reset-failed barenas; systemctl restart barenas; grep -qx SyslogIdentifier=barenas-auto /etc/systemd/system/barenas-auto.service; systemctl is-active barenas-auto.timer")
                state=api(path="power")
                assert state["Auto"] and state["Hold"] and state["Schedule"]==schedule and state["Links"][0]["Enabled"]
                guest(f"wolunit=/etc/systemd/system/barenas-wol-{nic}.service; mv $wolunit /tmp/original-wol; ln -s /tmp/original-wol $wolunit; sha256sum $wolunit >/tmp/wol.sum")
                partial=dict(batch,Revision=state["PolicyRevision"],Changes=[dict(Action="hold",Enable=False),dict(wol,Enable=False)])
                api(partial,"power",expected="策略已变化")
                partial["Revision"]=api(path="power")["PolicyRevision"]
                api(partial,"power",expected={"applied":1,"error":"电源策略已变化，请刷新"})
                guest("""journalctl -b -u barenas.service -o cat >/run/policy-audit; grep 'module=power action=policy .*success=true .*partial=false' /run/policy-audit; grep 'module=power action=policy .*success=false applied=0 partial=false' /run/policy-audit; grep 'module=power action=policy .*success=false applied=1 partial=true' /run/policy-audit""")
                print("PASS power policy audit for successful, rejected and partial saves",flush=True)
                after=api(path="power")
                assert after["Auto"] and not after["Hold"] and after["Links"][0]["Enabled"]
                guest("test -L $wolunit; sha256sum -c /tmp/wol.sum; mv -Tf /tmp/original-wol $wolunit; echo '# local' >>$wolunit; sha256sum $wolunit >/tmp/wol.sum; systemctl daemon-reload")
                toggle=dict(batch,Revision=after["PolicyRevision"],Changes=[dict(wol,Enable=False)])
                api(toggle,"power",expected="策略已变化")
                guest("sha256sum -c /tmp/wol.sum")
                api(dict(toggle,Revision=api(path="power")["PolicyRevision"]),"power")
                guest("! grep -q '# local' $wolunit || exit 1; grep -q 'wol d$' $wolunit")
                print("PASS simulated WOL, symlink refusal, partial success and refreshed save",flush=True)
                guest("echo '# preserve on failure' >>$wolunit; sha256sum $wolunit >/tmp/wol.sum; mkdir $wolunit.d; printf '[Service]\\nExecStartPost=/bin/false\\n' >$wolunit.d/fail.conf; systemctl daemon-reload")
                api(dict(batch,Revision=api(path="power")["PolicyRevision"],Changes=[wol]),"power",expected="网络唤醒未通过检查")
                guest("sha256sum -c /tmp/wol.sum; grep -qx d /run/test-wol; rm $wolunit.d/fail.conf; systemctl reset-failed ${wolunit##*/}; systemctl daemon-reload")
                print("PASS failed WOL apply restored custom unit and hardware flag",flush=True)
                api(batch,"power",expected="策略已变化")
                guest("unit=/etc/systemd/system/barenas-auto; mkdir $unit.service.d; printf '[Service]\\nNice=5\\n' >$unit.service.d/local.conf; sha256sum $unit.service.d/local.conf >/tmp/drop-in")
                plan=dict(schedule,Idle=5,Until="08:00")
                for suffix in ("service","timer"):
                    request=dict(batch,Changes=[dict(Action="auto",Schedule=plan)],Revision=api(path="power")["PolicyRevision"])
                    guest(f"echo '# local' >>$unit.{suffix}; sha256sum $unit.service $unit.timer /etc/default/barenas-auto >/tmp/native.sum")
                    api(request,"power",expected="策略已变化")
                    guest("sha256sum -c /tmp/native.sum")
                    api(dict(request,Revision=api(path="power")["PolicyRevision"]),"power")
                    assert api(path="power")["Schedule"]==plan
                    guest("sha256sum -c /tmp/drop-in; ! grep -q '# local' $unit.service $unit.timer || exit 1")
                    plan=schedule
                print("PASS refreshed shutdown save, stale service and timer rejection, preserved drop-in",flush=True)
                api(dict(Action="policy",Revision=api(path="power")["PolicyRevision"],Changes=[dict(Action="disable-auto")]),"power")
                assert not api(path="power")["Auto"]
                guest(f"systemctl disable barenas-wol-{nic}.service; mv /usr/sbin/ethtool.real /usr/sbin/ethtool")
                print("PASS policy preflight, combined apply and native rediscovery",flush=True)
                guest("systemctl show barenas -p MainPID >/run/zone-pid")
                zone=api(path="timezone")
                assert "Asia/Shanghai" in zone["Zones"] and zone["Zone"]=="Etc/UTC",zone["Zone"]
                change=dict(From=zone["Zone"],To="Asia/Shanghai")
                api(dict(change,To="../etc"),"timezone",expected="系统不支持该时区")
                assert api(change,"timezone") is None
                local=api(path="timezone")
                assert local["Zone"]=="Asia/Shanghai" and local["Local"].endswith(" CST")
                guest("""test "$(timedatectl show -p Timezone --value)" = Asia/Shanghai; journalctl -b -u 'barenas-helper@*' | grep 'module=timezone action=apply.*success=true'""")
                guest("timedatectl set-timezone Europe/Paris")
                api(dict(From="Asia/Shanghai",To="UTC"),"timezone",expected="时区已变化")
                assert api(path="timezone")["Zone"]=="Europe/Paris"
                api(dict(From="Europe/Paris",To="Asia/Shanghai"),"timezone")
                guest("cmp /sys/block/vdb/stat /run/zone-disk; cmp /sys/class/rtc/rtc0/wakealarm /run/zone-alarm; systemctl show barenas -p MainPID | cmp - /run/zone-pid")
                print("PASS timezone write, audit, external change, unchanged service, data disk and alarm",flush=True)
                api(dict(Action="invalid"),expected=400)
                guest("grep -qw mem /sys/power/state; echo +20 >/sys/class/rtc/rtc0/wakealarm; cat /sys/class/rtc/rtc0/wakealarm")
                assert api(dict(Action="suspend")) is None
                wait(b"PM: suspend entry")
                wait(b"PM: suspend exit")
                guest("systemctl is-active barenas; barenas status")
                assert api(path="session")["username"]=="test"
                print("PASS HTTP 204, guest suspend, RTC wake and session recovery",flush=True)
                assert api(dict(Action="reboot")) is None
                login()
                network()
                guest("systemctl is-system-running --wait || test $(systemctl is-system-running) = degraded; systemctl is-active barenas")
                assert api(path="session")["username"]=="test"
                assert api(path="timezone")["Zone"]=="Asia/Shanghai"
                print("PASS timezone persisted",flush=True)
                assert api(dict(Action="poweroff")) is None
                wait(b"Power down")
                print("PASS HTTP 204 before reboot and poweroff, session retained",flush=True)
                sys.exit(0)
            # Only the disposable guest receives the power command.
            request = """perl -MIO::Socket::UNIX -e '$s=IO::Socket::UNIX->new(Peer=>"/run/barenas-helper.sock") or die; print $s q({"System":"poweroff"}); print scalar <$s>'"""
            send("flock /run/barenas-storage.lock " + request + " | grep error; echo power-lock-ok")
            wait(b"power-lock-ok")
            send(request.replace("poweroff", "reboot") + " | grep -Fx '{}'; echo restart-accepted-ok")
            wait(b"restart-accepted-ok")
            login()
            send("systemctl is-system-running --wait || test $(systemctl is-system-running) = degraded; systemctl is-active barenas; barenas status; echo restart-ready-ok")
            wait(b"restart-ready-ok")
            send(request + " | grep -Fx '{}'; echo power-accepted-ok")
            wait(b"power-accepted-ok")
            wait(b"Power down")
            print("PASS power lock, guest reboot, status and poweroff",flush=True)
    finally:
        vm.kill()
