# 0.1.0-dev.16 验证记录

2026-12-26，WSL Debian 13 amd64。安装包 `barenas_0.1.0~dev.16_amd64.deb`，SHA256 为 `21cd8b4f5b7202b1c8a1cd8fd24ca4efe6a1b83c1eaded268b6cf74b10571414`。

## 临近唤醒保护

此前自动关机会寻找距离当前超过五分钟的唤醒时间。若周一 01:00 准备关机，计划仅在周一 01:05 唤醒，就会跳到下一周。现在先选最近一次计划，再于写入 RTC 前复核剩余时间。距离唤醒五分钟以内或正处于唤醒分钟时保持开机，清除累计空闲时间。再次满足连续空闲和所有活动检查后，才允许新的关机尝试。

网页和关机脚本共用[日期函数](../../internal/power/wake.sh)。预览只运行内嵌的日期计算，按 NAS 时区显示。保存时将该函数与[关机策略](../../internal/power/auto.sh)一起写入独立脚本，原生 systemd 定时器不依赖管理服务。原有计划须在网页重新确认保存一次。识别到正在使用旧版脚本会显示提醒，外部修改的未知脚本仍拒绝覆盖。

## 验证结果

- [策略测试](../../tests/auto-policy.sh)固定 UTC 周一 01:00。计划设为 01:00、01:01、01:05 时均阻止关机且不写 RTC。01:06 时按原计划写入模拟闹钟。周日、跨年和下周同一工作日检查通过。柏林时间 2026-03-29 02:30 不存在，date 报错后保持开机。
- [浏览器与 Debian 来宾机](../../tests/ups.cjs)从 dev.15 升级。保存后「定时唤醒」显示 2026-12-26 08:00 UTC，停用后清除计划预览。操作前后虚拟 RTC 闹钟一致。「硬盘休眠 → 查看日志」直达「休眠与关机」，返回两条服务日志。双会话冲突、临时保持、模拟 UPS 断电和复电、维护记录与日志脱敏通过。
- [虚拟 RTC](../../tests/debian.py)另起一次 QEMU 回归。来宾机确认虚拟化类型为 qemu、初始闹钟为空。对安装后生成的策略副本跳过无关活动检查，将关机命令替换为记录闹钟并返回失败。两分钟计划未触发写入，十分钟计划写入虚拟 RTC 后读回的时间戳与预期完全一致。模拟关机失败后闹钟恢复为空。未对宿主机写入 RTC，未执行关机，不能据此证明主板可以实际唤醒。
- Go 竞态测试、vet、格式检查、TypeScript、Vite、systemd 单元、安装脚本和包内二进制比对通过。Chromium 九页导航、宽窄屏键盘鼠标、双会话保存冲突和断线回归通过。正常与减少动效各切页 20 次，下一帧 P95 为 17.2 和 17.1 ms，均无长任务或超过 25 ms 的帧间隔。5000 次 SSE 重连每 1000 次抽样均为 9 个文件描述符，设置接口 P95 为 0.384 ms。

## 已有卷与存储池

在 [WSL 内的临时磁盘](../../tests/storage_errors.py)上复测 XFS、ext4、分区与格式化失败、并发请求和断线恢复。挂载失败的 ext4 卷经原生 mount 写入测试文件并记录 SHA256，卸载后由 BareNAS 按已有 UUID 接入。把该卷加入双盘池并切换到 mfs，通过池读取相同内容。移出该卷并恢复 epmfs 后，文件从池中消失，原卷校验值未变。重启、卸载 BareNAS、停用并恢复池成员后，原双盘测试文件、池写入文件与 fstab 均通过校验。虚拟 NVMe 告警、SATA 自检及模拟待机缓存通过。尚未测量机械盘实际停转。

## 合池下载

在同一安装包上用 [Chromium](../../tests/docker.cjs) 安装 mergerfs 2.40.2-5，将两块 768 MiB ext4 虚拟盘合并到 `/srv/pool`。因测试盘很小，最小剩余空间设为 0 GiB。通过通用选择器将下载目录设为池，缓存保留系统盘默认值。停止其中一块盘的挂载，池随之停用。更新被拒绝，空挂载点没有生成 Downloads。恢复后标记文件和管理员编辑过的配置校验通过。

