# 0.1.0-dev.12 验证记录

2026-12-26，WSL Debian 13 amd64。安装包 `barenas_0.1.0~dev.12_amd64.deb`，SHA256 为 `6a55d466da002613f12d15b183fd5b91d7e5522b7b8db64ca9b16c31eed554ee`。

## 新盘入口

此前[存储页](../../web/src/Storage.tsx)依据非空 WWN 等字段自行判断，会为部分后端拒绝的磁盘显示初始化按钮。现在设备清单返回 `canFormat`，与[预览和执行](../../internal/storage/volume.go)共用同一组设备条件。这个值只决定是否显示入口，服务不会把它作为写入授权。预览和写入前仍需复核实际设备、签名、占用、配置及目标路径。

[设备测试](../../internal/storage/volume_test.go)覆盖重复 WWN、未知标识格式、缺少磁盘序号、分区、UUID、RAID、LVM、交换区、只读、过小设备，以及确认后设备身份或容量改变。未放宽支持的 WWN 范围。无法通过身份核验的 NVMe 仍可按硬件能力读取健康信息。

## 电源页

此前列出 N 块合适的 SATA 盘会调用 1 + N 次 lsblk，对每个活动盘读取 SMART 和自检记录。现在[电源页后端](../../internal/power/idle.go)复用同一次 lsblk 清单，核对每块盘的 WWN 链接后只执行 `smartctl -d sat -n standby,90,91` 查询电源状态。成功显示运行中，退出码 90 显示休眠，其他失败显示未知。健康页仍按需读取详细数据。

## 开发包验证

- Go 竞态测试、vet、TypeScript、Vite、systemd 单元及安装脚本检查通过。包内主程序与受限助手和构建目录副本逐字节相同。
- [Chromium](../../tests/smoke.cjs) 验证模拟的不可初始化磁盘不显示操作按钮，375 px 和 1280 px 九页导航、双浏览器、撤销与恢复通过。正常与减少动效切页下一帧 P95 为 17.5 和 17.2 ms，均无长任务或超过 25 ms 的帧间隔。0、1、2 个浏览器静置时 CPU 增量均为 0 tick，回环流量增量分别为 1056、1398、3250 字节。第二个浏览器限速 256 Kibit/s 时仍收到 3 个时间戳相同的共享样本。

- 设备筛选、休眠配置、健康缓存和服务摘要相关测试在竞态检测下各重复 25 次。自动关机、UPS 策略和三项 Compose 预设校验通过。
- [双栈隔离](../../tests/lan.py)验证入站过滤、登录撤销和审计脱敏。5000 次 SSE 重连期间每 1000 次抽样均为 9 个文件描述符，设置请求 P95 为 0.387 ms。

- [安装测试](../../tests/debian.py)用同一份 dev.12 包全新安装、覆盖安装、模拟端口占用、恢复、卸载并重装。原有状态文件摘要相同。存储与 UPS 两台虚拟机分别从 dev.11 升级。
- [电源回归](../../tests/ups.cjs)验证逐盘设置、NUT 模拟断电和恢复、WOL 不支持提示、计划冲突与临时保持，另验证维护状态、日志跟随、脱敏和取消订阅。卸载后保留原生服务与配置。
- [SATA 测试](../../tests/debian.py)先读取虚拟 AHCI 盘的运行状态，再仅对完全匹配的电源查询参数和 WWN 路径模拟返回 90，接口显示休眠。恢复原生 smartctl 后显示运行中。健康接口的休眠缓存、短测和长测均通过。这验证了调用参数和状态转换，机械盘停转仍需[实测](hardware.md)。
- [存储页](../../tests/storage.cjs)验证两块空白盘可初始化，分别建立 XFS 和 ext4 后，设备清单不再允许初始化。NVMe 正常与告警、挂载回滚、合池成员保护、分区及格式化失败禁止重试、跨会话令牌和并发请求检查通过。断线后使用原 UUID 恢复挂载。重启、卸载管理程序及重新挂载存储池后，两个成员文件、合池文件和 fstab 的 SHA256 均与初始值一致。

## 复现

沿用 [dev.11 的准备步骤](dev.11.md#复现)，使用隔离网络和一次性虚拟盘。

```sh
set -e
cache="$HOME/.cache/barenas-test"
export NODE_PATH="$cache/node_modules"
set -- "$cache/debian-13-nocloud-amd64.qcow2" \
  build/barenas_0.1.0~dev.11_amd64.deb build/barenas_0.1.0~dev.12_amd64.deb
sha256sum "$3"
python3 tests/debian.py "$1" "$3" "$3"
sh tests/smoke.sh
unshare -Ur python3 tests/lan.py "$3"
sh tests/auto-policy.sh
sh tests/ups-policy.sh
VM_SATA=1 VM_NVME=1 VM_FAULTS=1 sh tests/storage.sh "$@"
sh tests/ups.sh "$@"
```
