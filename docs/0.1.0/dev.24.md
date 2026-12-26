# 0.1.0-dev.24 服务与预设

W09 由 Codex 实施，开发版隔离验收通过。目标仍为 0.1.0-alpha.1。开发包仅用于隔离验证。

## 交付

- Docker 与文件共享在页顶显示实际状态和开关。启停同步开机启动，Docker 同时处理 socket。系统组件仍在常规设置核对。
- 「应用」显示原生容器名称、状态与发布端口。每次读取只运行一次 `docker ps -a`，停机时不连接 Docker。预设页按需读取挂载和四个固定目录的占用情况。无轮询、项目目录扫描或项目数据库。
- 「预设」提供 Dockge、qBittorrent、PeerBanHelper 和 OpenList。已有同名项目或目录保留。通过 SSH 或 Dockge 维护配置、更新和移除。移除通用 YAML 解析依赖、编辑和项目管理接口。
- 仅 Dockge 绑定 Docker socket，拥有宿主 root 等效权限。限制 5001 端口访问，首次打开立即创建管理员。在 Dockge 中扫描 `/opt/docker` 可发现标准项目。Dockge 自身建议用 SSH 维护。

## 验证

安装包 `barenas_0.1.0~dev.24_amd64.deb` 的 SHA-256 为 `e11109160fe3200e1a1e735b5b937fc91fe19099bc6008765f02c056f6e15315`。

- [浏览器](../../tests/smoke.cjs)检查中英文、375 和 1280 像素、键盘切换、返回焦点、预设路径与离线禁用。Docker 页面构建分块 gzip 从 dev.23 的 5.20 kB 降至 3.87 kB。
- 首轮包在 Debian 13 快照中验证 [Samba](../../tests/samba.cjs) 共享读写、访客、缺盘与卸载重启，以及 [Docker](../../tests/docker_errors.py) 端口和目录冲突、拉取失败不留项目、停机保护、SSH 重建、重装发现外部容器。普通服务账号无法访问 Docker socket。
- 首轮离线测试发现 Compose 对 latest 标签仍尝试拉取。改为先用 `docker image inspect` 核对本地引用，缺失才拉取，启动使用 `--pull never`。使用本地已有标签不会自动更新镜像。
- 最终包通过 Go 竞态测试、go vet、Prettier、TypeScript、Vite、systemd 单元和二进制比对。浏览器正常与减少动效的帧间隔 P95 分别为 17.1 和 17.0 ms，无长任务。0、1、2 个客户端各采样 4.2 秒，服务进程 CPU 分别增加 0、0、1 个时钟节拍。这是隔离环境抽样。

- 最终包在独立盘和 mergerfs 两台 Debian 13 快照中通过网页逐一部署四个真实镜像。确认各端口可连接、无容器重启、Dockge 容器能读取同路径 qBittorrent 项目。独立盘场景选择外部缓存和 OpenList 本地存储，合并场景保留系统缓存和 OpenList 默认配置。停用控制器后验证五类及未分类下载共十二份文件的 SHA-256、缓存清退和做种关机保护。卸载后保留配置与引擎。
- 未验证公网拉取成功路径、Dockge 内部建号和扫描按钮、真实 NAS 硬件。Debian WSL 常驻程序保持 dev.22。

## 复现

沿用 [Debian 虚拟机环境](dev.18.md#复现)，从 dev.23 升级。VM_PRESETS 目录准备四个镜像的 Docker archive，文件名分别为 qbittorrent.tar、openlist.tar、peerbanhelper.tar 和 dockge.tar，保留模板中的镜像引用。仅用临时卷和隔离网络。四镜像验证需要足够的临时磁盘空间，避免多台虚拟机同时耗尽内存文件系统。

```sh
export TMPDIR="$cache"
set -- "$cache/debian-13-nocloud-amd64.qcow2" build/barenas_0.1.0~dev.23_amd64.deb build/barenas_0.1.0~dev.24_amd64.deb
sh tests/samba.sh "$@"
VM_SSH=1 sh tests/docker.sh "$@" "$cache/docker-deps"
VM_PRESETS="$cache/presets" sh tests/docker.sh "$@" "$cache/docker-deps"
VM_POOL=1 VM_PRESETS="$cache/presets" sh tests/docker.sh "$@" "$cache/docker-deps"
```
