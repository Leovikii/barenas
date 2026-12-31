from guest_api import connect


def conflicts(send,wait,password):
    api,guest=connect(send,wait,password,"docker")
    for name,port in (("qbittorrent",8080),("peerbanhelper",9898)):
        guest("""perl -MIO::Socket::INET -e 'my $s=IO::Socket::INET->new(LocalPort=>%d,Listen=>4) or die; sleep 90' & listener=$!; sleep 1""" % port)
        req=dict(Action="deploy",Template=name)
        if name=="qbittorrent":
            req["Disk"]="/srv/data1"
            req["Credentials"]=dict(Username="admin", Password="Qb!"+password)
        api(req,expected="端口已占用")
        guest('kill "$listener"')
    guest("""perl -MIO::Socket::INET -e 'my $s=IO::Socket::INET->new(LocalPort=>6881,Listen=>4) or die; sleep 360' & listener=$!; sleep 1""")
    print("PASS web port conflicts",flush=True)


def exercise(send, wait, password):
    api, guest = connect(send, wait, password, "docker")
    guest("test -s /etc/apt/keyrings/barenas-docker.asc; test -s /etc/apt/sources.list.d/barenas-docker.sources; test $(stat -c %a /etc/apt/keyrings) = 755")
    state = api(path="docker?presets")
    assert state["Space"]["/srv/data1"] > 0 and state["Space"]["/opt/docker/"] > 0
    assert not state["ListError"]
    q = dict(Action="deploy", Template="qbittorrent", Disk="/srv/data1")
    api(dict(q, Disk="/etc"), expected="挂载目录不可用")
    api(dict(q, Cache="/srv/absent"), expected="挂载目录不可用")
    api(dict(q, Template="dockge"), expected="预设无效")
    guest("mkdir /opt/docker/qbittorrent; echo keep >/opt/docker/qbittorrent/compose.yml")
    api(q, expected="名称冲突")
    guest("grep -qx keep /opt/docker/qbittorrent/compose.yml")
    guest("""perl -MIO::Socket::INET -e 'my $s=IO::Socket::INET->new(LocalPort=>5001,Listen=>4) or die; sleep 90' & listener=$!; sleep 1""")
    dockge = dict(Action="deploy", Template="dockge")
    api(dockge, expected="端口已占用")
    guest('kill "$listener"')
    for _ in range(2):
        api(dockge, expected="可手动重试")
    guest('test "$(find /opt/docker -path "/opt/docker/.dockge-*/compose.yml" | wc -l)" = 0')
    guest("test -s /opt/docker/dockge/compose.yml; ! runuser -u barenas -- docker ps || exit 1")

    print("PASS missing mounts, conflicts, pull retry and socket isolation", flush=True)


def missing_volume(send, wait, password):
    api, guest = connect(send, wait, password, "docker")
    disk = next(d for d in api(path="storage") if "/srv/data1" in d["mountpoints"])
    unmount = dict(action="unmount",name=disk["name"],id=disk["uuid"],size=disk["size"],fs="ext4",target="/srv/data1")
    guest("mkdir /srv/data1/Downloads; echo test >/srv/data1/Downloads/keep; docker run -d --name bindtest --restart unless-stopped --mount type=bind,source=/srv/data1/Downloads,target=/data localhost:5000/localdemo /usr/bin/sleep 3600")
    api(unmount,"storage",expected="移除相关容器")
    api(dict(Action="disable"))
    api(unmount,"storage",expected="请先启动 Docker")
    guest("if systemctl is-active --quiet docker.service docker.socket || systemctl is-enabled --quiet docker.service docker.socket; then exit 1; fi; systemctl stop srv-data1.mount; test ! -e /srv/data1/Downloads")
    api(dict(Action="enable"))
    guest("systemctl is-enabled docker.service; systemctl is-enabled docker.socket; test ! -e /srv/data1/Downloads; docker rm -f bindtest; systemctl start srv-data1.mount; grep -qx test /srv/data1/Downloads/keep")
    assert any("/srv/data1" in d["mountpoints"] for d in api(path="storage"))
    print("PASS missing volume and Docker restart, no fallback",flush=True)