来宾机隔离公网，网页拉取失败符合预期。停止 BareNAS 后，载入本地镜像并用原生 Compose 启动三个项目。qBittorrent 5.3.2 下载[六个自制任务](../../tests/qbit.py)，进行中在 `/opt/docker/qbittorrent/incomplete` 检出非空文件。完成后五分类和未分类文件在池中逐个通过 SHA256 校验，每份仅存在于一个成员盘，缓存无任务文件残留。保留 `Movie → Moive` 和 `TV Show`。三个容器端口均可访问，重启次数均为零。

同包另跑无池场景。缓存指定为 `/srv/data2/bt/cache`，完成盘为 `/srv/data1/Downloads`。卸载缓存盘后更新被拦截，原缓存标记和配置保留。恢复后再次完成六个任务，校验通过。系统盘缓存配单盘的历史结果见 [dev.5](dev.5.md#预设镜像)。

## 浏览器性能

WSL Chromium 161.0.8219.4，约 60 Hz。[切页](../../tests/smoke.cjs)与[日志操作](../../tests/ups.cjs)复用[浏览器跟踪](../../tests/trace.cjs)。切页测 20 次点击到下一帧，日志测中断改密弹窗、实时跟随至 300 行、取消订阅和 20 次上下滚动的连续帧间隔。两组 P95 的含义不同。

| 序列 | 动效 | P95 | 超过 25 ms 的帧间隔 | 布局 / 绘制次数 |
| --- | --- | --- | --- | --- |
| 切页 | 正常 | 17.4 ms | 0 | 43 / 184 |
| 切页 | 减少 | 17.1 ms | 0 | 31 / 61 |
| 日志 257 帧 | 正常 | 16.8 ms | 0 | 38 / 83 |
| 日志 260 帧 | 减少 | 16.7 ms | 0 | 17 / 29 |

两轮切页均无长任务。日志跟随时敏感内容已脱敏，停止后恢复至最多 100 行，持续写入 900 ms 内页面内容不变。

## 卸载后重启

在[独立 Debian 来宾机](../../tests/debian.py)中卸载控制器后重启，核对程序和管理套接字均已移除，数据盘恢复挂载。Samba 访客可读取原共享文件，内容一致。重装后从网页删除共享，原文件仍在。

独立 UPS 来宾机中，hd-idle、barenas-ups.timer 和 nut-monitor 重启后均处于活动状态。触发保护检查成功，模拟设备返回市电状态 OL。常规自动关机计划在重启前已停用，未验证实机断电和唤醒。

Docker 来宾机卸载控制器后，通过 [SSH](../../tests/guest_ssh.py) 从来宾机本地仓库拉取测试镜像，添加 `restart: unless-stopped` 并重建。重启后 worker 自动运行，重装控制器后重新识别运行状态、18080 端口和外部修改。首次复测时脚本将测试地址配到了 Docker 网桥，重装后 HTTP 请求失败。改为按 sysfs 设备链接选择虚拟网卡后，从全新来宾机重跑通过。未改安装包。

## 复现

沿用 [dev.15 环境](dev.15.md#复现)，在 WSL 中运行。硬件验收仍按[实机清单](hardware.md)进行。

```sh
set -e
cache="$HOME/.cache/barenas-test"
export NODE_PATH="$cache/node_modules"
pkg=build/barenas_0.1.0~dev.16_amd64.deb
sha256sum "$pkg"
sh tests/auto-policy.sh
sh tests/ups-policy.sh
sh tests/smoke.sh
unshare -Ur python3 tests/lan.py "$pkg"
set -- "$cache/debian-13-nocloud-amd64.qcow2" build/barenas_0.1.0~dev.15_amd64.deb "$pkg"
VM_SATA=1 VM_NVME=1 VM_FAULTS=1 sh tests/storage.sh "$@"
sh tests/ups.sh "$@"
sh tests/samba.sh "$@"
VM_SSH=1 sh tests/docker.sh "$@" "$cache/docker-deps"
VM_PRESETS="$cache/presets" sh tests/docker.sh "$@" "$cache/docker-deps"
VM_POOL=1 VM_PRESETS="$cache/presets" sh tests/docker.sh "$@" "$cache/docker-deps"
```
