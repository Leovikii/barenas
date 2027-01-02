# BareNAS 0.1.0 发布台账

[安装与使用](release.md) · [技术基线](plan.md) · [正式版验收](stable.md) · [实机记录](hardware.md) · [后续问题](../0.1.1/ledger.md)

## 正式版实施与验收

0.1.0 为首个正式版，面向 Debian 13 amd64 全新安装。候选包摘要、测试环境和结果见[候选包验收](stable.md#候选包验收)。

| 编号 | 交付与验证 |
| --- | --- |
| W56–W59 | [维护时间](stable.md#w56-维护时间)按本地时间显示，升级时正常退出，重连后核验结果，清除预览版兼容。 |
| W60 | [配置保存](stable.md#w60-配置归属与保存冲突)先核对编辑基线，允许重建专属单元，保留第三方无关配置。 |
| W61 | [日志与容器查询](stable.md#w61-日志性能及同类查询审计)减少重复查询，保留告警、分页及脱敏。见[实机性能对照](hardware.md#w61-只读性能对照)。 |

[自动关机、RTC 和 UPS](hardware.md#w61-自动关机rtc-与-ups-实机复验)及 [WOL](hardware.md#w61-网络唤醒实测)通过现场测试。[S3 睡眠](hardware.md#w61-睡眠后立即恢复)未通过，暂停生产机复测。其余[待验项](hardware.md#仍需时间或现场配合)单列。

## 正式版前兼容清理清单

- Beta.1 已移除 W28 旧容器身份、W33 旧桥接模板、W43 旧共享识别和策略单元迁移。
- 正式版已移除 W47 旧时区模板兼容。[W59](stable.md#w59-兼容退出与候选包)核验兼容标记清零，保留用户项目和数据。

## 历史记录

各阶段原文保存在 [0.1.0 标签](https://github.com/Leovikii/barenas/tree/0.1.0/docs/0.1.0)。离线可用 `git show 0.1.0:docs/0.1.0/ledger.md` 查阅[完整台账](https://github.com/Leovikii/barenas/blob/0.1.0/docs/0.1.0/ledger.md)。

| 阶段 | 主要内容 |
| --- | --- |
| [开发期](https://github.com/Leovikii/barenas/blob/0.1.0/docs/0.1.0/dev.md) | A1–A11 基础模块与交付 |
| [Alpha.1](https://github.com/Leovikii/barenas/blob/0.1.0/docs/0.1.0/alpha.1.md) | 首轮安装、功能修复与验收 |
| [Alpha.2](https://github.com/Leovikii/barenas/blob/0.1.0/docs/0.1.0/alpha.2.md) | W24–W31 UPS、组件、日志、卷根挂载、权限和电源 |
| [Alpha.3](https://github.com/Leovikii/barenas/blob/0.1.0/docs/0.1.0/alpha.3.md) | W32–W38 容器网络、部署恢复、取消磁盘轮询和任务胶囊 |
| [Alpha.4](https://github.com/Leovikii/barenas/blob/0.1.0/docs/0.1.0/alpha.4.md) | W39–W43 凭据、权限反馈、Samba 和日志降噪 |
| [Alpha.5](https://github.com/Leovikii/barenas/blob/0.1.0/docs/0.1.0/alpha.5.md) | W44–W46 时区和 OpenList 目录选择 |
| [Alpha.6](https://github.com/Leovikii/barenas/blob/0.1.0/docs/0.1.0/alpha.6.md) | W47–W49 容器时区与文件复制移动 |
| [Beta.1](https://github.com/Leovikii/barenas/blob/0.1.0/docs/0.1.0/beta.1.md) | W50–W55 更新、电源策略、性能和兼容清理 |
