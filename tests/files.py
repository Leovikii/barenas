"""Exercise file operations only on the two disposable VM disks."""
import time

def verify(api, guest, ui):
    catalog = api(path="components")
    assert not catalog["Installed"]["rsync"] and not catalog["Installed"]["samba"]
    roots = api(dict(Action="roots"))
    a,b = sorted(roots["Targets"], key=lambda t:t["path"])
    assert (a["path"], b["path"]) == ("/srv/data1", "/srv/data2")
    api(dict(Action="mkdir",From=a,Names=["Movie"]))
    guest("cd /srv/data1; test $(stat -c %g:%a Movie) = 100:2770; echo new >item; ln -s / link; mkdir /srv/data2/Movie; echo old >/srv/data2/Movie/item; echo unique >/srv/data2/Movie/keep")
    assert {e["Name"] for e in api(dict(Action="list",From=a))["Entries"]}=={"Movie","item"}
    api(dict(Action="list",From=dict(a,Dir="link/etc")),expected=409)
    def finish(task_id=None):
        for _ in range(150):
            tasks=api(path="events")["Tasks"]
            state=tasks[-1] if task_id is None else next(t for t in tasks if t["ID"]==task_id)
            if not state["Running"]:
                return state
            time.sleep(.1)
        raise AssertionError("Transfer timeout")
    api(dict(Action="move",From=a,To=dict(a,Dir="Movie"),Names=["item"]))
    assert not finish()["Error"]
    guest("test -f Movie/item; echo extra >Movie/extra")
    print("PASS browse, mkdir, symlink refusal and rename without Samba or rsync",flush=True)
    ui("files")
    assert not api(path="components")["Installed"]["samba"]
    api(dict(Action="copy",From=a,To=b,Names=["Movie"]))
    result=finish()
    assert not result["Error"] and result["Skipped"]==1,result
    guest("grep old /srv/data2/Movie/item; cmp Movie/extra /srv/data2/Movie/extra; test $(stat -c %g:%a /srv/data2/Movie/extra) = 100:660")
    api(dict(Action="move",From=a,To=b,Names=["Movie"],Replace=True))
    result=finish()
    assert not result["Error"] and not result["Skipped"],result
    guest("test ! -d Movie; grep new /srv/data2/Movie/item; grep unique /srv/data2/Movie/keep; truncate -s 384M large; mkdir -p /run/barenas-auto")
    print("PASS independent rsync install, merge, overwrite, group and empty source cleanup",flush=True)
    # Throttle only the disposable guest to keep the cancellation window deterministic.
    guest("""printf '%s\\n' '#!/bin/sh' 'exec /opt/real-rsync --bwlimit=4096 "$@"' >/opt/slow; chmod +x /opt/slow; cp /usr/bin/rsync /opt/real-rsync; mount --bind /opt/slow /usr/bin/rsync""")
    api(dict(Action="move",From=a,To=b,Names=["large"]))
    for _ in range(60):
        state=api(path="events")["Tasks"][-1]
        if state["Rate"] and state["Index"]>0:break
        time.sleep(.3)
    assert state["Running"] and state["Rate"] and state["Index"]>0,state
    guest("echo queued >queued; echo keep >untouched")
    waiting=api(dict(Action="copy",From=a,To=b,Names=["untouched"]))["ID"]
    last=api(dict(Action="move",From=a,To=b,Names=["queued"]))["ID"]
    assert [j["ID"] for j in api(path="events")["Tasks"] if j["Waiting"]]==[waiting,last]
    assert "queued" in {e["Name"] for e in api(dict(Action="list",From=a))["Entries"]}
    api(dict(ID=waiting,Waiting=True),"files/cancel")
    assert finish(waiting)["Canceled"]
    api(dict(ID=state["ID"],Waiting=True),"files/cancel",409)
    api(dict(Action="unmount"),"storage",409)
    guest('if flock -n /run/barenas-storage.lock true; then exit 1; fi; sh /usr/share/barenas/auto.sh; grep 任务 /run/barenas-auto/reason')
    api(dict(ID=state["ID"]-1),"files/cancel",409)
    api(dict(ID=state["ID"]),"files/cancel")
    assert finish(state["ID"])["Canceled"]
    assert not finish(last)["Error"]
    guest("grep queued /srv/data2/queued; test ! -e queued; test -f untouched; test ! -e /srv/data2/untouched")
    print("PASS three real transfers, read while moving, waiting cancellation and handoff",flush=True)
    guest('test -f large; test ! -e /srv/data2/large; test -z "$(find /srv/data2 -name .barenas-\\*)" ; flock -n /run/barenas-storage.lock true; if journalctl -b --no-pager -o cat -t barenas-helper | grep -E "Movie|large"; then exit 1; fi')
    print("PASS task reconnect, rate, unmount and shutdown locks, cancel, no partial file or names in audit",flush=True)
