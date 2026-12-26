# Debian 13 组件核对

2026-12-26，dev.8 amd64。逐组从同一份 Debian 13 nocloud 镜像的 dpkg 状态解析。下表列出测试仓库下载清单，包含测试客户端的依赖。不同功能独立验收，重复项目在实际主机上只安装一次。已有 e2fsprogs 1.47.2-3+b12、ethtool 1:6.14.2-1 直接复用。仅测试项不由 BareNAS 安装。

下表为 dev.8 历史记录，当时跳过了推荐包。自 dev.26 起，[通用脚本](../../tests/guest.sh)及 [Docker 脚本](../../tests/docker.sh)按来宾包清单解析依赖，沿用 APT 推荐策略。Debian 来源为 [主仓库](https://deb.debian.org/debian/)与[安全更新仓库](https://security.debian.org/debian-security/)。四个 Docker 安装包来自[官方 Debian 仓库](https://download.docker.com/linux/debian/)，[来源核验](dev.3.md#docker-项目管理)后以本地文件提供。来宾机隔离运行，只从临时离线仓库安装。实际部署使用当前软件源候选版本，不锁定此表。

| 功能 | 包名 | 版本 | 来源 | 类别 |
| --- | --- | --- | --- | --- |
| 存储与健康 | libfdisk1 | 2.41.5-0+deb13u1 | trixie/main | 随依赖解析 |
| 存储与健康 | fdisk | 2.41.5-0+deb13u1 | trixie/main | 直接 |
| 存储与健康 | fuse3 | 3.17.2-3 | trixie/main | 随依赖解析 |
| 存储与健康 | libedit2 | 3.1-20250104-1 | trixie/main | 随依赖解析 |
| 存储与健康 | libicu76 | 76.1-4 | trixie/main | 随依赖解析 |
| 存储与健康 | libinih1 | 59-1 | trixie/main | 随依赖解析 |
| 存储与健康 | mergerfs | 2.40.2-5 | trixie/main | 直接 |
| 存储与健康 | smartmontools | 7.4-3 | trixie/main | 直接 |
| 存储与健康 | xfsprogs | 6.13.0-2+deb13u1 | trixie/main | 直接 |
| UPS 与电源 | hd-idle | 1.21+ds-1+b8 | trixie/main | 直接 |
| UPS 与电源 | libnspr4 | 2:4.36-1 | trixie/main | 随依赖解析 |
| UPS 与电源 | libnss3 | 2:3.110-1+deb13u5 | trixie/main | 随依赖解析 |
| UPS 与电源 | libupsclient6t64 | 2.8.1-5+deb13u1 | trixie/main | 随依赖解析 |
| UPS 与电源 | nut-client | 2.8.1-5+deb13u1 | trixie/main | 直接 |
| UPS 与电源 | libltdl7 | 2.5.4-4 | trixie/main | 随依赖解析 |
| UPS 与电源 | libnutscan2 | 2.8.1-5+deb13u1 | trixie/main | 随依赖解析 |
| UPS 与电源 | libusb-1.0-0 | 2:1.0.28-1 | trixie/main | 随依赖解析 |
| UPS 与电源 | nut-server | 2.8.1-5+deb13u1 | trixie/main | 直接 |
| 文件共享 | libavahi-common-data | 0.8-16 | trixie/main | 随依赖解析 |
| 文件共享 | samba-common | 2:4.22.11+dfsg-0+deb13u3 | trixie-security/main | 随依赖解析 |
| 文件共享 | libavahi-common3 | 0.8-16 | trixie/main | 随依赖解析 |
| 文件共享 | libavahi-client3 | 0.8-16 | trixie/main | 随依赖解析 |
| 文件共享 | libcups2t64 | 2.4.10-3+deb13u2 | trixie/main | 随依赖解析 |
| 文件共享 | libtalloc2 | 2:2.6.0+samba4.22.11+dfsg-0+deb13u3 | trixie-security/main | 随依赖解析 |
| 文件共享 | libjansson4 | 2.14-2+b3 | trixie/main | 随依赖解析 |
| 文件共享 | libncurses6 | 6.5+20250216-2 | trixie/main | 随依赖解析 |
| 文件共享 | libicu76 | 76.1-4 | trixie/main | 随依赖解析 |
| 文件共享 | libtdb1 | 2:1.4.13+samba4.22.11+dfsg-0+deb13u3 | trixie-security/main | 随依赖解析 |
| 文件共享 | libtevent0t64 | 2:0.16.2+samba4.22.11+dfsg-0+deb13u3 | trixie-security/main | 随依赖解析 |
| 文件共享 | libldb2 | 2:2.11.0+samba4.22.11+dfsg-0+deb13u3 | trixie-security/main | 随依赖解析 |
| 文件共享 | libwbclient0 | 2:4.22.11+dfsg-0+deb13u3 | trixie-security/main | 随依赖解析 |
| 文件共享 | samba-libs | 2:4.22.11+dfsg-0+deb13u3 | trixie-security/main | 随依赖解析 |
| 文件共享 | liburing2 | 2.9-1 | trixie/main | 随依赖解析 |
| 文件共享 | libarchive13t64 | 3.7.4-4+deb13u1 | trixie/main | 随依赖解析 |
| 文件共享 | wsdd2 | 1.8.7+dfsg-1.2 | trixie/main | 直接 |
| 文件共享 | samba-common-bin | 2:4.22.11+dfsg-0+deb13u3 | trixie-security/main | 随依赖解析 |
| 文件共享 | samba | 2:4.22.11+dfsg-0+deb13u3 | trixie-security/main | 直接 |
| 文件共享 | libsmbclient0 | 2:4.22.11+dfsg-0+deb13u3 | trixie-security/main | 随依赖解析 |
| 文件共享 | smbclient | 2:4.22.11+dfsg-0+deb13u3 | trixie-security/main | 仅测试 |
| Docker | containerd.io | 2.4.3-1~debian.13~trixie | Docker trixie/stable | 直接 |
| Docker | docker-ce-cli | 5:29.10.2-1~debian.13~trixie | Docker trixie/stable | 直接 |
| Docker | docker-ce | 5:29.10.2-1~debian.13~trixie | Docker trixie/stable | 直接 |
| Docker | docker-compose-plugin | 5.8.1-1~debian.13~trixie | Docker trixie/stable | 直接 |
| Docker | libjansson4 | 2.14-2+b3 | trixie/main | 随依赖解析 |
| Docker | libnftables1 | 1.1.3-1 | trixie/main | 随依赖解析 |
| Docker | libedit2 | 3.1-20250104-1 | trixie/main | 随依赖解析 |
| Docker | nftables | 1.1.3-1 | trixie/main | 随依赖解析 |
| Docker | docker-registry | 2.8.3+ds1-2+b8 | trixie/main | 仅测试 |

## dev.10 SSH 验收附加包

仅在运行 `VM_SSH=1` 的一次性虚拟机测试时下载，来源为 Debian trixie/main。BareNAS 不安装或配置 SSH 服务。

| 测试包 | 版本 |
| --- | --- |
| openssh-server、openssh-client、openssh-sftp-server | 1:10.0p1-7+deb13u4 |
| libcbor0.10 | 0.10.2-2 |
| libfido2-1 | 1.15.0-1+b1 |
| libwtmpdb0 | 0.73.0-3+deb13u1 |
| runit-helper | 2.16.4 |
