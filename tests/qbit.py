"""Exercise the real Web API inside the isolated QEMU test network."""
from hashlib import sha1, sha256
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from urllib.parse import urlencode
import json
import re
import secrets
import socket
import struct
import time

def encode(v):
    if isinstance(v,int):
        return b"i"+str(v).encode()+b"e"
    if isinstance(v,dict):
        return b"d"+b"".join(encode(k)+encode(v[k]) for k in sorted(v))+b"e"
    if isinstance(v,str):
        v=v.encode()
    return str(len(v)).encode()+b":"+v


def verify_upload(port, task, data):
    # Request a real BitTorrent block after the move. The web seed is already offline.
    with socket.create_connection(("127.0.0.1",port),timeout=20) as peer:
        def read(n):
            payload=bytearray()
            while len(payload)<n:
                chunk=peer.recv(n-len(payload))
                assert chunk, "connection closed before full peer message"
                payload.extend(chunk)
            return payload
        handshake=b"\x13BitTorrent protocol"+bytes(8)+bytes.fromhex(task["hash"])
        peer.sendall(handshake+b"-BN0001-012345678901")
        assert read(68)[28:48]==handshake[28:]
        peer.sendall(struct.pack(">IB",1,2))
        for _ in range(32):
            size=int.from_bytes(read(4),"big")
            assert size<=65536
            msg=read(size)
            if msg==b"\x01":
                peer.sendall(struct.pack(">IBIII",13,6,0,0,16384))
            if msg[:1]==b"\x07":
                assert msg[1:]==bytes(8)+data[:16384]
                print("PASS 16 KiB peer upload after move",flush=True)
                return
        raise AssertionError("no peer upload")


