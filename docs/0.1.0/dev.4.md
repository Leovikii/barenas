# 0.1.0-dev.4 验证记录

## UPS

WSL Debian 13 核对 stable/security 候选版本，NUT 2.8.1-5+deb13u1、hd-idle 1.21+ds-1+b8、ethtool 1:6.14.2-1。均按需安装。

- `tests/nut.sh` 使用解包后的 NUT 组件，在隔离网络内以普通用户运行 dummy-ups、upsd 和 upsc。模拟 OL → OB → OL 通过。
- `sh tests/ups-policy.sh` 用临时目录中的替身记录 upsmon 请求，验证延时、电量、续航、缺失值、复电和矛盾状态。未请求宿主机关机。
- `sh tests/ups.sh <Debian13-nocloud.qcow2> <dev.3.deb> <dev.4.deb>` 首次通过的安装包 SHA256 为 `ae189df457f505ff7f68ce99a3942cdeebcfa7631de2ac8c51d000289618f77b`。网页安装 NUT，由测试脚本配置单台 dummy-ups 和本机 primary。网页显示市电、98% 电量并设置 900 秒延时、10% 电量阈值。模拟断电生成计时文件，恢复供电后删除。卸载 BareNAS 后 nut-monitor 和 barenas-ups.timer 仍运行。
- 保护由 systemd 每 15 秒采样，超阈值后复核再调用 upsmon。原生低电量保护不受网页状态影响。查看 `systemctl status nut-monitor barenas-ups.timer` 和 `journalctl -u barenas-ups.service`。停用附加保护使用 `systemctl disable --now barenas-ups.timer`。本机配置在 `/etc/nut/barenas-limits`。

真实 UPS、驱动初始化、蜂鸣器、自检、真实断电关机及恢复供电开机仍需验证。禁止以模拟测试替代实机验收。

## 逐盘休眠

包 SHA256 为 `6c8fdfadbb9565eb69c17ccb1f6d944740d64c1dd1656319b98420a93154f37c`。复测上述 UPS 流程通过。网页安装 hd-idle 并给两块虚拟机械盘中的一块设置 30 分钟。来宾机确认默认 `-i 0`，仅指定 WWN 的磁盘设置 1800 秒，服务运行且卸载 BareNAS 后仍有效。物理停转及唤醒次数未实测。
