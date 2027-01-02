<h1 align="center"><img src="docs/images/logo.png" width="40" height="40" alt=""> BareNAS</h1>

<p align="center">
  <a href="https://github.com/Leovikii/barenas/releases/latest"><img src="https://img.shields.io/github/v/release/Leovikii/barenas?label=stable&amp;color=f5c2e7&amp;labelColor=313244" alt="最新正式版"></a>
</p>

<p align="center">用浏览器管理你的 Debian 家用 NAS。</p>
<p align="center"><a href="README.md">English</a></p>

<table>
  <tr><th width="50%">总览</th><th width="50%">Docker</th></tr>
  <tr>
    <td><a href="docs/images/overview.png"><img src="docs/images/overview.png" alt="系统负载、应用与存储"></a></td>
    <td><a href="docs/images/docker.png"><img src="docs/images/docker.png" alt="Docker 应用与运行中的容器"></a></td>
  </tr>
</table>

BareNAS 使用 Debian 原生服务。卸载后，挂载、共享和容器仍可独立运行。

- **存储与共享**　挂载 XFS 和 ext4 硬盘，合并多盘空间，通过 SMB 共享文件。
- **Docker 应用**　使用 Docker Compose 部署 qBittorrent、OpenList、PeerBanHelper 和 Dockge。
- **电源管理**　设置定时开关机、硬盘休眠、网络唤醒和 UPS 断电保护。

## 快速开始

准备 Debian 13（amd64）、`curl`、`python3` 和 CA 证书。确保 HTTP 80 端口空闲，且仅对可信局域网开放。

```sh
curl -fsSLO https://raw.githubusercontent.com/Leovikii/barenas/main/packaging/debian/barenas-install.sh &&
sudo sh barenas-install.sh
```

1. 选择 **1** 安装最新正式版。
2. 访问 `http://<NAS-IP>/`，创建管理员账号，按总览中的「初始化清单」完成设置。

**已有数据的硬盘请直接挂载。格式化会清空整盘。**

卸载时再次运行脚本，选择 **3**。详见[安装与使用说明](docs/0.1.0/release.md)。

---

[GPL-3.0](LICENSE) · [OpenList 图标](https://github.com/OpenListTeam/Logo)由 @ubnm 设计、@meethuthu 高清重制、@cxw620 转换，取自 homarr-labs/dashboard-icons。图标单独适用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)，仅限非商业使用。
