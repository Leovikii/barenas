# BareNAS

用 WebUI 初始化和管理 Debian 13 家用 NAS。BareNAS 调用原生工具，配置保留在系统中。停止或卸载控制器后，仍可用 SSH 和原生命令维护服务。

**当前开发版本 [0.1.0-alpha.1](docs/0.1.0/alpha.1.md)** · [安装与升级](docs/0.1.0/release.md) · [开发台账](docs/0.1.0/ledger.md)

[下载 Alpha.1](https://github.com/Leovikii/barenas/releases/tag/0.1.0-alpha.1)。当前版本仅供隔离测试，真实磁盘、断电保护和定时唤醒仍需[实机验收](docs/0.1.0/hardware.md)。

## 功能

| 页面 | 可用操作 |
| --- | --- |
| 总览 | 查看设备状态、网口地址与协商速率，打开已部署的内置应用 |
| 存储管理 | 识别磁盘、查看不唤醒休眠盘的温度和 SMART 详情、设置机械盘休眠、将空白盘或闲置旧盘初始化为 GPT 单分区，将 XFS 或 ext4 独立挂载或用 mergerfs 合并 |
| 文件共享 | 复用本机普通用户或创建共享用户，共享卷根目录或子目录，同步启停已安装的 Windows 网络发现 |
| Docker | 查看外部容器与发布端口，按需部署 Dockge、qBittorrent、PeerBanHelper、OpenList |
| 电源管理 | 管理自动关机、RTC 唤醒、网络唤醒和 NUT 断电保护 |
| 系统设置 | 切换简中和英文，查看维护计划、结果与日志 |

已有 XFS、ext4 文件系统可直接挂载。**格式化不可撤销，合并空间不提供冗余。** 项目不迁移 OMV 数据。Docker 项目位于 `/opt/docker/<项目名>/`，可直接运行 `docker compose` 维护。

## WebUI 访问

**仅限可信局域网。** 服务固定监听 HTTP `[::]:80`，明文传输密码和会话。安装前限制 IPv4、IPv6 入站来源和容器转发端口。建议使用独立管理主机名，避免 Cookie 跨端口共享。

1. 安装或重置时，仅允许自己的设备访问。在 `http://<NAS 的局域网 IP>/` 创建唯一管理员，首个有效提交生效。建号后从总览的「初始化清单」进入各配置页。关闭后可在「系统设置 → 常规设置」重新显示。
2. 在「存储管理 → 物理磁盘」核对设备。格式化会清除整盘所有分区和数据。要保留已有文件，请跳过格式化。在单盘卡片上挂载。需要合并时，到「合并存储」选择至少两个已挂载独立卷。共享和 Docker 可直接使用独立空间。
3. 登录会话闲置 90 天后失效。共用设备请主动退出。诊断与重置见[恢复与卸载](docs/0.1.0/release.md#恢复与卸载)。

## 构建与验证

在 Debian 13 仓库根目录执行。版本见[构建依赖](docs/0.1.0/plan.md#开发构建与打包)。生成的 `.deb` 位于 `build/`，包含 WebUI，运行时无需 Node.js。

```sh
npm --prefix web ci
sh packaging/debian/build.sh
go test -race ./cmd/... ./internal/... ./web
go vet ./cmd/... ./internal/... ./web
```

浏览器测试需要 Playwright、Chromium、iproute2 和可用的非特权用户命名空间。用普通用户运行，测试只在独立网络命名空间开放 80 端口。

```sh
npm install --prefix "$HOME/.cache/barenas-test" playwright@1.66.1
"$HOME/.cache/barenas-test/node_modules/.bin/playwright" install chromium
NODE_PATH="$HOME/.cache/barenas-test/node_modules" sh tests/smoke.sh
```

## 开发文档

[全局规范](AGENTS.md) · [设计规范](docs/design.md) · [术语表](docs/glossary.md) · [开发计划](docs/0.1.0/plan.md) · [验收记录](docs/0.1.0/ledger.md#首个-alpha-版验收记录)

## 许可

[GNU GPL v3](LICENSE)

[OpenList 图标](https://github.com/OpenListTeam/Logo)由 @ubnm 设计、@meethuthu 高清重制、@cxw620 转换，取自 homarr-labs/dashboard-icons。图标单独适用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)，仅限非商业使用。
