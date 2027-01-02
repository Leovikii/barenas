"""Inject failures only on the extra disposable QEMU disks."""
from concurrent.futures import ThreadPoolExecutor
from guest_api import connect

def exercise(send, wait, password):
    api,guest=connect(send,wait,password,"storage")
    other,_=connect(send,wait,password,"storage")
    def volume(i):
        d=next(row for row in api() if row["type"]=="disk" and row["wwn"]==f"0x500000000000000{i}")
        assert d["size"]==768<<20 and not d["mountpoints"]
        return dict(action="format",name=d["name"],id=d["wwn"],size=d["size"],fs="ext4",target="")
    def preview(v,client=api):
        return dict(token=client(v,"storage/preview")["token"])
    guest('iface=$(basename "$(dirname /sys/class/net/*/device)"); ip addr add 169.254.42.2/16 dev "$iface"')
    addresses=[a for link in api(path="interfaces") for a in link["Addresses"]]
    assert "10.0.2.15/24" in addresses and "169.254.42.2/16" not in addresses
    guest('ip addr del 169.254.42.2/16 dev "$iface"')
    print("PASS: link-local address filtered",flush=True)
    raw=volume(6)
    guest("mkfs.ext4 -q /dev/disk/by-id/wwn-0x5000000000000006; udevadm settle")
    old=next(d for d in api() if d["name"]==raw["name"])
    assert old["canFormat"] and old["uuid"]
    raw.update(fs="xfs")
    stale=preview(raw)
    guest("printf 'label: dos\\n,256M,7\\n,,83\\n' | sfdisk --wipe always /dev/disk/by-id/wwn-0x5000000000000006; udevadm settle")
    guest("mkfs.ext4 -q /dev/disk/by-id/wwn-0x5000000000000006-part2; udevadm settle")
    api(stale,"storage/apply","已变化")
    parts=[p for p in api() if p["pkname"]==raw["name"]]
    assert len(parts)==2 and parts[1]["uuid"]
    guest(f"""echo 'PARTUUID="{parts[1]['partuuid']}" /srv/reserved ext4 noauto 0 0' >>/etc/fstab""")
    assert next(p for p in api() if p["name"]==raw["name"])["blocked"]=="fstab"
    api(raw,"storage/preview","fstab")
    guest("sed -i '/reserved/d' /etc/fstab")
    api(preview(raw),"storage/apply")
    new,=[d for d in api() if d["pkname"]==raw["name"]]
    assert next(d for d in api() if d["name"]==raw["name"])["pttype"]=="gpt"
    assert new["fstype"]=="xfs" and new["uuid"]!=old["uuid"] and not new["mountpoints"]
    print("PASS: stale plan rejected, quoted PARTUUID protected, MBR multi-partition to single GPT XFS",flush=True)
    bad=volume(3)
    for binary,msg in [("sfdisk","分区未能确认"),("mkfs.ext4","格式化未能确认")]:
        guest(f"tool=$(readlink -f /usr/sbin/{binary}); mount --bind /usr/bin/false \"$tool\"")
        body=preview(bad)
        api(body,"storage/apply",msg)
        guest('umount "$tool"')
        api(body,"storage/apply","过期")
    guest("test ! -e /srv/test3; ! grep -q /srv/test3 /etc/fstab || exit 1")
    assert any(r["pkname"]==bad["name"] and not r["fstype"] for r in api())
    print("PASS: partition and format failures, no automatic retry",flush=True)
    v=volume(4)
    initial=preview(v)
    other(initial,"storage/apply","过期")
    def apply(client,body):
        conflict=client(body,"storage/apply",expected=None)
        if conflict is None:
            return True
        assert any(x in conflict for x in ("已有任务正在执行","已有存储操作","设备","身份","确认无效"))
        return False
    second=preview(v,other)
    with ThreadPoolExecutor(2) as pool:
        results=list(pool.map(apply,[api,other],[initial,second]))
    assert sorted(results)==[False,True],results
    part4, = [row for row in api() if row["pkname"]==v["name"]]
    assert part4["uuid"] and not part4["mountpoints"]
    guest(f"test ! -e /srv/test4; ! grep -q {part4['uuid']} /etc/fstab || exit 1")
    print("PASS: unshared token and concurrent format requests",flush=True)
    v.update(fs="xfs")
    stale=preview(v)
    guest(f"echo UUID={part4['uuid']} /srv/reserved ext4 noauto 0 0 >>/etc/fstab")
    api(stale,"storage/apply","fstab")
    guest("sed -i '/srv\\/reserved/d' /etc/fstab")
    api(stale,"storage/apply","过期")
    api(preview(v),"storage/apply")
    updated,=[row for row in api() if row["pkname"]==v["name"]]
    assert updated["fstype"]=="xfs" and not updated["mountpoints"] and updated["uuid"]!=part4["uuid"]
    assert updated["partuuid"]!=part4["partuuid"]
    print("PASS: fstab reference, renewed PARTUUID, ext4 to XFS",flush=True)
    interrupted=volume(5)
    guest('dev=/dev/disk/by-id/wwn-0x5000000000000005; mkfs.ext4 -q -E offset=1048576 "$dev" 65536; test "$(blkid -p -O 1048576 -s TYPE -o value "$dev")" = ext4')

    body=preview(interrupted)
    # Hold the real formatter at entry so disconnection cannot race request delivery.
    guest("""tool=$(readlink -f /usr/sbin/mkfs.ext4); mkdir /usr/local/fixture; cp "$tool" /usr/local/fixture/mkfs.ext4; printf '%s\\n' '#!/bin/sh' 'touch /run/format-ready' 'for i in $(seq 1 30); do if test -f /run/continue; then exec /usr/local/fixture/mkfs.ext4 "$@"; fi; sleep 1; done' 'exit 1' >/usr/local/fixture/gate; chmod 755 /usr/local/fixture/gate; mount --bind /usr/local/fixture/gate "$tool" """)
    api(body,"storage/apply",disconnect_after="for i in $(seq 1 60); do test -f /run/format-ready && break; sleep 1; done; test -f /run/format-ready")
    guest('types=$(wipefs --noheadings -o TYPE "$dev-part1") && test -z "$types"')
    guest('touch /run/continue; flock -w 60 /run/barenas-storage.lock true; umount "$tool"; ! grep -q /srv/failure /etc/fstab || exit 1')
    api(body,"storage/apply","过期")
    part=next(row for row in api() if row["pkname"]==interrupted["name"])
    assert part["fstype"]=="ext4" and part["uuid"] and not part["mountpoints"]
    guest(f"""test "$(blkid -p -s UUID -o value "$dev-part1")" = "{part['uuid']}" """)
    print("PASS: stale ext4 signature at 1 MiB removed before mkfs, new UUID verified",flush=True)
    mount=dict(action="mount",name=part["name"],id=part["uuid"],size=part["size"],fs="ext4",target="/srv/recovery")
    guest(f"mount UUID={part['uuid']} /mnt; echo existing >/mnt/marker; sha256sum /mnt/marker | sed s,/mnt/,/srv/recovery/, >/root/original; umount /mnt")
    api(dict(mount,target="/srv/data"))
    api(dict(mount,action="unmount",target="/srv/data"))
    api(mount)
    guest("sha256sum -c /root/original")
    assert any(r["uuid"]==part["uuid"] and "/srv/recovery" in r["mountpoints"] for r in api())
    print("PASS: disconnect during format, no implicit mount, same UUID recovered",flush=True)
    def change(members,policy):
        current,=api(path="storage/pools")
        current.update(members=members,policy=policy)
        target=current["target"]
        edit=dict(action="update",target=target,id=target,fs="mergerfs",pool=current)
        api(edit)
        updated,=api(path="storage/pools")
        assert updated["mounted"] and updated["members"]==members and updated["policy"]==policy
    # This guest has no Samba binaries. A leftover configuration cannot block a volume edit.
    guest("test ! -e /usr/sbin/smbd; test ! -e /etc/samba/smb.conf; mkdir -p /etc/samba; echo '[global]' >/etc/samba/smb.conf")
    original=["/srv/data1","/srv/data2"]
    change(original+["/srv/recovery"],"mfs")
    guest("cmp /srv/pool/marker /srv/recovery/marker")
    change(original,"epmfs")
    guest("rm /etc/samba/smb.conf")
    print("PASS: stale Samba configuration without smbd",flush=True)
    guest("test ! -e /srv/pool/marker; sha256sum -c /root/original")
    print("PASS: existing data preserved through pool addition, policy change and removal",flush=True)