def simulate(password,send,wait,base="",restart=None,full=False,pool=False):
    headers={"Referer":"http://127.0.0.1:8080/"}
    def api(path, data=None, content_type="application/x-www-form-urlencoded"):
        conn=HTTPConnection("127.0.0.1",8080,timeout=35)
        conn.request("POST" if data is not None else "GET","/api/v2/"+path,
                     urlencode(data) if isinstance(data,dict) else data,
                     {**headers,"Content-Type":content_type})
        res=conn.getresponse()
        body=res.read()
        if res.getheader("Set-Cookie"):
            headers["Cookie"]=res.getheader("Set-Cookie").split(";")[0]
        conn.close()
        assert res.status in (200,204),(path,res.status)
        return body
    def login(secret):
        headers.pop("Cookie",None)
        assert api("auth/login",{"username":"admin","password":secret}) in (b"Ok.",b"") and "Cookie" in headers
    login(password)
    if base:
        from pathlib import Path
    prefs=json.loads(api("app/preferences"))
    if not base:
        conn=HTTPConnection("127.0.0.1",8080,timeout=30)
        conn.request("GET","/",headers=headers)
        html=conn.getresponse().read()
        assert b"vuetorrent" in html.lower(),html[:100]
        assert prefs["alternative_webui_enabled"] and prefs["alternative_webui_path"]=="/vuetorrent"
        asset=re.search(rb'src="\.(/assets/[^"]+\.js)"',html)
        assert asset
        conn=HTTPConnection("127.0.0.1",8080,timeout=30)
        conn.request("GET",asset.group(1).decode(),headers=headers)
        response=conn.getresponse()
        assert response.status==200 and "javascript" in response.getheader("Content-Type") and len(response.read())>100
        conn.close()
        print("PASS VueTorrent WebUI, static asset and authenticated API",flush=True)
        # Credentials live only in the disposable, loopback-only VM.
        cfg=dict(type="qbittorrent", name="fixture", endpoint="http://127.0.0.1:8080",
                 username="admin", password=password, apiKey="", basicAuth=dict(username="",password=""),
                 httpVersion="HTTP_1_1", incrementBan=True, verifySsl=True, ignorePrivate=True, paused=False)
        token=secrets.token_hex(24)
        downloader=dict(id="fixture",config=cfg)
        def pbh(path, data=None):
            conn=HTTPConnection("127.0.0.1",9898,timeout=45)
            try:
                conn.request("POST" if data else "GET","/api/"+path,json.dumps(data) if data else None,
                             {"Content-Type":"application/json","User-Agent":"BareNAS integration test",
                              "Authorization":"Bearer "+token})
                response=conn.getresponse()
                assert response.status in (200,201), response.status
                result=json.load(response)
                assert result["success"]
                return result.get("data")
            finally:
                conn.close()
        pbh("oobe/testDownloader",downloader)
        print("PASS PeerBanHelper authenticated to loopback qBittorrent",flush=True)
    categories=json.loads(api("torrents/categories"))
    print("qbit",api("app/version"),{k:prefs.get(k) for k in ("save_path","temp_path","temp_path_enabled","auto_tmm_enabled")},list(categories),flush=True)
    assert prefs["temp_path_enabled"] and prefs["temp_path"].rstrip("/")==base+"/downloads_temp"
    assert prefs["save_path"].rstrip("/")==base+"/storage" and prefs["auto_tmm_enabled"]
    names=["Anime","JAV","Movie","TV Show","Webrip",""]
    assert set(categories)==set(names[:-1])
    if full:
        names=names[:1]
    data=bytes(range(256))*4096
    class Seed(BaseHTTPRequestHandler):
        def log_message(self,*args):
            pass
        def do_GET(self):
            span=re.fullmatch(r"bytes=(\d+)-(\d*)",self.headers.get("Range",""))
            lo,hi=(int(span[1]),int(span[2] or len(data)-1)) if span else (0,len(data)-1)
            self.send_response(206 if span else 200)
            self.send_header("Content-Length",str(hi-lo+1))
            if span:
                self.send_header("Content-Range",f"bytes {lo}-{hi}/{len(data)}")
            self.end_headers()
            for i in range(lo,hi+1,16384):
                try:
                    self.wfile.write(data[i:min(i+16384,hi+1)])
                except (ConnectionResetError,BrokenPipeError):
                    break
                time.sleep(.12)
    with ThreadingHTTPServer(("10.0.2.2" if base else "127.0.0.1",39761),Seed) as server:
        Thread(target=server.serve_forever,daemon=True).start()
        for i,name in enumerate(names):
            filename=f"fixture{i}.bin"
            info={"length":len(data),"name":filename,"piece length":65536,
                  "pieces":b"".join(sha1(data[j:j+65536]).digest() for j in range(0,len(data),65536))}
            torrent=encode({"info":info,"url-list":f"http://10.0.2.2:39761/{filename}"})
            parts=[b'Content-Disposition: form-data; name="torrents"; filename="fixture.torrent"\r\nContent-Type: application/x-bittorrent\r\n\r\n'+torrent,
                   b'Content-Disposition: form-data; name="category"\r\n\r\n'+name.encode()]
            body=b"--boundary\r\n"+b"\r\n--boundary\r\n".join(parts)+b"\r\n--boundary--\r\n"
            result=api("torrents/add",body,"multipart/form-data; boundary=boundary")
            assert b"Fails" not in result
        cache_checked=False
        cache_path="/opt/docker/qbittorrent/incomplete" if pool else "/srv/data2/qbittorrent/incomplete"
        for attempt in range(25 if base else 90):
            tasks=json.loads(api("torrents/info"))
            if attempt%10==0: print([(t["name"],t["state"],t["progress"]) for t in tasks],flush=True)
            if restart and any(0<t["progress"]<1 for t in tasks):
                from pathlib import Path
                cache=list(Path(base,"downloads_temp").rglob("*"))
                print("cache",[(p.name,p.stat().st_size) for p in cache],flush=True)
                assert any(p.is_file() and p.stat().st_size for p in cache)

                login(restart())
                restart=None
                print("PASS incomplete file, restart and login",flush=True)
            if not base and not cache_checked and any(0<t["progress"]<1 for t in tasks):
                send(f"find {cache_path} -type f -name 'fixture*' -size +0c | grep .; echo cache-listed-ok")
                wait(b"cache-listed-ok")
                cache_checked=True
            if len(tasks)==len(names) and all(t["progress"]==1 and t["state"] in ("stalledUP","uploading","queuedUP","forcedUP") for t in tasks):
                break
            time.sleep(2)
        else:
            raise RuntimeError("fixture download incomplete")
        assert not restart, "no partial download observed"
        if full:
            server.shutdown()
            task=tasks[0]
            source=Path(base,"downloads_temp","Anime",task["name"])
            target=Path(base,"storage","Anime",task["name"])
            assert Path(task["content_path"])==source and source.read_bytes()==data

            assert b"No space left on device" in api("log/main")
            print("PASS native error, verified cache, task state",task["state"],flush=True)
            partial=target.read_bytes() if target.exists() else None
            assert partial!=data
            quarantine=target.with_suffix(".partial")
            if partial is not None:
                target.rename(quarantine)
            Path(base,"storage","reserved").unlink()
            recovered=Path(base,"storage","Recovered")
            recovered.mkdir()
            api("torrents/setLocation",{"hashes":task["hash"],"location":str(recovered)})
            for _ in range(30):
                task=json.loads(api("torrents/info"))[0]
                if Path(task["content_path"])==recovered/task["name"] and task["state"]=="stalledUP":
                    break
                time.sleep(1)
            assert (recovered/task["name"]).read_bytes()==data

            if partial is not None:
                assert quarantine.read_bytes()==partial
            verify_upload(prefs["listen_port"],task,data)
            print("PASS recovery into empty directory without overwriting destination")
            return
        for i,name in enumerate(names):
            folder="Moive" if name=="Movie" else name
            path=("/srv/pool/" if pool else "/srv/data1/")+(folder+"/" if folder else "")+f"fixture{i}.bin"
            if base:
                from pathlib import Path
                assert Path(base+"/storage/"+path.removeprefix("/srv/data1/")).read_bytes()==data
                continue
            send(f"echo '{sha256(data).hexdigest()}  {path}' | sha256sum -c -")
            if pool:
                send(f"test $(find /srv/data? -name fixture{i}.bin | wc -l) = 1")
        if not base:
            assert cache_checked
            send(f"test -z \"$(find {cache_path} -type f -name 'fixture*')\"")
        send("echo categories-ok")
        wait(b"categories-ok")
        server.shutdown()
        if not base:
            def inbound(port,tasks):
                with socket.create_connection(("127.0.0.1",port),timeout=8) as peer:
                    info_hash=next(t["hash"] for t in tasks if t["state"]!="queuedUP")
                    peer.sendall(b"\x13BitTorrent protocol"+bytes(8)+bytes.fromhex(info_hash)+b"-BN0001-012345678901")
                    assert peer.recv(20,socket.MSG_WAITALL)==b"\x13BitTorrent protocol"
                    for _ in range(10):
                        peers=json.loads(api("sync/torrentPeers?hash="+info_hash))["peers"]
                        if any(p["ip"]=="10.0.2.2" and "I" in p["flags"] for p in peers.values()):
                            break
                        time.sleep(.3)
                    else:
                        raise AssertionError("expected isolated QEMU peer address")
                with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as udp:
                    udp.settimeout(3)
                    ping=encode({"a":{"id":b"local-test-peer-1234"},"q":"ping","t":"bn","y":"q"})
                    for _ in range(6):
                        udp.sendto(ping,("127.0.0.1",port))
                        try:
                            reply,source=udp.recvfrom(2048)
                        except TimeoutError:
                            continue
                        if source==("127.0.0.1",port) and b"1:t2:bn" in reply and b"1:y1:r" in reply:
                            break
                    else:
                        raise AssertionError(f"no DHT ping response on UDP {port}")
                print("PASS TCP peer handshake and UDP DHT reply",port,flush=True)
            for port in (36881,36882):
                api("app/setPreferences",{"json":json.dumps({"listen_port":port})})
                for _ in range(25):
                    if json.loads(api("app/preferences"))["listen_port"]==port:
                        break
                    time.sleep(.4)
                else:
                    raise AssertionError("port did not change")
                time.sleep(2)
                inbound(port,tasks)
        if base:

            # Leave a single active seed so queue rotation cannot race the handshake.
            active=next(t for t in tasks if t["state"]!="queuedUP")
            others="|".join(t["hash"] for t in tasks if t!=active)
            api("torrents/stop",{"hashes":others})
            for _ in range(15):
                tasks=json.loads(api("torrents/info"))
                if len(tasks)==6 and all(t["state"]==("stalledUP" if t["hash"]==active["hash"] else "stoppedUP") for t in tasks):
                    break
                time.sleep(1)
            else:
                raise AssertionError("single seed not ready")
            verify_upload(json.loads(api("app/preferences"))["listen_port"],active,data)
        print("PASS native categories and download paths",flush=True)
        if base:
            return
        cfg["password"]=secrets.token_hex(18)
        api("app/setPreferences",{"json":json.dumps({"web_ui_password":cfg["password"]})})
        login(cfg["password"])
        pbh("oobe/init",dict(token=token,downloader=downloader,btn=dict(enabled=False,submit=False),
                            database=dict(type="sqlite")))
        def healthy():
            deadline=time.monotonic()+240
            while time.monotonic()<deadline:
                try:
                    if pbh("downloaders/fixture/status")["lastStatus"]=="HEALTHY":
                        return
                # During boot Javalin can serve the HTML shell before this API is registered.
                except (OSError,HTTPException,AssertionError,json.JSONDecodeError):
                    pass
                time.sleep(3)
            raise AssertionError("PeerBanHelper downloader did not become healthy")
        healthy()
        print("PASS persisted PeerBanHelper downloader healthy",flush=True)
        def verify_link():
            healthy()
            login(cfg["password"])
            assert json.loads(api("app/preferences"))["listen_port"]==36882
            expected={t["hash"] for t in tasks}
            for _ in range(30):
                restored=json.loads(api("torrents/info"))
                if ({t["hash"] for t in restored}==expected
                        and all(t["progress"]==1 for t in restored)
                        and any(t["state"]=="stalledUP" for t in restored)):
                    break
                time.sleep(2)
            else:
                raise AssertionError([(t["state"],t["progress"]) for t in restored])
            restored.sort(key=lambda t:t["state"]!="stalledUP")
            inbound(36882,restored)
            print("PASS downloader, torrents and BT port after uninstall and host reboot",flush=True)
        return verify_link
