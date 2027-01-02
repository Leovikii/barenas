<h1 align="center"><img src="docs/images/logo.png" width="40" height="40" alt=""> BareNAS</h1>

<p align="center">
  <a href="https://github.com/Leovikii/barenas/releases/latest"><img src="https://img.shields.io/github/v/release/Leovikii/barenas?label=stable&amp;color=f5c2e7&amp;labelColor=313244" alt="Latest stable release"></a>
</p>

<p align="center">Manage your Debian NAS from a browser.</p>
<p align="center"><a href="README.zh-CN.md">简体中文</a></p>

<table>
  <tr><th width="50%">Overview</th><th width="50%">Docker</th></tr>
  <tr>
    <td><a href="docs/images/overview.png"><img src="docs/images/overview.png" alt="System load, apps and storage"></a></td>
    <td><a href="docs/images/docker.png"><img src="docs/images/docker.png" alt="Docker apps and running containers"></a></td>
  </tr>
</table>

BareNAS uses native Debian services. Your mounts, shares and containers keep running even if you uninstall it.

- **Storage** — Mount XFS and ext4 drives, pool disks and share files over SMB.
- **Apps** — Deploy qBittorrent, OpenList, PeerBanHelper and Dockge with Docker Compose.
- **Power** — Schedule shutdowns and wake-ups, set disk standby timers and configure UPS protection.

## Quick start

Use Debian 13 (amd64) with `curl`, `python3` and CA certificates. Keep HTTP port 80 free and restrict access to your trusted LAN.

```sh
curl -fsSLO https://raw.githubusercontent.com/Leovikii/barenas/main/packaging/debian/barenas-install.sh &&
sudo sh barenas-install.sh
```

1. Choose **1** to install the latest stable release.
2. Open `http://<NAS-IP>/`, create the administrator account and follow the setup checklist.

**Mount drives that already contain data. Formatting erases the entire drive.**

To uninstall, run the script again and choose **3**.

---

[GPL-3.0](LICENSE) · [OpenList icon](https://github.com/OpenListTeam/Logo) by @ubnm, redrawn by @meethuthu and converted by @cxw620, via [dashboard-icons](https://github.com/homarr-labs/dashboard-icons). The icon is licensed separately under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).