def redeploy(send,wait,password):
    api,guest=connect(send,wait,password,"docker")
    for name in ("openlist","qbittorrent"):
        def settings():
            return api(path="docker?presets")["Settings"][name]
        before=settings()
        assert before["Disk"]=="/srv/data1"
        old=dict({k:before[k] for k in ('Revision','Disk','Cache','Subpath')},Template=name,Action="redeploy")
        moved=dict(old,Disk="/srv/data2",Subpath="Media" if name=="qbittorrent" else "")
        if name=="qbittorrent":
            api(dict(old,Disk="/srv/data2"),expected="下载缓存与完成目录不能重叠")
        guest(f"cd /opt/docker/{name}; echo keep >data-marker; cp compose.yml /tmp/original.yml; echo '# external' >>compose.yml")
        api(moved,expected="项目已变化")
        guest("cmp -s compose.yml /tmp/original.yml && exit 1; cp /tmp/original.yml compose.yml")
        if name=="openlist":
            # Fail the next up only, so the original project can be restored.
            guest("""sed -i '2i case "$*" in *" up -d --wait") if test -f /opt/docker/fail-up; then mv /opt/docker/fail-up /opt/docker/failed-up; exit 1; fi;; esac' /usr/local/lib/docker/cli-plugins/docker-compose; touch /opt/docker/fail-up""")
            api(dict(old,Disk="/srv/data2"),expected="已恢复原配置")
            guest("test -f /opt/docker/failed-up; cmp compose.yml /tmp/original.yml")
            assert settings()==before
            print("PASS failed redeployment rollback",flush=True)
            guest("""sed -i '2i case "$*" in *" up -d --wait") if test -f /opt/docker/fail-both; then exit 1; fi;; esac' /usr/local/lib/docker/cli-plugins/docker-compose; touch /opt/docker/fail-both""")
            api(moved,expected="配置已恢复，请检查容器状态")
            guest("rm /opt/docker/fail-both; cmp compose.yml /tmp/original.yml; grep -qx keep data-marker")
            assert settings()==before
            print("PASS failed container rollback retains original Compose",flush=True)
        else:
            guest("""sed -i '2i case "$*" in *" exec -T qbittorrent test -r "*) if test -f /opt/docker/fail-ready; then exit 1; fi;; esac' /usr/local/lib/docker/cli-plugins/docker-compose; touch /opt/docker/fail-ready""")
            api(moved,expected="WebUI 未就绪")
            guest("rm /opt/docker/fail-ready; cmp compose.yml /tmp/original.yml; grep -qx keep data-marker")
            assert settings()==before
            print("PASS readiness timeout and rollback",flush=True)
        api(moved)
        assert settings()["Disk"]=="/srv/data2"
        api(old,expected="项目已变化")
        api(dict(old,Revision=settings()["Revision"]))
        guest("grep -qx keep data-marker; test ! -e compose.yml.bak")
        assert settings()==before
    # PRE_RELEASE_COMPAT W33: Alpha.1/2 bridge switch, rollback and rediscovery. Remove before 0.1.0.
    guest("kill $listener || true")
    guest("""cd /opt/docker/qbittorrent; cp compose.yml /tmp/host.yml; sed -i '/network_mode: host/c\\    ports:\\n      - "8080:8080"\\n      - "6881:6881"\\n      - "6881:6881/udp"' compose.yml; docker compose up -d --wait </dev/null""")
    bridge=settings()
    assert bridge["Bridge"] and bridge["Revision"]!=before["Revision"]
    guest("grep -q ports: compose.yml")
    switch=dict(old,Revision=bridge["Revision"])
    guest("touch /opt/docker/fail-up")
    api(switch,expected="已恢复原配置")
    assert settings()==bridge
    guest("docker compose port qbittorrent 8080 | grep -q ':8080$'")
    api(switch)
    assert settings()==before
    guest("cmp compose.yml /tmp/host.yml; grep -qx keep data-marker")
    print("PASS explicit bridge to host switch",flush=True)
    guest("""cd /opt/docker/peerbanhelper; echo keep > data/marker; cp compose.yml /tmp/pbh.yml; sed -i '/network_mode: host/c\\    ports:\\n      - "9898:9898"' compose.yml; docker compose up -d --wait </dev/null""")
    def peerban():
        state=api(path="docker?presets")
        assert "peerbanhelper" not in (state["Settings"] or {})
        return next(c for c in state["Containers"] if c.get("App")=="peerbanhelper")
    assert "9898->9898/tcp" in peerban()["Ports"]
    guest("cp /tmp/pbh.yml compose.yml; docker compose up -d --wait </dev/null; grep -qx keep data/marker; cd /opt/docker/qbittorrent")
    import time
    for _ in range(45):
        if peerban().get("HostPort")=="9898":
            break
        time.sleep(2)
    else:
        raise AssertionError("PeerBanHelper host listener not rediscovered")
    # Javalin listens before the first-run API routes are registered.
    guest("""cd /opt/docker/peerbanhelper; for i in $(seq 1 60); do docker compose logs --no-color 2>&1 | grep -q 'initialize required' && break; sleep 2; done; docker compose logs --no-color 2>&1 | grep -q 'initialize required'; cd /opt/docker/qbittorrent""")
    print("PASS native PeerBanHelper bridge to host rediscovery",flush=True)
    guest("cd /opt/docker/qbittorrent; docker compose exec -T qbittorrent cat /vuetorrent/version.txt </dev/null")
    print("PASS redeploy and stale revision, offline VueTorrent",flush=True)
    guest("docker image inspect --format '{{.Id}}' lscr.io/linuxserver/qbittorrent:latest")
    guest("docker run --pull never -d --name uncached --network none -e DOCKER_MODS=ghcr.io/vuetorrent/vuetorrent-lsio-mod:latest lscr.io/linuxserver/qbittorrent:latest")
    guest("""for i in $(seq 1 45); do docker logs uncached 2>&1 | grep -q 'not found in modcache' && break; sleep 2; done; docker logs uncached 2>&1 | grep 'not found in modcache'; if docker exec uncached test -r /vuetorrent/public/index.html; then exit 1; fi; docker rm -f uncached""")
    print("PASS offline first start without Mod cache",flush=True)
