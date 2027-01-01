"""Check the four starter projects using the installed Docker Compose CLI."""
import configparser
import json
import os
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[1] / "templates/docker"
cli = [os.environ["COMPOSE_CLI"]] if "COMPOSE_CLI" in os.environ else ["docker", "compose"]
expected = {
    "dockge": {"/app/data":"data", "/opt/docker":"/opt/docker", "/var/run/docker.sock":"/var/run/docker.sock"},
    "qbittorrent": {"/modcache":"modcache","/config": "config", "/downloads_temp": "incomplete", "/storage": "/srv/volume/Downloads"},
    "peerbanhelper": {"/app/data": "data"},
    "openlist": {"/opt/openlist/data": "data"},
}
assert {d.name for d in root.iterdir() if d.is_dir()} == set(expected)
for name, paths in expected.items():
    directory = root / name
    command = cli + ["-f", str(directory / "compose.yml"), "config"]
    env = dict(os.environ, TZ="Asia/Shanghai", DOWNLOADS_PATH="/srv/volume/Downloads")
    if name == "qbittorrent":
        assert subprocess.run(command + ["-q"], env=dict(env, DOWNLOADS_PATH=""), stderr=subprocess.DEVNULL).returncode != 0
    subprocess.run(command + ["-q"], check=True, env=env)
    model = json.loads(subprocess.check_output(command + ["--format", "json"], env=env))
    assert list(model["services"]) == [name]
    service = model["services"][name]
    assert service["environment"]["TZ"] == "Asia/Shanghai"
    if name == "qbittorrent":
        assert service["stop_grace_period"] == "30s"
    if name in ("qbittorrent", "peerbanhelper"):
        assert service["network_mode"] == "host" and not service.get("ports") and not service.get("networks")
    else:
        port = 5001 if name == "dockge" else 5244
        assert not service.get("network_mode") and [(int(p["published"]), p["target"]) for p in service["ports"]] == [(port, port)]
    if name in ("qbittorrent","openlist"):
        assert service["environment"]["UMASK"] == "002"
    if name == "qbittorrent":
        assert service["environment"]["PUID"] == "911" and service["environment"]["PGID"] == "100"
    if name == "openlist":
        assert service["user"] == "912:100"
    assert {v["target"]: Path(v["source"]) for v in service["volumes"]} == {
        dest: directory / source for dest, source in paths.items()
    }
    if name=="qbittorrent":
        assert service["environment"]["DOCKER_MODS"]=="ghcr.io/vuetorrent/vuetorrent-lsio-mod:latest"
    if name == "dockge":
        assert service["environment"]["DOCKGE_STACKS_DIR"] == "/opt/docker"
    for volume in service["volumes"]:
        assert volume["type"] == "bind" and volume["bind"]["create_host_path"] is False

qbit = root / "qbittorrent"
config = configparser.ConfigParser()
config.optionxform = str
config.read(qbit / "qBittorrent.conf")
assert list(config.sections()) == ["BitTorrent","Preferences"]
assert dict(config["Preferences"])=={r"WebUI\AlternativeUIEnabled":"true",r"WebUI\RootFolder":"/vuetorrent"}
assert dict(config["BitTorrent"]) == {
    r"Session\DefaultSavePath": "/storage",
    r"Session\DisableAutoTMMByDefault": "false",
    r"Session\TempPath": "/downloads_temp",
    r"Session\TempPathEnabled": "true",
}
categories = json.loads((qbit / "categories.json").read_text())
assert categories == {
    name: {"save_path": "/storage/" + ("Moive" if name == "Movie" else name)}
    for name in ("Anime", "JAV", "Movie", "TV Show", "Webrip")
}
print("PASS: four Compose projects, required download mount, qBittorrent defaults and category paths")
