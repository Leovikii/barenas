"""Exercise a short self-test without sending commands to real UPS hardware."""
import time


def verify(api, guest):
    guest(r"""systemd-detect-virt --vm | grep -Ex 'qemu|kvm'; grep -q 'driver = dummy-ups' /etc/nut/ups.conf; cp upsd.users /run/users.before; printf '\n[barenas-control]\n password = 12345678901234567890123456\n' >>upsd.users""")
    guest(r"""printf '%s\n' '#!/bin/sh' 'if [ "$1" = -l ]; then echo "test.battery.start.quick - Quick"; exit; fi' 'read -r ignored; echo quick >>/tmp/mock-sends; echo SUCCESS' >/usr/local/lib/mock-command; chmod +x /usr/local/lib/mock-command; mount --bind /usr/local/lib/mock-command /usr/bin/upscmd""")
    guest(r"""cp /usr/bin/upsc /usr/local/lib/mock-original; printf '%s\n' '#!/bin/sh' 'if [ "$#" = 1 ]; then echo "ups.status: OL"; cat /run/mock-test; else exec /usr/local/lib/mock-original "$@"; fi' >/usr/local/lib/mock-status; chmod +x /usr/local/lib/mock-status; mount --bind /usr/local/lib/mock-status /usr/bin/upsc; echo "ups.test.result: Done and passed" >/run/mock-test; chmod 644 /run/mock-test""")
    state = api(path="ups")
    cmd = dict(Device=state["Device"], Revision=state["Revision"], Action="test.battery.start.quick")
    assert cmd["Action"] in state["Commands"]
    task = api(cmd, "ups", respond_async=True)["ID"]

    def wait_for(stage):
        for _ in range(40):
            row = next(t for t in api(path="events")["Tasks"] if t["ID"] == task)
            if not row["Running"]:
                assert not stage and not row["Error"], row
                return
            if stage and row["Stage"] == stage:
                return
            time.sleep(.4)
        raise AssertionError(stage)

    wait_for("等待自检结果")
    api(cmd, "ups", 409)
    time.sleep(3)
    wait_for("等待自检结果")
    guest('echo "ups.test.result: In progress" >/run/mock-test')
    wait_for("自检中")
    guest('echo "ups.test.result: Done and passed" >/run/mock-test')
    wait_for(None)
    guest('echo "ups.test.result: In progress" >/run/mock-test')
    api(cmd, "ups", "请检查 UPS 能力")
    guest("test $(wc -l </tmp/mock-sends) = 1; umount /usr/bin/upscmd /usr/bin/upsc; cp /run/users.before upsd.users")
    print("PASS short test stale result, concurrent request, external test and single command", flush=True)
