# 0.1.0-dev.10 验证记录

2026-12-26，Codex。WSL Debian 13 amd64，安装包 `barenas_0.1.0~dev.10_amd64.deb`，SHA256 为 `2c504e18ef34d2bca32e4c02df1b9c2e6ecd64bb20a1a3fc00636f0d36a6859f`。来宾机从 dev.9 升级，使用临时盘和隔离网络。

## 部署进度

[受限助手](../../cmd/barenas-helper/main.go)按实际调用阶段发出安装、检查挂载、拉取镜像、启动并检查服务的提示。服务将当前提示放入原有 SSE 连接的 `docker.progress` 事件。只发送通过校验的项目名及固定文案。完成和中断都会清空进度。新连接可以读取当前阶段，慢连接允许跳过已结束的中间阶段。没有额外轮询或估算百分比。

- [并发与断线测试](../../internal/api/server_test.go)验证中途连接、失败后清除、助手异常断开和配置隔离。
- [浏览器回归](../../tests/docker.cjs)导入含 qBittorrent 同款镜像和第二个服务的 YAML，网页没有显示预设下载路径，保存后回读与原文逐字相同。另一个项目使用本地仓库更新，网页在确认框内依次显示拉取和启动，完成后清除。
- Go 竞态检查、vet、TypeScript、Vite 生产构建、systemd 单元及安装脚本检查通过。Chromium 161 双浏览器、断线重连、管理员重置、375 px 点击和 1280 px 键盘九页导航通过。正常动效和减少动效各切页 20 次，下一帧 P95 分别为 17.4、17.2 ms，均无长任务。0、1、2 个客户端各测 4.2 秒，后端 CPU 增量为 0、0、1 tick，回环流量增量 1056、1397、3258 字节。第二个浏览器限速至 256 Kibit/s 后仍收到 3 个与第一个浏览器时间戳一致的样本。

## 完成盘空间不足

在隔离的 WSL 用户、挂载和网络命名空间里运行 qBittorrent 5.3.2。用 4 MiB tmpfs 模拟完成盘，预占 3.5 MiB，下载 1 MiB 自制文件。Web API 报告进度 100% 和 `stalledUP`，实际 `content_path` 仍在缓存盘。原生日志记录 `No space left on device`。缓存文件与原始数据逐字节相同。目标文件逻辑大小也是 1 MiB，实际只分配了 512 KiB，内容不同。

### 恢复步骤

