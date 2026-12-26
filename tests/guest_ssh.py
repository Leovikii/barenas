"""Verify native maintenance inside the disposable, isolated Docker guest."""
from pathlib import Path
import re
import socket
import subprocess
import tempfile


def exercise(send, wait):
    with tempfile.TemporaryDirectory() as tmp:
        key = Path(tmp,"id")
        hosts = Path(tmp,"hosts")
        subprocess.run(["ssh-keygen","-q","-t","ed25519","-N","","-C","fixture","-f",key],check=True)
        pub = key.with_suffix(".pub").read_text().strip()
        send("DEBIAN_FRONTEND=noninteractive apt-get -qy --no-install-recommends install openssh-server; systemctl start ssh; echo ssh-ready-ok")
        wait(b"ssh-ready-ok")
        send("mkdir -p -m 700 /root/.ssh; echo 'restrict "+pub+"' >>/root/.ssh/authorized_keys; chmod 600 /root/.ssh/authorized_keys; cat /etc/ssh/ssh_host_ed25519_key.pub; echo host-key-ok")
        host = re.search(rb"ssh-ed25519 [A-Za-z0-9+/=]+",wait(b"host-key-ok",True))
        assert host
        hosts.write_bytes(b"[127.0.0.1]:2222 "+host[0]+b"\n")
        subprocess.run(["ssh","-F","/dev/null","-o","BatchMode=yes","-o","IdentitiesOnly=yes",
                        "-o","StrictHostKeyChecking=yes","-o",f"UserKnownHostsFile={hosts}",
                        "-o","HostKeyAlgorithms=ssh-ed25519","-i",key,"-p","2222","root@127.0.0.1","sh -se"],
                       input=b"""cd /opt/docker/independent
test ! -e /usr/bin/barenas
docker compose config -q
docker compose pull -q
docker compose up -d --wait
old=$(docker compose ps -q worker)
test -n "$old"
echo '    restart: unless-stopped' >>compose.yml
docker compose up -d --wait
new=$(docker compose ps -q worker)
test -n "$new" && test "$new" != "$old" || exit 1
docker compose ps
""",timeout=120,check=True)
    print("PASS SSH pull and recreate with controller removed",flush=True)
    # A temporary listener in the worker's network namespace needs no extra image.
    send("""cd /opt/docker/independent; pid=$(docker inspect -f '{{.State.Pid}}' "$(docker compose ps -q worker)"); nsenter -t "$pid" -n perl -MIO::Socket::INET -e 'my $s=IO::Socket::INET->new(LocalPort=>8000,Listen=>4) or die; print "listening-ok\\n"; while(my $c=$s->accept()){print $c "fixture";close $c}' & listener=$!""")
    wait(b"listening-ok")
    def reachable():
        try:
            with socket.create_connection(("127.0.0.1",18080),timeout=5) as conn:
                return conn.makefile("rb").read()==b"fixture"
        except (ConnectionError, TimeoutError):
            return False
    assert reachable()
    send("nft add table inet fixture; nft 'add chain inet fixture input {type filter hook input priority 0;}'; nft 'add rule inet fixture input tcp dport 18080 counter drop'; echo input-ok")
    wait(b"input-ok")
    assert reachable(), "Docker did not forward via DNAT"
    send("nft 'add chain inet fixture pre {type filter hook prerouting priority -110;}'; nft 'add rule inet fixture pre tcp dport 18080 counter drop'; echo pre-ok")
    wait(b"pre-ok")
    assert not reachable()
    send("nft list chain inet fixture pre | grep -E 'counter packets [1-9]'; nft delete table inet fixture; echo filtered-ok")
    wait(b"filtered-ok")
    assert reachable()
    send('kill "$listener"; echo listener-ended-ok')
    wait(b"listener-ended-ok")
    print("PASS Docker published port, input-only limitation and pre-DNAT filtering",flush=True)
