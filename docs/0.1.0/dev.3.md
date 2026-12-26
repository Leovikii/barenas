# 0.1.0-dev.3 验证记录

## 共享与预设基线

WSL Debian 13 构建的 amd64 包 SHA256 为 `c1a9322d7bbefddccfe9956770a7d1872ccb7c148ced4da386524492cbb2bb66`。此哈希仅对应本次共享测试，后续构建需重新验证。

- Go race、vet、前端类型检查与构建、systemd 单元和维护脚本检查通过。`tests/smoke.sh` 通过固定端口、建号、多浏览器同步、冲突、撤销与重置等回归。Chromium 161 默认与减少动效均无长任务，帧间隔 P95 分别为 17.1 和 16.9 ms。
- `sh tests/samba.sh <Debian13-nocloud.qcow2> <dev.2.deb> <dev.3.deb>` 在隔离虚拟机内从 dev.2 升级。浏览器安装 Samba 4.22.11 和 wsdd2 1.8.7，验证服务、发现开关、用户增删与改密。smbclient 实测读写、只读、无权限及访客权限。共享占用阻止卸载。模拟缺盘后即使底层目录可写也无法写入。删除共享后原文件内容不变，卸载 BareNAS 后 smbd 仍运行。Windows 客户端发现待测。
- `python3 tests/presets.py` 用官方 Compose 5.8.1 校验三份模板和解析后的挂载、缺少下载盘时拒绝解析、qBittorrent 四项参数与五个分类。尚未测试真实镜像下载、跨盘续传或做种。

## Docker 项目管理

WSL 内用隔离的 Debian 13 虚拟机验证，包 SHA256 为 `2b5368ee8461fdfb1a71652b2af1ff1743016cddf15126d9156a14f1ec61fd74`。本机与虚拟机之间只转发测试网页，虚拟盘用临时写层。

- 校验 Docker 官方 Debian 仓库 InRelease 签名、Packages 与安装包 SHA256。主密钥指纹 `9DC8 5822 9FC7 DD38 854A E2D8 8D81 803C 0EBF CD88`。虚拟机使用隔离的本地 APT 仓库提供 Engine / CLI 29.10.2、containerd.io 2.4.3、Compose 5.8.1。未覆盖在线访问 Docker 源。
- 浏览器安装、手写 YAML 和 .env、保存 qBittorrent、单物理盘预选 Downloads 均通过。仅保存未创建下载目录。核对 .env 文件模式为 0600，普通 Web 服务账号无权执行 docker ps。
- 来宾机用 Debian 自带 sleep 制作临时测试镜像，原生 docker compose up 后网页发现运行状态。停止、启动、重启、移除部署、删除项目通过。数据文件保留，卸载 BareNAS 后 Docker 服务保持运行。
- 单测覆盖拒绝外部引用、越界挂载、特权模式和危险环境变量。现阶段只接受受限字段、长格式 bind 挂载和简单 KEY=value。项目及配置须由 root 所有，组和其他用户不可写。容器日志当前为手动刷新最近 60 行，应用可能输出敏感值。尚未完成实时日志、全部异常场景、真实预设镜像和下载验收。

## 本地镜像仓库回归

包 SHA256 为 `74c52a41d7c516212bde027d7b5619fbbeedfea887979a83664fe61a23040f8d`。运行 `sh tests/docker.sh <镜像> <dev.2.deb> <dev.3.deb> <已校验的 Docker 软件包目录>`，目录内四个文件按包名命名，如 `docker-ce.deb`。来宾机用本地 registry 重新拉取测试镜像，网页拒绝 privileged 后编辑保存、部署或更新、启停、重启、移除、删除、保留数据以及卸载后 Docker 独立运行均通过。WSL Chromium 回归通过，两种动效模式帧间隔 P95 均约 16.9 ms，无长任务。
