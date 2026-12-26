# 0.1.0-dev.11 验证记录

2026-12-26，Codex，WSL Debian 13 amd64。安装包 `barenas_0.1.0~dev.11_amd64.deb`，SHA256 为 `3342a4ab34083ac90091025c5986e2da0c830eaca049a49e0c59aa266a27e578`。本轮只使用临时目录、隔离网络及 QEMU 临时盘。

## 休眠状态

[健康缓存](../../internal/api/health.go)原来只在本次响应中标记休眠，总览读取的缓存没有更新。现按 WWN 保留最近一次有效测量值和采样时间，另更新当前状态。首次检查就休眠时仅记录休眠，不补造温度。确认设备已离开清单后移除对应缓存。总览继续使用已有状态，不轮询 SMART。

- [Go 测试](../../internal/api/server_test.go)覆盖首次休眠、已采样后休眠、恢复、状态未知、移除设备及总览计数。
- [Chromium 回归](../../tests/smoke.cjs)以模拟响应验证从健康页到总览再返回，仍显示原温度，只请求一次健康接口。九页导航、登录撤销、设置冲突、断线重连通过。正常和减少动效各切页 20 次，下一帧 P95 为 17.4、17.2 ms。两组均无长任务或超过 25 ms 的帧间隔，DevTools 记录的 Paint 事件分别为 185 和 61 次。

## 自动关机

[策略操作](../../internal/power/auto.go)校验配置版本、定时器活动状态和临时保持状态。旧页面无法直接停用已变更的计划，也不能用旧草稿重新开启已停用的计划。切换临时保持时清除已累计的空闲时间。

[下载判断](../../internal/power/auto.sh)在容器内核对做种任务的实际内容路径与保存目录。若文件仍在其他位置，返回未完成移动，暂停常规关机。路径信息缺失时保持开机。该检查不读取文件内容，不传出文件名和密钥，不改变 UPS 紧急保护。已安装的 dev.9、dev.10 脚本需在网页重新保存一次自动关机策略才能更新。

[满盘故障复现](dev.10.md#完成盘空间不足)使用同一 qBittorrent 5.3.2 和本地自制任务。文件停留在缓存盘时为 `stalledUP`，实际策略函数返回 `pending-move`。改到空目录并确认数据完整后恢复 `seeding`。普通模式下也验证六个下载、重启续传和 16 KiB 对端上传。[模拟关机测试](../../tests/auto-policy.sh)验证即使关闭「做种时保持开机」，未完成移动也会阻止常规关机。

## 开发包回归

- 运行 Go 竞态测试、vet、gofmt、Prettier、TypeScript、Vite 构建、systemd 单元及安装脚本检查。健康缓存和并发服务摘要测试另在竞态检测下连续运行 25 次。二进制和受限助手均与 deb 内副本逐字节一致。内嵌 Shell、systemd 文件、模板及软件源公钥固定使用 LF。
- [双栈隔离测试](../../tests/lan.py)通过。验证 IPv4 与 IPv6 防火墙、单设备及全部设备撤销、改密、管理员重置、日志无测试凭据。IPv6 事件流重连 5000 次，每 1000 次采样文件描述符均为 9，设置请求 P95 为 0.409 ms。
- [全新安装](../../tests/debian.py)单独用同一份 dev.11 包执行首次安装、同版覆盖、卸载与重装。服务随系统启用，root 可初始化，nobody 访问控制接口失败。临时占用 80 端口时启动及状态查询失败，释放端口后恢复。卸载后两个 socket 均消失，端口冲突、卸载、重装后账号、设置和锁文件摘要均未改变。本次为未建号状态，已登录会话另由浏览器测试覆盖。
- 从 dev.10 升级到 dev.11。两个独立登录会话先后操作同一策略。开启保持后旧请求试图停用、停用后旧请求试图重新启用，均收到 409，原状态保留。NUT 模拟断电和复电取消、hd-idle 逐盘配置、WOL 不支持提示、维护失败只读展示、日志跟随和脱敏均通过。
- 五块 SCSI 临时盘加两块虚拟 NVMe 和一块 AHCI 虚拟盘。NVMe 正常与告警、XFS 和 ext4 初始化、合池、断线恢复及并发拒绝通过。重启和卸载后的成员、合池文件及 fstab 校验通过。
- 停止管理服务后通过原生 Compose 离线启动三款预设。跨盘移动后六个文件 SHA256 正确，容器内的策略检查识别实际做种状态，未影响正常做种。三个服务端口可达，容器重启计数均为零。
- [Samba 回归](../../tests/samba.sh)通过。客户端权限、访客访问、缺盘保护、移除共享和卸载后的文件与状态保留均通过检查。Windows 网络发现仍需实测。

## SATA 自检与待机

[存储测试](../../tests/debian.py)使用 QEMU AHCI 虚拟盘。原生 smartctl 经健康接口返回温度 31 °C、通电 1 小时、启停 100 次。短测和长测分别返回「自检已启动」，原生自检记录从一条增加到两条，均为 `Completed without error`。

首次试验中，`smartctl -s standby,now` 报告已进入待机，下一次 `smartctl -n standby,3,5` 却报告活动或空闲。第二次试验仅在来宾机临时替换 smartctl 的返回值，模拟待机状态码 3。健康接口保留上次采样时间和读数，状态变为休眠，总览计数为 1。恢复原生工具后状态正常，计数回到 0。此项只验证软件处理。机械盘是否持续停转、长测期间关机保护、实际断电与唤醒仍需[实机验收](hardware.md)。

## 复现

按[上版环境说明](dev.10.md#复现)准备镜像、依赖与浏览器。下载测试使用与预设相同版本的 qBittorrent 可执行文件。以下命令在 WSL Debian 中以普通用户运行。

```sh
set -e
cache="$HOME/.cache/barenas-test"
export NODE_PATH="$cache/node_modules"
set -- "$cache/debian-13-nocloud-amd64.qcow2" \
  build/barenas_0.1.0~dev.10_amd64.deb build/barenas_0.1.0~dev.11_amd64.deb
sha256sum "$3"
python3 tests/debian.py "$1" "$3" "$3"
sh tests/smoke.sh
unshare -Ur python3 tests/lan.py "$3"
sh tests/auto-policy.sh
sh tests/ups-policy.sh
sh tests/qbit-local.sh "$cache/presets/qbittorrent-nox"
QBIT_FULL=1 sh tests/qbit-local.sh "$cache/presets/qbittorrent-nox"
sh tests/samba.sh "$@"
sh tests/ups.sh "$@"
VM_SATA=1 VM_NVME=1 VM_FAULTS=1 sh tests/storage.sh "$@"
VM_PRESETS="$cache/presets" sh tests/docker.sh "$@" "$cache/docker-deps"
```
