from guest_api import connect


def exercise(send, wait, password):
    api, guest = connect(send, wait, password, "docker")
    state = api(path="docker?presets")
    assert state["Space"]["/srv/data1"] > 0 and state["Space"]["/opt/docker/"] > 0
    assert not state["ListError"]
    q = dict(Action="deploy", Template="qbittorrent", Disk="/srv/data1")
    api(dict(q, Disk="/etc"), "preview/docker", expected="挂载目录不可用")
    api(dict(q, Cache="/srv/absent"), expected="挂载目录不可用")
    api(dict(q, Template="dockge"), expected="预设无效")
    guest("mkdir /opt/docker/qbittorrent; echo keep >/opt/docker/qbittorrent/compose.yml")
    api(q, expected="名称冲突")
    guest("grep -qx keep /opt/docker/qbittorrent/compose.yml")
    guest("""perl -MIO::Socket::INET -e 'my $s=IO::Socket::INET->new(LocalPort=>5001,Listen=>4) or die; sleep 90' & listener=$!; sleep 1""")
    dockge = dict(Action="deploy", Template="dockge")
    api(dockge, "preview/docker", expected="端口已占用")
    guest('kill "$listener"')
    preview = api(dockge, "preview/docker")
    assert preview["Actions"][-1] == "docker compose up -d --wait"
    assert not any("pull" in action for action in preview["Actions"])
    for _ in range(2):
        api(dockge, expected="部署失败，可重试")
    guest('test "$(find /opt/docker -path "/opt/docker/.dockge-*/compose.yml" | wc -l)" = 2')
    guest("test ! -e /opt/docker/dockge; ! runuser -u barenas -- docker ps || exit 1")
    assert api(dockge, "preview/docker")["Files"]
    print("PASS missing mounts, conflicts, pull retry and socket isolation", flush=True)


def missing_volume(send, wait, password):
    api, guest = connect(send, wait, password, "docker")
    disk = next(d for d in api(path="storage") if "/srv/data1" in d["mountpoints"])
    unmount = dict(action="unmount",name=disk["name"],id=disk["uuid"],size=disk["size"],fs="ext4",target="/srv/data1")
    guest("mkdir /srv/data1/Downloads; echo test >/srv/data1/Downloads/keep; docker run -d --name bindtest --restart unless-stopped --mount type=bind,source=/srv/data1/Downloads,target=/data localhost:5000/localdemo /usr/bin/sleep 3600")
    api(unmount,"storage/preview",expected="移除相关容器")
    api(dict(Action="disable"))
    api(unmount,"storage/preview",expected="请先启动 Docker")
    guest("if systemctl is-active --quiet docker.service docker.socket || systemctl is-enabled --quiet docker.service docker.socket; then exit 1; fi; systemctl stop srv-data1.mount; test ! -e /srv/data1/Downloads")
    api(dict(Action="enable"))
    guest("systemctl is-enabled docker.service; systemctl is-enabled docker.socket; test ! -e /srv/data1/Downloads; docker rm -f bindtest; systemctl start srv-data1.mount; grep -qx test /srv/data1/Downloads/keep")
    api(unmount,"storage/preview")
    print("PASS missing volume and Docker restart, no fallback",flush=True)
