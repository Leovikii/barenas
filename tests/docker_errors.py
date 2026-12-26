"""Fault injection for the disposable guest's preformatted data volume."""
from guest_api import connect

def exercise(send, wait, password, presets=False, pool=False):
    api,guest=connect(send,wait,password,"docker")
    state = api()
    assert state["Space"]["/srv/data1"] > 0 and state["Space"]["/opt/docker/"] > 0
    q = next(p for p in state["Projects"] if p["Name"] == "qbittorrent")
    action = dict(Name=q["Name"], Revision=q["Revision"], Action="update")
    if presets:
        guest("cd /opt/docker/qbittorrent; echo '# keep' >>config/qBittorrent/qBittorrent.conf; sha256sum config/qBittorrent/* >/tmp/config-check")
        target,folder=("pool","Downloads") if pool else ("data2","bt/cache")
        path=f"/srv/{target}/{folder}"
        guest(f"mountpoint /srv/{target}; echo keep >{path}/keep; systemctl stop srv-data2.mount")
        api(action, expected="挂载目录不可用")
        guest(f"test ! -e {path}; systemctl start srv-{target}.mount; grep -qx keep {path}/keep")
        api(action, expected="拉取失败")
        guest("sha256sum -c /tmp/config-check")
        print(f"PASS missing {target}, no fallback, preserved user settings",flush=True)
        return
    guest("systemctl stop srv-data1.mount")
    api(action, expected="挂载目录不可用")
    guest("test ! -e /srv/data1/Downloads; systemctl start srv-data1.mount; mountpoint /srv/data1")
    guest("mkdir -m 0700 /srv/data1/Downloads; echo test > /srv/data1/Downloads/keep")
    api(action, expected="无法写入")
    guest("test $(stat -c %u /srv/data1/Downloads) = 0; chown 911:911 /srv/data1/Downloads")
    guest("mountpoint /srv/data1; n=$(stat -f -c %a /srv/data1); b=$(stat -f -c %S /srv/data1); fallocate -l $((n*b)) /srv/data1/full; test $(stat -f -c %a /srv/data1) = 0")
    api(action, expected="空间不足")
    guest("rm /srv/data1/full; grep -qx test /srv/data1/Downloads/keep")
    guest("echo '# external' >>/opt/docker/qbittorrent/compose.yml")
    api(action, expected="已变化")
    guest("grep -qx '# external' /opt/docker/qbittorrent/compose.yml")
    create = dict(Action="save", Name="subdirs", Template="qbittorrent", Cache="/srv/data1", Disk="/srv/data1", Directory="Library/TV Show")
    api(dict(create, CacheDirectory="Library"), expected="重叠")
    api(dict(create, CacheDirectory="../bad"), expected="挂载目录不可用")
    api(dict(create, CacheDirectory="Cache"))
    guest("grep -q '/srv/data1/Library/TV Show' /opt/docker/subdirs/compose.yml; grep -q '/srv/data1/Cache' /opt/docker/subdirs/compose.yml; test ! -e /srv/data1/Cache")
    print("PASS missing mount, UID, full volume, external edits, nested paths", flush=True)
    def occupy(port):
        send(f"""perl -MIO::Socket::INET -e 'my $s=IO::Socket::INET->new(LocalAddr=>"127.0.0.1",LocalPort=>{port},Listen=>1) or die; print "busy-{port}\\n"; sleep 180' & owner{port}=$!""")
        wait(f"busy-{port}".encode())
    occupy(8080)
    state=api()
    assert state["PortBusy"] and not state["AlternateBusy"]
    preset=dict(Action="save",Name="porttest",Template="qbittorrent",Disk="/srv/data1")
    api(preset,expected="端口已占用")
    api(dict(preset,Alternate=True))
    guest("grep -q '8081:8081' /opt/docker/porttest/compose.yml; grep -q 'WEBUI_PORT: .8081.' /opt/docker/porttest/compose.yml")
    occupy(8081)
    assert api()["AlternateBusy"]
    api(dict(preset,Name="portblocked",Alternate=True),expected="端口已占用")
    guest('test ! -d /opt/docker/portblocked; kill "$owner8080" "$owner8081"')
    state=api()
    assert not state["PortBusy"] and not state["AlternateBusy"]
    print("PASS 8080 conflict, 8081 mapping, both ports busy and release",flush=True)

def missing_volume(send, wait, password):
    api,guest=connect(send,wait,password,"docker")
    disk=next(d for d in api(path="storage") if "/srv/data1" in d["mountpoints"])
    unmount=dict(action="unmount",name=disk["name"],id=disk["uuid"],size=disk["size"],fs="ext4",target="/srv/data1")
    api(dict(Action="deploy",Name="bindtest",yaml="""services:
  worker:
    image: localhost:5000/localdemo:latest
    command: [/usr/bin/sleep, '3600']
    restart: unless-stopped
    volumes:
      - type: bind
        source: /srv/data1/Downloads
        target: /data
        bind:
          create_host_path: false
"""))
    item=next(p for p in api()["Projects"] if p["Name"]=="bindtest")
    project=dict(Name="bindtest",Revision=item["Revision"])
    api(unmount,"storage/preview",expected="移除相关容器")
    api(dict(Action="stop-engine"))
    api(unmount,"storage/preview",expected="请先启动 Docker")
    guest("if systemctl is-active --quiet docker.service docker.socket; then exit 1; fi; systemctl stop srv-data1.mount; test ! -e /srv/data1/Downloads")
    api(dict(Action="start-engine"))
    guest('cd /opt/docker/bindtest; docker compose ps -a; test -z "$(docker compose ps --status running -q)"; test ! -e /srv/data1/Downloads')
    for action in ("start","restart","update","delete"):
        api(dict(project,Action=action),expected="挂载目录不可用")
    logs=api(path="logs?project=bindtest")
    assert not logs["Error"] and isinstance(logs["Lines"],list),logs
    api(dict(project,Action="stop"))
    api(dict(project,Action="down"))
    guest('test -z "$(docker compose ps -aq)"; test -f compose.yml; cd /; test ! -e /srv/data1/Downloads; systemctl start srv-data1.mount; grep -qx test /srv/data1/Downloads/keep')
    print("PASS offline unmount blocked, missing disk logs, stop and down",flush=True)
    api(dict(project,Action="delete"))
    api(unmount,"storage/preview")
    print("PASS missing volume and Docker restart, no fallback, native files retained",flush=True)
