# 0.1.0-dev.15 验证记录

2026-12-26，WSL Debian 13 amd64。安装包 `barenas_0.1.0~dev.15_amd64.deb`，SHA256 为 `86beb653d84d6a970a5ec2dfbc1f5340ddf2313ac7c7c91822ab78e869480d26`。

## 局域网同步

修复 [dev.14 的跨浏览器同步问题](dev.14.md#同步问题)。[查询客户端](../../web/src/api.ts)使用 TanStack Query 的 `networkMode: "always"`，即使浏览器发出 offline 通知也允许直接向 NAS 发起读取。保留禁用自动重试、事件断开时禁止提交和重连后重新获取快照的策略。没有额外轮询或运行依赖。

## 验证结果

- [浏览器回归](../../tests/smoke.cjs)在第二个 Chromium 会话中主动发出 offline 通知，并单独验证 NAS 接口可达。分别在 375 px、1280 px 用键盘和鼠标选择、取消、制造冲突、重新加载和保存。四组均通过，版本从 4 增至 12。每次提交后核对另一个会话的选中项及后端版本。重置管理员并重建后仍为第 12 版。
- 另行切断客户端网络并重启服务。确认离线禁止保存，重连后保留旧草稿并显示冲突。模拟的 Docker 列表用于验证删除对话框焦点、模板切换和刷新提示。真实服务表单在 [dev.14 虚拟机](dev.14.md)中测试。
- 正常动效和减少动效各切页 20 次，下一帧 P95 为 17.5 和 17.0 ms。两组均无长任务或超过 25 ms 的帧间隔。无客户端、单客户端、双客户端各静置 4.2 秒，CPU 增量为 0、1、0 tick，回环流量增量为 1056、1398、2174 字节。第二个客户端限速至 256 Kibit/s，收到两个同时间戳的共享采样。
- [隔离双栈网络](../../tests/lan.py)验证访问过滤、登录撤销及脱敏。5000 次 SSE 重连每 1000 次抽样均为 9 个文件描述符，设置请求 P95 为 0.394 ms。
- Go 竞态测试、vet、gofmt、Prettier、TypeScript、Vite 生产构建、systemd 单元、打包脚本和包内二进制比对通过。三款预设配置、UPS 和自动关机策略测试通过。尚未进行[实机验收](hardware.md)。

- [同包安装](../../tests/debian.py)验证首次安装、覆盖安装、端口冲突与恢复、卸载和重装，账号、锁和设置文件摘要保持一致。

## 复现

使用 [README](../../README.md#构建与验证) 和 [dev.13](dev.13.md#复现) 所述环境。

```sh
set -e
cache="$HOME/.cache/barenas-test"
export NODE_PATH="$cache/node_modules"
pkg=build/barenas_0.1.0~dev.15_amd64.deb
sha256sum "$pkg"
sh tests/smoke.sh
unshare -Ur python3 tests/lan.py "$pkg"
python3 tests/debian.py "$cache/debian-13-nocloud-amd64.qcow2" "$pkg" "$pkg"
```
