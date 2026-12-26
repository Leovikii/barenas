"""Run with unshare -Ur python3 tests/lan.py in WSL Debian 13."""
from http.client import HTTPConnection
from pathlib import Path
import json
import os
import secrets
import subprocess as sp
import sys
import tempfile
import time


def network():
    os.unshare(os.CLONE_NEWNET)
    return os.open("/proc/self/ns/net", os.O_RDONLY)


def ip(*args):
    sp.run(["ip", *args], check=True)


server = network()
ip("link", "set", "lo", "up")
Path("/proc/sys/net/ipv4/ip_unprivileged_port_start").write_text("0\n")


def link(index):
    client = network()
    os.setns(server)
    interface = f"lan{index}"
    ip("link", "add", interface, "type", "veth", "peer", "name", "eth0",
       "netns", f"/proc/{os.getpid()}/fd/{client}")
    for side, ns, dev in [(1,server,interface),(2,client,"eth0")]:
        os.setns(ns)
        ip("link", "set", dev, "up")
        ip("addr", "add", f"192.0.2.{index*4+side}/30", "dev", dev)
        ip("-6", "addr", "add", f"2001:db8:{index}::{side}/64", "dev", dev, "nodad")
    os.setns(server)
    return client


class Client:
    cookie = ""

    def __init__(self, ns, host):
        self.ns = ns
        self.host = host
        self.origin = "http://" + (f"[{host}]" if ":" in host else host)

    def request(self, path, method="GET", data=None, status=200):
        c = HTTPConnection(self.host, 80, timeout=5)
        os.setns(self.ns)
        try:
            c.connect()
        finally:
            os.setns(server)
        c.request(method, "/api/v1/"+path, json.dumps(data) if data else None,
                  {"Origin":self.origin, "Cookie":self.cookie, "Content-Type":"application/json"})
        res = c.getresponse()
        assert res.status == status, (self.host, path, res.status)
        if method=="POST" and status==200:
            self.cookie = res.getheader("Set-Cookie").split(";")[0]
            tokens.append(self.cookie.split("=",1)[1])
        if path=="events" and status==200:
            self.stream = res
            self.sample()
            return
        body = res.read()
        c.close()
        if body:
            return json.loads(body)

    def sample(self):
        for _ in range(20):
            line = self.stream.readline()
            assert line, "stream closed early"
            if line == b"event: overview.updated\n":
                return json.loads(self.stream.readline().removeprefix(b"data: "))["sampledAt"]
        raise AssertionError("missing sample")

    def revoked(self):
        # Keep the original cookie to test replay after revocation.
        deadline = time.monotonic()+3
        while self.stream.read1(8192):
            assert time.monotonic() < deadline, "SSE still open"
        for path in ("overview", "events"):
            self.request(path, status=401)


def reconnect(client):
    proc = Path("/proc",str(process.pid))
    def snapshot():
        rss = int((proc/"statm").read_text().split()[1]) * os.sysconf("SC_PAGE_SIZE") // 1024
        return len(list((proc/"fd").iterdir())), rss
    samples = []
    times = []
    for _ in range(5):
        for _ in range(1000):
            client.request("events")
            client.stream.close()
            start = time.perf_counter()
            client.request("overview")
            times.append(1000*(time.perf_counter()-start))
        time.sleep(.2)
        samples.append(snapshot())
    print("5000 SSE reconnects (FD, RSS KiB)", samples, "overview P95 ms",round(sorted(times)[4749],3))
    assert samples[-1][0] <= samples[0][0]+1, "open descriptors grew"


def cli(action, answer=""):
    return sp.run([binary, action], input=answer, capture_output=True, text=True,
                  env=env, timeout=8, check=True).stdout.strip()


def exercise():
    for _ in range(100):
        if (work/"api.sock").exists():
            break
        time.sleep(.05)
    assert "[::]:80" in cli("status")
    a, b, guest = link(0), link(1), link(2)
    ipv4 = Client(a,"192.0.2.1")
    ipv6 = Client(b,"2001:db8:1::1")
    outsiders = [Client(guest,"192.0.2.9"), Client(guest,"2001:db8:2::1")]
    for client in outsiders:
        assert client.request("setup")["required"]
    sp.run(["nft","-f","-"], input=b"""table inet lab {
 chain input {
  type filter hook input priority 0; policy accept;
  ip saddr 192.0.2.0/29 tcp dport 80 accept
  ip6 saddr 2001:db8::/47 tcp dport 80 accept
  tcp dport 80 counter reject with tcp reset
 }
}
""",check=True)
    for client in outsiders:
        try:
            client.request("setup")
        except ConnectionRefusedError:
            continue
        raise AssertionError("untrusted network reached WebUI")
    assert "counter packets 2 " in sp.check_output(["nft","list","table","inet","lab"], text=True)
    print("PASS IPv4 and IPv6 reachable before filtering, both blocked by nftables")
    login = dict(username="fixture",password=secrets.token_hex(16))
    tokens.append(login["password"])
    ipv4.request("setup","POST",login)
    ipv6.request("session","POST",login)
    reconnect(ipv6)
    both = (ipv4, ipv6)
    for client in both:
        client.request("events")
    ipv4.request("session","DELETE",status=204)
    ipv4.revoked()
    assert ipv6.request("overview")["sampledAt"]
    assert ipv6.sample()
    print("PASS single device logout, other device retained API and live SSE")
    for action in ("sessions","password","reset-admin"):
        for client in both:
            if action=="sessions" and client is ipv6:
                continue
            client.request("session","POST",login)
            client.request("events")
        if action=="sessions":
            ipv6.request(action,"DELETE",status=204)
        elif action=="password":
            new = secrets.token_hex(16)
            tokens.append(new)
            ipv4.request(action,"PUT",dict(current=login["password"],password=new),204)
            ipv6.request("session","POST",login,401)
            login["password"] = new
        else:
            cli(action,"RESET\n")
            assert ipv6.request("setup")["required"]
        for client in both:
            client.revoked()
        print("PASS",action,"closed both streams and rejected old cookies")


tokens = []
with tempfile.TemporaryDirectory() as directory:
    work = Path(directory)
    binary = work/"usr/bin/barenas"
    sp.run(["dpkg-deb","-x",sys.argv[1],work],check=True)
    env = dict(os.environ, BARENAS_RUN=directory, BARENAS_STATE=directory)
    with sp.Popen(["unshare","--user","--map-user=1000","--map-group=1000",binary,"serve"],
                  env=env, stderr=sp.PIPE, text=True) as process:
        try:
            exercise()
        finally:
            process.terminate()
            audit = process.communicate(timeout=8)[1]
    assert "管理员已重置" in audit and all(t not in audit for t in tokens)
    print("PASS audit excludes passwords and session tokens")