1. 保留缓存盘和任务。查看 qBittorrent 执行日志，区分实际内容路径和计划保存路径。先确认磁盘挂载正常。
2. 单独保留完成盘上的残缺副本。若同名文件来源不确定，先独立备份。恢复时 qBittorrent 可能清理原目标位置的同名文件。
3. 释放足够空间，建立新的空目录，用 qBittorrent 的「设置保存位置」将任务移入。检查最终路径并强制重新校验，确认无误后再恢复分类管理。
4. BareNAS 不自动删除或重试。仅凭下载进度、做种状态或文件大小不能判断移动成功。dev.10 的自动关机策略读取的是任务状态，移动失败后仍在做种的任务按做种策略处理，维护时可临时保持开机。[dev.11](dev.11.md#自动关机) 增加文件位置核对，升级后需重新保存策略。

[故障测试](../../tests/qbit.py)通过原生 Web API 指定新的空目录。恢复文件逐字节校验通过，原目标的隔离副本不变。关闭 Web 种子后由测试对端接收并验证 16 KiB 数据块。未测试用户在 qBittorrent 页面手动强制校验和恢复分类。

```sh
QBIT_FULL=1 sh tests/qbit-local.sh "$HOME/.cache/barenas-test/presets/qbittorrent-nox"
```

## 同包回归

- Docker 缺盘、权限、空间不足、外部变更、端口占用和旧部署重启拒绝均通过。移除部署和删除项目后数据仍在。卸载后通过来宾机控制台修改另一个项目，原生 Compose 校验、重装和重新发现通过。
- 三个预设离线拉取均报告失败。停止控制器后，用缓存镜像分别加载并执行原生 Compose。qBittorrent 跨盘五分类和未分类共六个文件 SHA256 全部匹配。OpenList、PeerBanHelper 和 qBittorrent 的服务端口可连接，三个容器均在运行，重启计数为零。未验证公网拉取。
- Samba 通过真实 smbclient 验证读写、只读、未授权拒绝、改密、访客只读和缺盘拒写。删除共享保留文件，卸载控制器后 smbd 仍在运行。
- UPS 通过 NUT dummy-ups 模拟断电、恢复供电和取消倒计时。验证逐盘休眠参数、定时器、临时保持、禁用策略、不支持 WOL 时的提示及卸载后保护服务运行。
- 安装、升级、80 端口冲突后恢复、卸载与重装通过。账号、设置及服务锁文件 SHA256 一致。

- 另用 dev.10 在空白来宾机直接安装，重复安装同版本，测试端口占用和卸载重装，全部通过。复现时将下方第一个包也指定为 dev.10。
- 合并开启 VM_NVME 与 VM_FAULTS。正常及告警 NVMe、XFS 与 ext4 初始化和重新挂载、mergerfs 创建和修改、删除重建、并发保护、重放拒绝与写盘失败处理均通过。重启及卸载后重新拉起成员与池，成员、合池文件和 fstab 校验通过。
- 首轮断线测试在请求发出后立即关闭连接，未观察到第五盘分区，无法证明操作已开始。[修订后的测试](../../tests/storage_errors.py)在来宾机临时拦住 mkfs.ext4，确认已进入格式化步骤再关闭 HTTP，随后放行原生程序。屏蔽初始挂载点后 fstab 回滚，重放被拒，按同一 ext4 UUID 恢复挂载。
- 常规 qBittorrent 测试再次出现一次上传握手中断。为排除六个任务轮换对握手的影响，在确认全部任务完成后只保留一个测试任务做种，等待其余五个进入停止状态再连接。未修改产品配置。连续三次验证缓存、重启续传、六个文件、做种策略和实际上传，另跑一次满盘恢复通过。尚未确定此前握手偶发中断的唯一原因。

## 切页性能

[浏览器脚本](../../tests/smoke.cjs)预热系统日志和总览后，用 Chromium 161 的 DevTools Timeline 记录两种动效下相同的 20 次切页。每组记录 40 个相邻动画帧间隔，按 60 Hz 的 1.5 倍帧周期检查是否超过 25 ms。点击至下一帧回调时间包含等待浏览器调度的时间。下表为开启跟踪后的单轮数据，布局及绘制按追踪中的完整事件数计。

| 动效 | 下一帧 P95 | 超过 25 ms | 长任务 | Layout | Paint | UpdateLayoutTree |
| --- | --- | --- | --- | --- | --- | --- |
| 正常 | 17.5 ms | 0 | 0 | 43 | 175 | 86 |
| 减少 | 17.2 ms | 0 | 0 | 31 | 61 | 51 |

正常动效增加绘制次数，未观察到持续掉帧。本轮使用 WSL 无头浏览器，不能推断低功耗终端上的实际显示效果。

## 双栈隔离和会话

[网络测试](../../tests/lan.py)直接从本页安装包提取程序，在 WSL 内创建一个服务端、两个可信客户端和一个非可信客户端。各自使用独立网络命名空间，通过三对 veth 相连。临时规则只存在于测试服务端，未更改宿主机防火墙。

- 加规则前，非可信客户端可以通过 IPv4 和 IPv6 访问建号接口。按来源限制 TCP 80 后，两次请求均被拒绝，nftables 计数增加 2。可信客户端分别通过 IPv4 建号、IPv6 登录。
- IPv4 客户端退出后，原 Cookie 访问设置或重连 SSE 均返回 401。IPv6 客户端仍可修改温度单位，原 SSE 收到新版本。退出全部设备、改密、CLI 重置三种情况分别验证两端事件流关闭、旧 Cookie 无法重连。服务标准错误输出中未出现设置码、测试密码或会话令牌。
- IPv6 客户端连续连接并主动关闭 5000 条事件流，每次接着请求设置。每 1000 次采样一次，服务进程文件描述符均为 9，RSS 依次为 144808、145412、16424、16388、16352 KiB。设置请求 P95 为 0.391 ms，包含创建连接的耗时。测试使用本地虚拟链路，不代表物理局域网延迟。

## SSH 维护与容器端口

[SSH 测试](../../tests/guest_ssh.py)使用独立的虚拟机、回环端口转发、临时密钥和通过串口核对的来宾机 SSH 主机公钥。安装包没有引入 SSH 依赖。[测试专用包](packages.md#dev10-ssh-验收附加包)仅用于此场景。

1. API 保存标准 Compose 项目。卸载 BareNAS，确认管理套接字和可执行文件已移除。用 SSH 登录来宾机，执行 `docker compose config -q`、`pull` 和 `up -d --wait`。追加 `restart: unless-stopped` 并再次部署，容器 ID 改变。
2. 在该容器的网络命名空间运行临时监听器。通过 QEMU 访问来宾机 IPv4 端口 18080，收到容器侧 8000 端口的测试响应。仅在 nftables 的 input 链限制 18080 后，响应仍能到达。增加早于 DNAT 的临时 prerouting 规则后请求被拦截，规则命中计数非零。移除此测试表后恢复访问。
3. 重装同一开发包，验证项目无需重新导入，返回运行中的服务、发布端口和 SSH 修改后的 YAML。

这是 Docker 默认桥接网络下的 IPv4 转发结果。实际主机应分别核对 IPv4 和 IPv6。BareNAS 不修改宿主机防火墙。测试机未接入真实局域网。

## 只读维护和高频日志

[来宾机测试](../../tests/debian.py)在 UPS 回归完成后停止测试机的 fstrim.timer，用仅执行 `/usr/bin/false` 的临时 fstrim.service 模拟维护失败。执行前核对实际 ExecStart。没有调用真实 TRIM 或 XFS 检查。

- 原生 systemd 报告 `Result=exit-code`，接口报告 `failed` 和 `exit-code`，XFS 计时器缺失。首轮浏览器测试按独立元素完全匹配结果文字超时。改为在「执行结果」行内检查，网页结果与接口一致。打开页面前后服务启动时间和计时器上次触发时间均不变。
- 测试单元向 journal 持续输出带编号的普通记录和虚构密码。[浏览器](../../tests/ups.cjs)选择「磁盘维护」并开启跟随，确认敏感行被替换、保留最新 300 行并滚动到底部。关闭跟随后切回不超过 100 行的快照，观察 900 ms 内容未变。未以该测试证明真实盘休眠期间的物理 I/O 行为。

## 复现

按 [README](../../README.md#构建与验证)准备浏览器和安装包，使用 Debian 13 nocloud amd64 的 qcow2 原始镜像。需要 QEMU、dpkg-dev、fdisk、e2fsprogs 和 Debian 软件源。网络测试需要 Python 3.13、iproute2、nftables、可用的非特权用户和网络命名空间。SSH 测试需要 OpenSSH 客户端及 ssh-keygen。Docker 测试额外准备[四个官方 deb](dev.3.md)和[三个 docker-archive](dev.5.md#预设镜像)。以下命令由普通用户运行，来宾机不接入物理磁盘。

```sh
set -e
cache="$HOME/.cache/barenas-test"
export NODE_PATH="$cache/node_modules"
set -- "$cache/debian-13-nocloud-amd64.qcow2" \
  build/barenas_0.1.0~dev.9_amd64.deb build/barenas_0.1.0~dev.10_amd64.deb
sha256sum "$3"
unshare -Ur python3 tests/lan.py "$3"
python3 tests/debian.py "$@"
sh tests/samba.sh "$@"
sh tests/ups.sh "$@"
VM_NVME=1 VM_FAULTS=1 sh tests/storage.sh "$@"
VM_SSH=1 sh tests/docker.sh "$@" "$cache/docker-deps"
VM_PRESETS="$cache/presets" sh tests/docker.sh "$@" "$cache/docker-deps"
```

同包验证只覆盖上述开发环境和用例。实物 UPS、机械盘休眠、RTC、WOL、Windows 发现、双机网络等仍按[实机清单](hardware.md)验收。
