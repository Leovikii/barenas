# 0.1.0-dev.14 验证记录

2026-12-26，WSL Debian 13 amd64。安装包 `barenas_0.1.0~dev.14_amd64.deb`，SHA256 为 `f0d39fb6f598519434d8c6e2952667c9d116527bf9261f5a814cbc838cb39737`。本版发现跨浏览器同步问题，见 [dev.15](dev.15.md)。

## 编辑与导航

[共用草稿逻辑](../../web/src/draft.tsx)对比弹窗打开时的值与当前值。修改后的表单在放弃前先确认。Docker 自定义项目切换模板或导入覆盖 YAML 时也先确认。草稿仅保存在当前页面内存中。关闭浏览器的原生提醒取决于浏览器策略，不能保证在进程被终止时保留数据。

- [Chromium](../../tests/smoke.cjs) 在 375 和 1280 px 验证九页导航、方向键循环、Enter 打开、删除项目默认聚焦取消、切换模板时保留 YAML、Esc 返回、缩放保留焦点、系统设置离开确认。使用模拟 Docker 列表。浏览器刷新触发离开提示，取消刷新保留输入。
- [实测弹窗](../../tests/draft.cjs)在隔离 Debian 虚拟机中按 Esc 并选择「继续编辑」，核对格式化确认标识、共享名、UPS 断电延时和逐盘休眠分钟数。随后原表单可继续提交。
- Docker 编辑器拒绝受限配置后仍保留 YAML。首轮测试在服务端回读未结束时按 Esc，忙碌状态正确拦截关闭。改为等待取消按钮可用后重测，继续编辑、保存、启停、缺盘恢复、卸载后 SSH 重建和重装发现均通过。
- 存储、Samba、UPS 三组回归通过。覆盖挂载失败恢复、合池与重启、共享权限与缺盘、NUT 模拟断电、自动关机冲突和维护日志。未接入真实盘与 UPS。

## 同步问题

扩展 A7 测试后，首轮窄屏键盘操作在第二个浏览器等待华氏单位时超时。复查确认服务器已接受第 6 版设置，第二个浏览器接收到第 5、6 版事件和后续采样，EventSource 处于 OPEN 状态。直接请求得到第 6 版，但页面未发起读取请求。浏览器此时报告 `navigator.onLine === false`。故本版未通过扩展的 A4 与 A7 组合测试。

## 复现

沿用 [dev.13 环境](dev.13.md#复现)，用以下命令复测开发包。当前浏览器测试包含离线提示回归，在 dev.14 会触发上述失败。

```sh
set -e
cache="$HOME/.cache/barenas-test"
export NODE_PATH="$cache/node_modules"
set -- "$cache/debian-13-nocloud-amd64.qcow2" \
  build/barenas_0.1.0~dev.13_amd64.deb build/barenas_0.1.0~dev.14_amd64.deb
VM_SATA=1 VM_NVME=1 VM_FAULTS=1 sh tests/storage.sh "$@"
sh tests/samba.sh "$@"
sh tests/ups.sh "$@"
VM_SSH=1 sh tests/docker.sh "$@" "$cache/docker-deps"
```
