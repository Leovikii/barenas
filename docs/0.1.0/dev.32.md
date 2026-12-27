# BareNAS 0.1.0-dev.32 格式化参数加固、弹窗打磨与杂项清理

W17 · 已完成开发版隔离验收。基线为 [dev.31](dev.31.md)。本轮为进入 `0.1.0-alpha.1` 候选包验收前的最后一次小幅收口：修复 dev.31 复审发现的 2 处底层格式化参数隐患，统一优化全站弹窗的位置、尺寸与进退场动画，并清理 3 处细微残留。

---

## 一、格式化参数加固（可靠性）

| 编号 | 位置 | 现状问题 | 修复要求 |
| --- | --- | --- | --- |
| F1 | [internal/storage/volume.go](../../internal/storage/volume.go#L421) | `wipefs --all --lock=nonblock` 依次擦除 `part1` 与整盘时，关闭 `part1` 会立即触发 `systemd-udevd` 对整盘加 `flock(LOCK_SH)` 探测，导致后续擦除整盘撞锁报 `EWOULDBLOCK` 半途失败 | 改为 `--lock=yes`（与第 428 行 `sfdisk --lock=yes` 一致） |
| F2 | [internal/storage/volume.go](../../internal/storage/volume.go#L428)、[internal/storage/volume_test.go](../../internal/storage/volume_test.go#L128) | `sfdisk --wipe-partitions=never` 在“仅清过分区表、但 1 MiB 偏移或盘尾仍残留旧 btrfs/ZFS/LVM/RAID 签名”的旧盘上新建 `part1` 后，会暴露幽灵签名，导致 `udevadm settle` 误激活或 `verifyUUID()`（`blkid -p`）因双重签名退出码 2 失败 | 改为 `--wipe-partitions=always`（同步更新 `TestGPTScript` 断言） |

---

## 二、全站弹窗位置、尺寸与动效优化（M1–M4）

- **M1. 完整退场动画，消除瞬间消失、空壳淡出与闪跳回中**（[Storage.tsx](../../web/src/Storage.tsx#L186-L195)（L1060）、[Components.tsx](../../web/src/Components.tsx#L244-L260)、[main.tsx](../../web/src/main.tsx#L901-L910)）：
  - `Storage.tsx` 不再用 `{selected && <VolumeEditor />}` 直接卸载 `<Modal opened>`，改为持久渲染 `<Modal opened={!!selected}>` 并缓存上一份状态直至 `onExitTransitionEnd` 再清空；
  - `Components.tsx` 与 `main.tsx` 关闭时保留上一帧标题、内容及 `centered`/`yOffset` 属性，待 `onExitTransitionEnd` 回调结束后再清空状态（退场 130 ms 期间禁用按钮交互防二次提交），彻底消除“空框淡出”和“关闭瞬间 `centered` 翻转闪跳回正中”。
- **M2. 按动静分两档位置 + 按内容分三档宽度**（[theme.ts](../../web/src/theme.ts#L22-L29) 及各业务调用方）：
  - `theme.ts` 默认尺寸由 `lg` 调整为 `md`（440 px），全站各弹窗按以下约定配置（窄屏 `≤ 600 px` 时顶部锁定弹窗收紧为 `yOffset="4vh"`、`max-height: 92dvh`）：

| 所属模块 | 弹窗 | 垂直位置 | 宽度 |
| --- | --- | --- | --- |
| 账号菜单 | 退出所有设备 / 修改管理员密码 | `centered` | `sm` (380 px) |
| 系统组件 | 安装组件确认 | `centered` | `md` (440 px) |
| UPS | 连接 USB UPS / 指令确认 | `centered` | `sm` (380 px) |
| 文件共享 | 停用 Samba / 解除共享 / 移除用户 / 新建与改密用户 | `centered` | `sm` (380 px) |
| 文件共享 | 新建 / 编辑共享目录 | `yOffset="10vh"` | `lg` (620 px) |
| Docker | 停用 Docker 服务 | `centered` | `sm` (380 px) |
| Docker | 部署无参预设（Dockge / PeerBanHelper） | `centered` | `md` (440 px) |
| Docker | 部署 / 编辑有参预设（qBittorrent / OpenList） | `yOffset="10vh"` | `md` (440 px) |
| 磁盘管理 | 格式化磁盘 | `yOffset="10vh"` | `md` (440 px) |
| 存储空间 | 卸载卷 / 解除合并 | `yOffset="10vh"` | `md` (440 px) |
| 存储空间 | 新建 / 编辑存储空间 | `yOffset="10vh"` | `lg` (620 px) |

- **M3. 统一微距上浮淡入动效与遮罩层次**（[theme.ts](../../web/src/theme.ts#L22-L29)）：
  - `transitionProps` 改为微距上浮缩放淡入：`in: { opacity: 1, transform: "translateY(0) scale(1)" }`、`out: { opacity: 0, transform: "translateY(8px) scale(0.98)" }`，进场 `duration: 180`（`timingFunction: "cubic-bezier(0.16, 1, 0.3, 1)"`），退场 `exitDuration: 130`；
  - 遮罩统一配置 `overlayProps: { backgroundOpacity: 0.55, blur: 2 }`；保留 `prefers-reduced-motion` 即时切换。
- **M4. 滚动弹窗标题分割线与滚动条对齐**（[style.css](../../web/src/style.css#L455-L458)（L681–692））：
  - 移除 `.mantine-Modal-header` 的 `margin-bottom: 16px`，改为 `.mantine-Modal-body { padding-top: 16px }`，消除 `.stable-modal` 正文滚动时分割线与滚动条之间的 16 px 悬空缝隙。

---

## 三、顺手清理

| 编号 | 位置 | 现状问题 | 修复要求 |
| --- | --- | --- | --- |
| C1 | [web/src/Storage.tsx](../../web/src/Storage.tsx#L239-L242) | 子设备间接挂载（`paths.length === 0 && d.blocked === "mounted"`）时，「已挂载」徽章显示为灰色而非绿色 | `color` 改为 `paths.length || d.blocked === "mounted" ? "green" : "gray"` |
| C2 | [web/src/style.css](../../web/src/style.css#L637-L647)（L659–667） | `.interface-row` 与 `@media (max-width: 760px)` 被后文高优先级的 `.network-links .interface-row`（L673–676）完全覆盖；L659–667 重复了 L627–636 的全局 Badge 规则 | 移除被覆盖的死规则与重复声明 |
| C3 | [internal/samba/service.go](../../internal/samba/service.go#L47-L51) | `!s.Installed` 时仍计算一行无用的 `s.Revision` | 移除多余赋值 |

---

## 验收清单

- 通过 `gofmt`、`go vet`、`go test -race ./...`、`Prettier`、`tsc --noEmit`、`vite build` 与 `.deb` 构建（含 `PRE_RELEASE_COMPAT` 零残留检查）。
- **格式化隔离复测**（Debian 13 一次性虚拟盘）：
  - 含已有分区的旧盘执行 `wipefs --all --lock=yes` 无锁竞态半途失败；
  - 模拟“已清分区表但 1 MiB 偏移残留旧文件系统签名”的磁盘，经 `sfdisk --wipe-partitions=always` + `mkfs.ext4 -F` 后 `blkid -p`（`verifyUUID`）正常通过且保持未挂载。
- **弹窗与视觉回归**（375 / 1280 px、中英文、键鼠与减少动效）：
  - 存储、共享、Docker、设置所有弹窗关闭时完整播放 130 ms 退场动画，无瞬间消失、无空壳淡出、无退场闪跳回正中，退场期间按钮不可二次触发；
  - 核对 `sm` / `md` / `lg` 宽度分级、静态居中与动态 `10vh`（窄屏 `4vh`）位置、滚动正文分割线贴合度及间接挂载盘绿色徽章。

## 实施与隔离验收记录

测试包为 `barenas_0.1.0~dev.32_amd64.deb`，程序版本为 `0.1.0-dev.32`。SHA256 为 `f814a1883c909b70266be0093192bf2a9d0b902b4a5cffa7faed63cd9a7a3814`。见[安装与升级说明](release.md)。

- [存储回归](../../tests/storage.cjs)在 Debian 13 一次性虚拟盘上重复格式化 XFS、ext4，核对分区和文件系统标识更新。带两个分区的 MBR 旧盘重建为单分区 GPT，未观察到撞锁失败。[故障注入](../../tests/storage_errors.py)先在无分区表磁盘的 1 MiB 偏移写入 ext4 并用 blkid 确认，再在实际 mkfs 入口暂停，核对新分区已无旧签名。断线后完成格式化，blkid 回读 UUID 与接口一致，保持未挂载。过期计划、并发、fstab 引用、分区和格式化失败路径通过。
- [共用弹窗](../../web/src/feedback.tsx)保存最后一次打开时的内容和布局，退出完成后释放。退场时内容设为 inert，外层继续拦截点击。Mantine 默认在退场开始时禁用遮罩的指针事件，单独禁用内容仍会点到底层页面，已加入落点断言。
- [浏览器回归](../../tests/smoke.cjs)覆盖中英文、375 / 1280 px、键鼠、减少动效、九页导航、草稿与焦点恢复。检查安装、账号、存储、Docker 和共享的弹窗宽度、居中或顶部定位、正文间距、进退场时长、退场文字和位置、点击拦截与最终卸载。核对间接挂载徽章为绿色。
- dev.31 与 dev.32 末轮常规动效帧间隔 P95 为 18.1 / 17.7 ms，减少动效为 17.3 / 17.4 ms。双客户端 CPU 时钟计数为 1 / 0，驻留页数 36408 / 36364，回环流量 2590 / 2644 字节。dev.32 并行负载较高时另一次为 21.7 / 22.7 ms。两次均无长任务或超过 25 ms 的帧，数据仅作回归参考。
- Debian 13 隔离验证通过安装、重装、存储重启与文件校验、Samba 和 wsdd2 启停及权限、UPS 模拟断电、Docker 服务与原生容器重新发现。虚拟机使用本轮不同构建，后端一致。最终包另验退场点击拦截、浏览器全流程、gofmt、Prettier、tsc、Vite、Go race、go vet、策略脚本、四个 Compose 模板、systemd 单元、兼容标记扫描和包内二进制比对。早期一次校验与打包同时读写同一路径，构建结束后复核通过。

### 未验证范围

未操作实体 NAS、真实磁盘或 UPS，未做 Windows 网络发现及四个预设的真实镜像部署。残留签名实测使用 ext4，未逐类注入 ZFS、LVM 或 RAID 签名。最终点击拦截调整后未重复所有虚拟机测试。实机与 Alpha 候选包另行验收。
