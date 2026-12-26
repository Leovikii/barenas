# 0.1.0-dev.5 验证记录

## 验收环境

WSL Debian 13、Chromium 161.0.8219.4、QEMU 临时 Debian 13 来宾机。测试时不接入真实 NAS、物理磁盘或 UPS。安装包 SHA256 为 `1578d75026ca08007be7ef06bcad2db7e0f25ac4bf305c6bfc3fda27c0bb2dd7`。以下结果仅对应本次开发构建。

- Go 竞态、vet、TypeScript、Vite、安装包拆包比对和 systemd 单元检查通过。React 运行时独立分包，压缩后约 68 kB，入口约 76 kB。业务页按需加载。
- `tests/smoke.sh` 通过首次初始化、HTTP 固定端口、未登录拒绝访问、CLI 恢复、多浏览器、会话撤销、断线重连、冲突与移动布局。默认和减少动效两次采样的帧间隔 P95 约 17.5 / 17.2 ms，均无长任务。未完成低带宽和日志压力审计。
- `sh tests/ups.sh <镜像> <dev.4.deb> <dev.5.deb>` 验证升级后网页检查 XFS 和 TRIM、读取系统日志、开启和关闭实时跟随、UPS 配置、hd-idle 单盘设置、WOL 不支持提示、自动关机策略首次启用、临时保持开机与停用。模拟断电计时、恢复市电清除及卸载后保留原生服务通过。
- `sh tests/auto-policy.sh` 在临时目录模拟关机动作，核对跨午夜、维护、保持开机、RTC 已占用时拒绝操作。没有执行真实关机。`sh tests/ups-policy.sh` 仅记录触发请求。两者都不能证明真实硬件能唤醒。
- 限制日志来源和记录数，隐藏常见凭据所在行。自定义应用仍可能输出无法识别的敏感文本。维护状态仅用 systemd 实际记录，计时器触发时间不作成功依据。

## 开发版限制

- 自动关机默认关闭。仅在可核对状态的隔离测试机使用，避免不可恢复的远程关机。使用主机本地时间。检测到下载进程时保守保持开机，尚不能区分空闲、移动和做种。自定义端口和非标准工具的活动可能无法识别。检查指定局域网 IPv4 设备使用 `iputils-ping`，禁回显设备无法可靠判断。
- RTC 仅在计划关机前写入并核对。手动停用用 `systemctl disable --now barenas-auto.timer`。网卡能力受驱动和固件限制。真实唤醒、停电时的紧急关机与 RTC 联动仍待测。
- 尚未完成真实 USB 驱动、蜂鸣器和自检、真实机械盘休眠、真实局域网双设备和全量安装回归。尚不可作为 Alpha 发行。

## 预设镜像

使用 Debian 的 skopeo 从镜像官方仓库取得 amd64 镜像并打包为 docker-archive，在隔离网络内用 Docker 加载。未修改镜像。运行身份见[预设目录权限](plan.md#预设目录权限)。

- `tests/qbit-local.sh` 在独立网络中使用镜像自带的 qBittorrent 5.3.2，临时目录代替挂载点。六个本地生成的任务使用本地 HTTP Web Seed。实测缓存目录下已有按分类保存的未完成文件，停止并重启进程后六个任务均完成，内容逐字节匹配。
- 在虚拟机内通过网页分别保存三个模板，断开外网后逐项验证拉取失败及目录初始化。加载镜像后在标准项目目录运行 `docker compose up -d --pull never`。qBittorrent 读取缓存、完成路径、自动管理与五个分类。用系统盘缓存和独立 ext4 卷重复下载，Anime、JAV、Moive、TV Show、Webrip 及未分类根目录的文件 SHA256 均一致。未提供公共跟踪器或真实用户数据。
- PeerBanHelper 在 QEMU 默认 CPU 模型触发非法指令。改用 TCG 的 `-cpu max` 后，qBittorrent、OpenList 和 PeerBanHelper 分别在 8080、5244、9898 端口可连接，检查时三个容器均为 running，重启次数为 0。尚未验证实际目标 CPU 和长期稳定性。待验证完整镜像在线拉取、用户自选缓存盘故障及实际对等上传。

## 综合复测

- `TestSessionLifetime` 使用 Go 测试时钟确认第 80 天与后续第 20 天主动续期、被动请求不续期、90 天整到期拒绝访问。
- 安装包 SHA256 为 `0a02b6604f0af26c90aab38897be9420d0f9aee72bf766608b49ba4b6e9d8d39`。浏览器两种动效模式 P95 约 17.1 / 17.2 ms，无长任务。总览新增挂载容量、UPS 供电和服务异常摘要。页面可见时每分钟查询，休眠计数仅反映上次健康检查。
- dev.4 升级到此构建，`tests/storage.sh` 验证 XFS 与 ext4 初始化、回滚、拒绝重放、挂载、合池、重启以及文件和 fstab 校验。Samba 复测账号、共享、发现、访客、缺盘及保留数据流程通过。三个预设的实测使用相同构建。
- 复现预设测试时将 `VM_PRESETS` 指向含 `qbittorrent.tar`、`openlist.tar`、`peerbanhelper.tar` 三份带原始镜像标签的 docker-archive 的目录，再运行 `tests/docker.sh`。用开发包测试，不接入生产网络或磁盘。

## 日志合并后的构建

包 SHA256 为 `1e3771c71f277ca6fe444ed04371eb9c01ac15283619ea378395f93475ce0ae6`。系统日志和 Docker 项目日志共用查看器、SSE 和脱敏逻辑。虚拟机内从网页读取 Compose 日志、开启跟随、关闭弹窗后继续编辑项目，拒绝特权配置和保留草稿通过。Go 模块校验、gofmt、Prettier、Shell 语法、Go 竞态和 vet、前端类型检查、构建和 WSL 浏览器回归通过。两种动效模式 P95 均约 17.3 ms，无长任务。实机验收和同包全量回归仍需完成。
