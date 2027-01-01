# BareNAS

用浏览器管理 Debian 家用 NAS。挂载、共享和容器都使用系统原生配置，卸载 BareNAS 后仍可独立运行。

- **存储与共享**　挂载已有的 XFS、ext4 磁盘，合并多盘空间，按用户分配 SMB 读写权限。
- **Docker 应用**　部署 qBittorrent、OpenList、PeerBanHelper 和 Dockge，也可直接用 Docker Compose 维护。
- **电源管理**　设置机械盘休眠、定时开关机、网络唤醒和 UPS 断电保护。

## 快速开始

准备 Debian 13 amd64、`curl` 和 `python3`，确保 **HTTP 80 端口空闲且仅对可信局域网开放**。详见[安装与使用说明](docs/0.1.0/release.md)。

```sh
curl -fsSLO https://raw.githubusercontent.com/Leovikii/barenas/main/packaging/debian/barenas-install.sh &&
sudo sh barenas-install.sh
```

选择 **1 安装正式版**。若[发布页](https://github.com/Leovikii/barenas/releases)尚无正式版，脚本会退出。安装完成后 BareNAS 自动启动并随系统开机启动。

用浏览器访问 NAS 的局域网地址（例如 `http://192.168.1.10/`），创建管理员，按总览中的「初始化清单」设置共享和应用。

已有数据的磁盘请直接挂载，**格式化会清空整盘**。卸载时再次运行脚本，选择 **3 卸载**。

## 许可

[GNU GPL v3](LICENSE)

[OpenList 图标](https://github.com/OpenListTeam/Logo)由 @ubnm 设计、@meethuthu 高清重制、@cxw620 转换，取自 homarr-labs/dashboard-icons。图标单独适用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)，仅限非商业使用。
