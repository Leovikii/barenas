#!/bin/sh
set -eu
if [ "${1:-}" != isolated ]; then
    exec unshare -Urnm sh "$0" isolated "$1"
fi
ip link set lo up
ip addr add 10.0.2.2/32 dev lo
home=$(mktemp -d)
trap 'rm -rf "$home"' EXIT
mkdir -p "$home/.config/qBittorrent" "$home/storage" "$home/downloads_temp"
for f in qBittorrent.conf categories.json; do
    sed "s|/storage|$home/storage|g; s|/downloads_temp|$home/downloads_temp|g" "templates/docker/qbittorrent/$f" > "$home/.config/qBittorrent/$f"
done
PYTHONPATH=tests python3 - "$home" "$2" <<'PY'
import qbit,re,sys,pathlib,subprocess,os,time
home=sys.argv[1]
process=None
def start():
    global process
    if process:
        process.terminate()
        process.wait(timeout=20)
    output=pathlib.Path(home,"output")
    with output.open("w") as log:
        process=subprocess.Popen([sys.argv[2],"--confirm-legal-notice"],env=dict(os.environ,HOME=home),stdout=log,stderr=log)
    time.sleep(2)
    secret=re.search(r"temporary password.*: (\S+)",output.read_text())
    assert secret
    return secret[1]
try:
    full=os.getenv("QBIT_FULL")=="1"
    if full:
        subprocess.run(["mount","-t","tmpfs","-o","size=4m","tmpfs",home+"/storage"],check=True)
        with open(home+"/storage/reserved","xb") as f:
            os.posix_fallocate(f.fileno(),0,7*512*1024)
    qbit.simulate(start(),lambda cmd:None,lambda msg:None,home,None if full else start,full)
    if not full:
        print("PASS 6 category files")
finally:
    if process:
        process.terminate()
        process.wait(timeout=20)
    if full:
        subprocess.run(["umount",home+"/storage"],check=True)
PY
