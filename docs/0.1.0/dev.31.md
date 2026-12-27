# BareNAS 0.1.0-dev.31 试用反馈收口与质量复审修复

W16 · 已通过开发版隔离验收。基线为 [dev.30](dev.30.md)。本文档整合 dev.30 实测试用反馈与代码复审发现，下方源码行号对应复审时的基线。

---

## 第一批：dev.30 试用反馈落地（U1–U5）

### U1. 移除总览「上次检测休眠」信息及其跳转
- **范围**：[web/src/main.tsx](../../web/src/main.tsx#L346-L378)、[internal/monitor/services.go](../../internal/monitor/services.go)、[internal/api/server.go](../../internal/api/server.go)
- **要求**：
  - 删除总览存储列中的「上次检测休眠 N 块」条目及跳往 SMART 页的入口（同步消除 `volumes.length === 0 && services.Standby > 0` 时渲染空「挂载卷」卡片的缺陷）。
  - 核对并清理不再被总览或前端消费的 `Services.Standby` 聚合字段与对应双语词条（磁盘 SMART 页自身的休眠状态与上次采样缓存不受影响）。

### U2. 右下角轻提示改为左右滑动，取消上下浮动
- **范围**：[web/src/feedback.tsx](../../web/src/feedback.tsx#L66-L96)
- **要求**：
  - 将 `<Transition>` 的位移由 `translateY(16px)` → `translateY(0)` 改为 **`translateX(16px)` → `translateX(0)`**（从右侧滑入 16 px、退场向右滑出 16 px），保持在宽屏 `24 px` / 窄屏 `16 px` 右边距内，不触发横向滚动条且不裁切阴影；减少动效时仍即时切换。
  - 顺手修复 `useEffect(..., [])` 捕获初始 `msg` 闭包的问题（切换中英文后，3 秒 / 5 秒停留时长按当前语言译文长度计算）。

### U3. 文件共享按分类整体安装，Samba 单开关同步启停 Windows 网络发现
- **范围**：[internal/native/install.go](../../internal/native/install.go#L64-L65)、[internal/samba/service.go](../../internal/samba/service.go#L28-L54)（L119–130）、[web/src/Shares.tsx](../../web/src/Shares.tsx)
- **要求**：
  - 后端 `install.go` 移除独立的 `"samba"`、`"discovery"` 细分 feature，文件共享统一按 `"shares"` 分类整体安装 `samba` 与 `wsdd2`。
  - 后端 `samba/service.go` 删除 `case "discovery"` 及前端独立的「Windows 网络发现」开关；`case "service"` 启停 `smbd.service` 时，若 `/usr/sbin/wsdd2` 已安装则同步执行 `systemctl enable/disable --now` 控制 `wsdd2.service` 并校验状态（`Installed` 仍按 `/usr/sbin/smbd` 判定，确保原生仅装 Samba 的主机照常可管理）。
  - 同步清理 `samba/service.go:100` 过时注释及前后端不再使用的独立 discovery 状态与双语词条。

### U4. 页顶服务开关与子标签「新建」按钮按作用域统一布局
- **范围**：[web/src/Shares.tsx](../../web/src/Shares.tsx#L350-L435)、[web/src/main.tsx](../../web/src/main.tsx#L749-L760)、[docs/design.md](../design.md)
- **布局规则**：
  - **页顶标题行（模块级）**：`页面标题` + 至多 1 个模块级主控项（全局服务开关 **或** 单页唯一主操作）+ `刷新`。`#service-status` 与 `#page-actions` 永不在同一页同时出现，确保 375 px 窄屏不拥挤。
  - **文件共享页**：参考 Docker 页，使用 `ServiceHeader` 将合并后的 Samba 单开关放入页顶标题行，删除「共享目录」正文顶部的服务卡片；`＋ 新建共享`、`＋ 新建用户` 属于子标签级操作，移入各自 `<Tabs.Panel>` 内容区顶部右对齐展示。
  - **存储空间页**：无二级标签且无全局服务开关，继续保留页顶右侧的 `＋ 新建存储空间`。

### U5. 简化磁盘格式化逻辑：4 条硬安全底线 + 统一原生清盘建 GPT 单分区
- **范围**：[internal/storage/volume.go](../../internal/storage/volume.go)、[internal/api/volume.go](../../internal/api/volume.go)、[web/src/Storage.tsx](../../web/src/Storage.tsx)
- **改造要求**：
  - **移除旧盘形态白名单与双形态分支**：删除对旧分区表类型（GPT/MBR）、分区数量、Linux 数据分区 GUID、原文件系统类型（ext4/xfs/ntfs 等）及“原位保留布局 vs 空白新建分区”双路径的复杂限制，不再传 `previous` UUID 字段；闲置旧盘（含 NTFS、多分区等）均可直接通过 WebUI 初始化。
  - **严格保留 4 条硬安全底线**：
    1. **非系统盘、非只读、整盘及所有子分区均未挂载**（设备树不含 `/`、`/boot`、`/boot/efi`、`[SWAP]` 或任何挂载点）；
    2. **无内核占用**（整盘及所有子分区的 `/sys/class/block/<dev>/holders` 均为空，排除活跃的 RAID / LVM / dm-crypt）；
    3. **未被 `/etc/fstab` 引用**（同步修复原 `strings.Trim(f[0], "\"")` 漏检 `UUID="xxxx"` / `PARTUUID="xxxx"` / `LABEL="xxxx"` 的缺陷，按 `=` 拆分后再对值去引号，并检查整盘及所有子分区）；
    4. **设备身份防漂移与单次计划令牌**（继续绑定 `/dev/disk/by-diskseq/<seq>` + `WWN` + 容量 + 单次 5 分钟令牌，先核验 `by-diskseq` 再探针，禁止失败自动重试）。
  - **统一原生执行流程**：核验通过后，按「先清理子分区签名（若有）再 `wipefs --all <by-diskseq>` → `sfdisk` 建标准 GPT 单分区 → `udevadm settle` → `mkfs.xfs -f` / `mkfs.ext4 -F`」统一初始化，完成后保持未挂载。
  - **前端确认展示**：若目标盘存在现有分区或文件系统，在格式化确认弹窗中明示现有分区摘要及「格式化将清除盘上数据，无法撤销」，默认聚焦「返回」。

---

## 第二批：dev.30 复审缺陷修复与清理（F1–F5）

| 编号 | 级别 | 位置 | 现状问题 | 修复要求 |
| --- | --- | --- | --- | --- |
| F1 | 中·状态一致 | [internal/ups/ups.go](../../internal/ups/ups.go#L132-L136)（L205–240）、[internal/ups/protect.sh](../../internal/ups/protect.sh#L34-L38) | `status()` 调 `s.encode()` 容忍多阈值而 `protect.sh` 遇多阈值直接 `exit 1`，导致网页显示正常但后台定时器失败；`apply()` 未清残留 `/run/barenas-ups/onbattery`；空状态文件会让 `protect.sh` 的 `read` 在 `set -eu` 下崩溃 | `status()` 改调 `s.config()` 并合并删除 `encode()`；`apply()` 写入新策略前移除旧 `onbattery` 文件；`protect.sh` 对空/无效状态文件做兜底重写 |
| F2 | 中·前端 | [web/src/Storage.tsx](../../web/src/Storage.tsx#L249-L258) | 物理磁盘卡片对系统盘（`/`）和不支持挂载的文件系统（`ntfs`/`vfat`/`crypto_LUKS`）也显示「存储空间 →」，跳转后无对应项 | 仅在 `d.blocked !== "system"` 且存在可挂载的 `ext4`/`xfs` 分区或 `/srv/` 挂载时显示「存储空间 →」 |
| F3 | 低·前端 | [web/src/UPS.tsx](../../web/src/UPS.tsx#L271-L291) | 从「UPS 低电量告警」切到阈值模式且原值为 0 时立即设为 `NaN` 并闪红报「请输入数值」 | 切换模式初始未编辑前不立即亮红报错（仅在输入/失焦后提示，未填合法值时保持禁用应用） |
| F4 | 低·打包 | [packaging/debian/postinst](../../packaging/debian/postinst#L4) | `mkdir -p /opt/docker` 受 `umask` 影响（`umask 0002` 会建出 `0775` 被 Docker 权限校验判为冲突） | 仅新建时执行 `install -d -m755 /opt/docker`，已有目录保留原权限 |
| F5 | 清理 | [web/src/style.css](../../web/src/style.css#L269-L272)、[web/src/en.ts](../../web/src/en.ts)、[web/src/main.tsx](../../web/src/main.tsx#L249) | `style.css` 存在被后续 `max-width: 600px` 覆盖的 `.metrics` 死规则及重复 `.notice`/`.meta`；`en.ts` 残留 16 个废弃未引用键；`main.tsx:249` `msg` 未使用 | 清理死 CSS 与重复选择器；删除全部未引用双语键并同步校验无缺漏；移除未使用变量 |

---

## 验收清单

- **单测与回归覆盖**：
  - `internal/storage/volume_test.go`：覆盖 4 条安全底线（系统盘、已挂载、内核 `holders` 占用、带引号 `UUID="..."` / `PARTUUID="..."` 的 `fstab` 引用、身份缺失），以及多分区/NTFS/ext4 闲置旧盘均允许格式化；
  - `internal/ups/ups_test.go` 覆盖多阈值组合，`tests/debian.py` 通过真实状态接口验证拒绝多阈值 `barenas-limits`，`tests/ups-policy.sh` 验证 `protect.sh` 空状态文件兜底；
  - `internal/native/install_test.go`：验证移除独立 `"samba"`/`"discovery"` 后按 `"shares"` 整体安装。
- **构建与隔离回归**：
  - 通过 `gofmt`、`go vet`、`go test -race ./...`、`Prettier`、`tsc --noEmit`、`vite build` 与 `.deb` 构建（含 `PRE_RELEASE_COMPAT` 零残留检查）。
  - Debian 13 虚拟机与浏览器回归（375 / 1280 px、中英文、键鼠与减少动效）：
    - 空白盘、多分区旧盘与未挂载 ext4/xfs 盘均可通过统一原生流程格式化为 GPT 单分区 XFS/ext4 且保持未挂载，受保护盘与 `fstab` 引用盘均被拒绝；
    - 总览不再出现休眠块数与空挂载卷卡；
    - 轻提示水平左右滑入滑出，无横向滚动条，切语言后停留时长准确；
    - 文件共享页顶单开关同步启停 `smbd` + `wsdd2`，新建共享/用户按钮位于各自子标签内容区右上角，窄屏不换行；
    - 物理磁盘系统盘不显示「存储空间 →」；UPS 切换条件不预先闪红。

## 实施与隔离验收记录

测试包为 `barenas_0.1.0~dev.31_amd64.deb`，程序版本为 `0.1.0-dev.31`。SHA256 为 `1e461ffb79088c93143188baa2061a7d5813bec9213082df14870c1339825f5b`。安装前请阅读[数据风险与升级说明](release.md)。

- [浏览器回归](../../tests/smoke.cjs)通过九页导航、中英文、375 / 1280 px、键鼠和减少动效检查。无挂载卷时不显示空卡片与休眠入口，SMART 保留上次采样。系统盘无「存储空间」跳转。验证轻提示水平位移、无横向滚动、切换语言后按译文停留 3 或 5 秒，服务开关与各标签新建按钮分区显示。
- dev.30 与 dev.31 常规动效帧间隔 P95 为 18.2 / 18.1 ms，减少动效为 19.0 / 17.3 ms。两次均无长任务及超过 25 ms 的帧。双客户端后端 CPU 时钟计数为 1 / 1，驻留页数 36353 / 36408，回环流量 2644 / 2590 字节。单次并行测试数据仅作回归参考。
- [安装回归](../../tests/debian.py)在 Debian 13 以 umask 0002 全新安装，确认新目录为 0755。同包重装保留已改为 0700 的目录。端口占用恢复、CLI 授权、状态保留和卸载重装通过。
- [格式化交互](../../tests/storage.cjs)和[故障注入](../../tests/storage_errors.py)只操作一次性虚拟盘。首轮重建旧盘时清除签名后建分区失败。增加 udev 等待和独占复核后，空白盘、已有 XFS 和 ext4、双分区 MBR 旧盘均成功重建 GPT 单分区。核对新 PARTUUID、文件系统 UUID、未挂载状态、默认焦点和分区提示。修改布局、挂载中、带引号 PARTUUID 引用、令牌重放和跨会话均被拒绝。并发仅成功一次，分区或格式化失败及断线均无自动重试。NTFS 识别与带引号 UUID、LABEL 见[单元测试](../../internal/storage/volume_test.go)。
- [共享验收](../../tests/samba.cjs)用键盘打开分类安装确认，核对 wsdd2 随 Samba 安装。虚拟机核对两个服务启停和开机状态，验证用户权限、只读、拒绝未授权访问及子标签切换不重复请求。
- [UPS 回归](../../tests/ups.cjs)确认切换条件时空值不立即报错，未填写时禁用应用，失焦后提示。虚拟机写入多阈值配置，实际状态接口拒绝读取。恢复单条件并应用新策略后旧计时文件已清除。[保护脚本测试](../../tests/ups-policy.sh)覆盖空文件和异常时间戳。
- 同包通过 gofmt、Prettier、tsc、Vite、go vet、Go race、systemd 单元检查、四个 Compose 模板及策略脚本测试。构建检查未发现兼容标记。虚拟机从 dev.30 升级后验证重启、合并成员缺盘恢复及文件校验。卸载后 Samba 仍可访问，重新安装再解除共享保留文件。卸载后 NUT 模拟断电进入 FSD，客机关机命令已替换为无操作程序。

### 未验证范围

未操作实体 NAS 或真实 UPS，未通过 Windows 客户端验证网络发现。本轮运行 Docker 目录权限、模板及浏览器回归，未重复部署四个真实容器。实机与 Alpha 候选包验收另计。
