# BareNAS 0.1.0-alpha.4 开发与验证

2026-12-30 进入问题确认与计划阶段，基线与已发布版本为 `0.1.0-alpha.3`。见[开发计划](plan.md)、[任务台账](ledger.md)、[Alpha.3 记录](alpha.3.md)和[实机清单](hardware.md)。2026-12-31 进入 `0.1.0-alpha.4` 开发与验收。

---

## W39 qBittorrent 首次部署设置 WebUI 管理员账号与密码

**背景与实机确认**　qBittorrent 4.6+/5.x 已取消默认 `adminadmin` 且无 WebUI 首次建号引导，首次启动仅在容器日志打印一次性临时密码（容器重启后失效），导致用户在 BareNAS 部署完成后直接点「打开」无法登录。经实机核实，Dockge、PeerBanHelper 与新版 OpenList 均自带 WebUI 初始化建号引导，因此本项仅针对 qBittorrent，不介入其他内置应用的凭据。

**定稿方案**
1. **前端首次部署弹窗**（[web/src/Docker.tsx](../../web/src/Docker.tsx)）：
   - 仅在**首次部署** qBittorrent 时增加「WebUI 用户名（默认 `admin`，可修改）」与「WebUI 密码」输入框（沿用全站密码校验规则与显示/隐藏切换按钮，敏感字段不跨页保留草稿）；
   - **编辑 / 重新部署**已有 qBittorrent 项目时不显示账号密码字段，绝不覆盖用户已在应用内修改的凭据。
2. **后端原生哈希写入**（[internal/docker/files.go](../../internal/docker/files.go)、[internal/api/docker.go](../../internal/api/docker.go)）：
   - 仅在首次部署生成 `qBittorrent.conf`（`0600`）时，复用现有依赖 `golang.org/x/crypto/pbkdf2`（SHA-512、100,000 次迭代、16 字节随机盐、64 字节输出）按 qBittorrent 官方格式写入：
     - `WebUI\Username=<用户名>`
     - `WebUI\Password_PBKDF2="@ByteArray(<base64(salt)>:<base64(hash)>)"`
   - 用户名限 1–64 位英文字母、数字、点、短横线或下划线，密码沿用全站规则。已生成配置的原地重试沿用首次凭据，权限受阻且未创建项目时重新输入。
   - **零泄密**：禁止将明文密码写入 `compose.yml`、磁盘文件、系统日志、错误提示或 SSE 活跃任务事件；部署完成且重启容器后凭据持久有效，后续完全由用户在 qBittorrent / VueTorrent 内原生维护。

---

## W40 Alpha.3 审计视觉与对齐收口修复

1. **修复「关于」卡片发现新版本/报错时按钮被 `space-between` 拉散（F1 · Should fix）**
   - **位置**：[web/src/Update.tsx](../../web/src/Update.tsx#L131-L166)
   - **现状**：`.setting-line` 使用 `justify-content: space-between`，当存在可用更新或报错时，直接平铺了 3–4 个子元素，导致「检查更新」被挤到整行正中间而非与「更新」成组靠右。
   - **方案**：将「检查更新」与 `{available && <Button>更新</Button>}` 包在同一个 `<Group gap="xs">` 内靠右对齐，将报错 `<Text>` 置于 `.setting-line` 下方或独占一行。
2. **优化已挂载磁盘容量行与 `WWN` 窄屏换行（F2 · Nice to have）**
   - **位置**：[web/src/style.css](../../web/src/style.css#L855-L858) 与 [web/src/feedback.tsx](../../web/src/feedback.tsx)
   - **现状**：`.disk-capacity .disk-meta` 使用 `float: right`，在 375 px 窄屏遇到长 `WWN` 时与「已用 X / Y」同行浮动换行略显松散。
   - **方案**：改为 flex 容器（`display: flex; justify-content: space-between; flex-wrap: wrap; gap: 4px 12px`），替代 `float: right`，确保宽窄屏均齐整。
3. **升级顶栏右侧控件组与电源/账户下拉菜单质感（F3 · UI 优化）**
   - **位置**：[web/src/main.tsx](../../web/src/main.tsx#L789-L850)、[web/src/Task.tsx](../../web/src/Task.tsx#L172-L185)、[web/src/style.css](../../web/src/style.css)
   - **现状**：68 px 顶栏右侧仅有无边框裸 `⏻` 图标与裸账户文字，视觉单薄且点击热区偏小；电源下拉菜单未设宽度且缺少图标，缩成约 60 px 细条。
   - **方案**：
     - 顶栏右侧「电源」「账户」及运行中浮现的「活跃任务胶囊」统一为 **`36 px` 等高微底框按钮**（`9 px` 圆角、`var(--panel)` 底色、`var(--edge)` 细边框，悬停提亮边框）；宽屏下电源按钮显示「图标 + `电源` + `▾`」（窄屏收为 `36×36` 图标按钮）；
     - 电源下拉菜单设 `width={168}`（或 `miw={160}`）并补齐线性图标（`IconMoon` 睡眠、`IconRefresh` 重启、分隔线 + `IconPower` 红色关机）；账户菜单同步设 `width={180}` 并补齐线性图标（修改密码、退出所有设备、退出登录）。
4. **全局交互外壳禁选禁拖，保留业务数据可复制（F4 · UI 质感）**
   - **位置**：[web/src/style.css](../../web/src/style.css)
   - **方案**：在全局样式中用单条静态 CSS 对顶栏、侧栏导航、二级标签栏、按钮、开关、菜单项、应用外链卡与图标/图片统一设置 `user-select: none` 与 `-webkit-user-drag: none`（零 JS 逻辑、零页面级特例）；正文内的设备路径、`WWN`、挂载点、IP、端口、日志正文与错误提示默认保持可选可复制。

---

## W41 统一权限进度与结果反馈

**实机现象**　Alpha.2 已完成权限整理。升级 Alpha.3 后再次执行，三次日志中 `processed` 分别为 32,581、32,581 和 5,503，`changed` 和 `skipped` 均为 0，均无错误。顶栏「统一权限 4,280」显示遍历进度，完成后仅提示「已应用」，容易让人以为升级后又改了一批文件。Alpha.3 整卷模式确实放行了普通硬链接，本次记录没有显示因此发生改权。

**定稿方案**

1. **进度与结果**　沿用 [W36 顶栏任务胶囊](alpha.3.md#w36-顶栏活跃任务胶囊自更新弹窗收敛与统一权限简化)和完成通知，不恢复三联计数面板。顶栏紧凑胶囊在运行中使用精简文案（`已检查 4,280` / `Checked 4,280`），避免 375 px 窄屏下被 `maw="32vw"` 截断；展开浮层显示完整句（`已检查 4,280 项` / `4,280 items checked`）以及任务名和目标路径。完成时只发一条通知，失败或中断优先显示错误，不报告成功。

   | 状态 | 简体中文示例 | English |
   | --- | --- | --- |
   | 运行中 | 已检查 4,280 项 | 4,280 items checked |
   | 无修改、无跳过 | 权限已符合要求 | Permissions already meet the requirements |
   | 有修改、无跳过 | 已修改 36 项权限 | Updated permissions for 36 items |
   | 有修改、有跳过 | 已修改 36 项权限，跳过 3 项 | Updated permissions for 36 items, skipped 3 |
   | 无修改、有跳过 | 未修改权限，跳过 3 项 | No permissions changed, skipped 3 items |

   有跳过时使用现有黄色通知，避免对未检查到的内容作合规承诺。数字按界面语言格式化，英文处理单复数。状态由结构化字段判断。

2. **计数与事件**　复用 [Progress](../../internal/storage/permissions.go) 的 `Processed`、`Changed`、`Skipped`。已检查按遍历到的目录项计，含所选根目录和跳过项。硬链接的多个路径分别检查，同一文件已符合要求后不重复修改。核对当前 `Changed++` 先于 `Fchmod` 的情况，写入失败或部分成功须如实记录，不能把仅尝试写入算作成功。改组成功但写模式失败仅计一次跳过，日志分类为 `partial`，通知说明其中仅改组的数量。[任务接口](../../internal/api/permissions.go)沿用 `Index = Processed`，在完成事件中补齐最终修改数和跳过数。[Task.tsx](../../web/src/Task.tsx) 校验字段并显示结果，新任务清零，刷新或重连不重放旧通知。

3. **操作日志**　扩展现有 `storage permissions` 汇总行，记录经校验的卷挂载路径、范围（整卷或指定子目录）、耗时、检查数、修改数、跳过数和错误状态；仅在 `Skipped > 0` 时附加非零跳过原因分类计数（纯后端汇总日志，不透传至前端 UI）。原因按现有判断分组，如保留目录、链接或挂载边界、特殊文件或权限、ACL 或文件能力、访问或写入失败。每个跳过项只归入一类，无法细分时记录未知原因。不得记录用户子目录名、逐文件路径或原始错误内容。

4. **执行范围不变**　每次手动确认后只遍历一次，继续识别 SSH、Samba 和 Docker 的外部变更。仅当属组或权限不符合要求时写入。磁盘卡片处理整卷，Docker 只处理受阻目录。保留既有安全跳过规则，不增加预扫描、后台定时扫描、权限缓存、数据库或额外轮询。

---

## W42 物理磁盘状态化按钮、格式化入口收敛与全站空底栏清理

**背景与实机确认**　Alpha.3 物理磁盘页存在四类视觉与交互噪音：① 机械盘卡片同时展示 `空闲 N 分钟休眠` 徽章与底栏 `休眠设置` 按钮，信息重复且徽章行拥挤；② `格式化` 按钮在系统盘、内置 eMMC 及已挂载数据盘上全部显示 Mantine 默认灰底框禁用态，视觉抢眼且无前置操作提示；③ 后端未过滤 eMMC 4 MiB 硬件引导分区（`mmcblk0boot0`/`mmcblk0boot1`），且前端挂载列表未与后端 `sd*`/`nvme*` 白名单对齐，导致内置 eMMC 出现必失败的 `挂载` 按钮；④ 全站排查发现 Docker 内置应用（如未运行且无编辑项的 Dockge、PeerBanHelper）同样存在无按钮却仍渲染空 `.card-foot` 分隔线的情况。

**定稿方案**
1. **休眠策略合入底栏状态化按钮**（[web/src/Storage.tsx](../../web/src/Storage.tsx)、[web/src/en.ts](../../web/src/en.ts)）：
   - 删除徽章行的 `空闲 N 分钟休眠` 徽章，徽章行仅保留文件系统类型、挂载状态与路径、以及硬件实时运行态 `休眠中`。
   - 底栏休眠按钮直接承载配置状态：未开启（`Minutes === 0`）显示 `休眠设置` / `Standby`（普通 `subtle`）；已开启（`Minutes > 0`）显示 `休眠 N 分钟` / `Standby Nm`（`subtle` 配浅主色文字与图标、不加实心底色，兼顾一目了然与不抢 `挂载` 的 `light` 主引导层级）。
2. **格式化入口按永久受限与可解除阻断分流**（[web/src/Storage.tsx](../../web/src/Storage.tsx)、[web/src/style.css](../../web/src/style.css)）：
   - **永久不可格式化**（`system`、`unsupported`、`readonly`、`identity`、`size`）：直接隐藏 `格式化` 按钮，保留卡片内 `系统盘` / `不支持` 等简短状态说明。
   - **可解除阻断**（`mounted`、`busy`、`fstab`）：保留 `格式化` 入口（不因已有分区表或文件系统隐藏），统一全站禁用态 `subtle` 按钮样式为**透明无底框 + 低对比度文字图标**，并通过 `Tooltip` 提示前置操作（如「请先卸载后再格式化」「请先解除 fstab 中的挂载引用」「设备正在使用」；键盘聚焦可读）。
3. **eMMC 硬件分区过滤与挂载白名单对齐**（[internal/storage/inventory.go](../../internal/storage/inventory.go)、[web/src/Storage.tsx](../../web/src/Storage.tsx)）：
   - 后端 `parseDevices` 在过滤 `loop`/`rom` 之外，同步过滤 eMMC 硬件引导与 RPMB 块设备（`mmcblk[0-9]+boot[0-9]+`、`mmcblk[0-9]+rpmb`），避免无意义的 4 MiB 只读分区占卡。
   - 前端生成可挂载分区选项时与后端 `sd*`/`nvme*` 白名单对齐，不再向不支持的 `mmcblk*` 设备展示必失败的 `挂载` 按钮。
4. **全站资源卡片底栏统一「左破坏性、右常规高频」与空底栏清理**（[web/src/Storage.tsx](../../web/src/Storage.tsx)、[web/src/Shares.tsx](../../web/src/Shares.tsx)、[web/src/Docker.tsx](../../web/src/Docker.tsx)）：
   - **物理磁盘**：底栏改为左右分栏，左侧隔离 `[格式化]`，右侧按频率递增排列 `[统一权限]`、`[休眠]`、最右固定 `[挂载 / 卸载]`（切态原地不变位）；
   - **合并存储**：移除底栏冗余的 `N 成员` 文字（上方已逐行列出成员路径），底栏统一为左 `[解除合并]`、右 `[编辑]`；
   - **共享目录**：底栏统一为左 `[解除共享]`、右 `[编辑]`；
   - **共享用户**：单行列表卡无独立底栏，右侧按钮组调整为 `[移除]` `[修改密码]`，避免危险动作占最右角；
   - **省略空底栏**：物理磁盘卡片（如系统盘、内置 eMMC）及 Docker 内置应用卡片（如停用态 Dockge / PeerBanHelper）在底栏无任何按钮或提示时，不渲染 `.card-foot` 容器与顶部分隔线。其余页面（UPS、定时开关机、网络唤醒）已核对，无同类问题。

---

## W43 自动关机动作日志、Samba 死链回收与全站日志全面降噪整理

**背景与实机证据**　2026-12-31 实机（`0.1.0-alpha.3`）完整通过夜间自动关机与 RTC S5 准时开机，但实机核查全部日志来源后发现四处突出问题：① 客户端休眠断联后未发 TCP `FIN`，Samba 445 端口半开连接依赖 Linux 默认 TCP Keepalive（`7200s + 9×75s = 2 小时 11 分 15 秒`），等待超时才关闭会话，导致自动关机被 `SSH或共享连接` 拖延超过两小时；② [auto.sh](../../internal/power/auto.sh) 仅在 `block()` 打日志，切入连续空闲、写入 RTC 闹钟、触发 `systemctl poweroff` 与取消 RTC 失败均未留痕；③ Debian 13 的 `upsc` 默认启用 NSS SSL，每次调用向 stderr 输出 `Init SSL without certificate database`，且三个高频/按需自家 systemd 单元（每 16 秒触发的 `barenas-ups.service`、每 5 分钟触发的 `barenas-auto.service`、按需触发的 `barenas-helper@*.service`）每日产生数万行 `systemd[1]` 正常启停记录与 `sh[...]` 前缀日志，彻底淹没 `UPS`、`BareNAS` 与 `定时开关机` 里的有效事件；④ [logs.go](../../internal/maintenance/logs.go) 将低频的 `hd-idle` 与高频 `barenas-auto` 混在同一 `休眠与关机` 来源中，导致「物理磁盘 → 休眠日志」无法直接查看硬盘休眠记录。

**定稿方案**
1. **自动关机与 UPS 策略脚本补齐动作日志、可读标识并消噪**（[internal/power/auto.sh](../../internal/power/auto.sh)、[internal/power/auto.go](../../internal/power/auto.go)、[internal/ups/protect.sh](../../internal/ups/protect.sh)、[internal/ups/barenas-ups.service](../../internal/ups/barenas-ups.service)）：
   - `barenas-auto.service` 与 `barenas-ups.service` 的 `[Service]` 分别增加 `SyslogIdentifier=barenas-auto` / `barenas-ups`，消除无辨识度的 `sh[...]` 前缀；
   - `auto.sh` 与 `protect.sh` 调用 `upsc` 统一追加 `2>/dev/null`，消除 `Init SSL without certificate database` 噪音（仍按退出码捕获真实失败）。升级同步脚本，并为仍以唯一原生启动命令调用对应脚本、且未配置日志标识的普通服务文件补齐前缀。跳过软链接及替换的单元，沿用安装时的 daemon-reload，不重启策略或改动定时器。
   - `auto.sh` 仅在状态首次切入连续空闲时输出 `idle: waiting <IDLE>m`（等待期间不重复刷屏）；写入并校验 RTC 闹钟、即将执行 `systemctl poweroff` 前输出 `poweroff: wake <YYYY-MM-DD HH:MM>`；`cancel_alarm` 失败时同步输出日志留痕。不改动已验证通过的判断与保护逻辑。
2. **Samba 配置原生 TCP Keepalive 缩短死链回收**（[internal/samba/config.go](../../internal/samba/config.go)）：
   - 在 BareNAS 管理的 Samba `[global]` 配置中设置原生 `socket options = TCP_NODELAY SO_KEEPALIVE TCP_KEEPIDLE=300 TCP_KEEPINTVL=60 TCP_KEEPCNT=3`（将客户端异常断电/睡眠后半开死链回收时间缩短至约 8 分钟，不影响正常在线连接与传输，首次保存共享时生效，保留外部已有的 `socket options`，兼容退出见[台账](ledger.md#正式版前兼容清理清单)）。
3. **全站系统日志来源拆分与 `journalctl` 原生降噪**（[internal/maintenance/logs.go](../../internal/maintenance/logs.go)、[web/src/Logs.tsx](../../web/src/Logs.tsx)、[web/src/en.ts](../../web/src/en.ts)）：
   - 将原 `休眠与关机`（`idle`）拆分为 `硬盘休眠`（`idle`：仅 `hd-idle`）与 `定时开关机`（`auto`：仅 `barenas-auto`），「物理磁盘 → 休眠日志」继续直达 `idle`；
   - 下拉来源按侧栏业务顺序排齐为 8 项：`BareNAS`、`系统`、`硬盘休眠`、`磁盘维护`、`文件共享`、`Docker`、`UPS`、`定时开关机`；
   - 对常规常驻服务（`barenas`、`nut-monitor`、`smbd`、`docker`、`hd-idle` 等）继续使用 `-u` 保留完整启停记录；对高频/按需自家辅助单元（`barenas-ups.service`、`barenas-auto.service`、`barenas-helper@*.service`）仍由 `journalctl -u` 限定服务。实测 systemd 257 直接混合字段匹配会漏记录，因此后端按 `_PID`、`UNIT`、`PRIORITY` 过滤，仅去掉 PID 1 对这些单元的 5–7 级消息，保留进程输出和 0–4 级告警。分页和实时跟随共用规则，跳过常规 `Starting / Started / Deactivated / Finished` 刷屏，确保 100 行分页全部承载有效业务事件（同时不影响宿主机原生 journald 完整记录）。

---

## Alpha.3 发布版实机复验

2026-12-30，Codex，Debian 13 amd64，`ebb6db9`。发布包 SHA-256 为 `cd4dcd66eab876c70f16a3022c6029f850e2d7985aa4234ed7959a86eba588f0`，与 Release 清单一致。实机已安装程序、助手及两份电源策略脚本与包内文件一致，包完整性与依赖检查通过。以下是 Alpha.4 开发前的基线，未验收 W39–W43。

| 范围 | 结果与边界 |
| --- | --- |
| 访问与会话 | 首页 200，匿名事件、存储和 Docker 请求 401，未授权本机账号执行状态查询退出码 1。服务无 Docker socket 写权限。隔离运行发布程序，用临时管理员和两个会话验证单独退出后事件请求分别为 401、200，全部退出后均为 401。未重置在用账号。 |
| 休眠与维护 | 两块直连 SATA 盘待机时，隔离服务两轮读取总览、存储、健康和合并池，另查日志及维护，均保持待机，温度留空，内核读写计数不变。后续宿主原生排查期间两盘均唤醒，各增加 30 次读，触发源未定位。TRIM 和 XFS 定时器已启用，查看前后本次启动均未执行维护。 |
| SMART（W35） | 唤醒后 SATA 温度、通电时间、启停、加载、错误及自检记录与原生读数相符。NVMe 命名空间查询自检仍报 `0x4002`，控制器查询成功，健康接口与控制器的温度、寿命、媒体错误及自检记录一致。系统盘和在用盘均不可格式化。 |
| 存储与共享（W36） | 在两块 XFS 成员盘各建独立临时子目录，调用发布版助手。各检查 8 项，目录和文件分别改为 2770、0660，保留属主，属组为 users。跳过硬链接、符号链接、ACL、FIFO、lost+found 和嵌套挂载。重跑改动 0 项且 ctime 不变，收紧一个文件后仅修复 1 项。两份 64 KiB 数据经合并池读取摘要一致。`findmnt --verify` 无错误，3 条警告均属 mergerfs，实际挂载和读取正常。Samba 配置检查通过，现有非访客共享拒绝匿名连接。 |
| 容器（W33） | 四个 Compose 项目校验通过，均为 unless-stopped，入口 HTTP 200。qBittorrent、PeerBanHelper 使用 Host，BT 在同一端口监听 TCP 和 UDP。另两项为桥接，仅 Dockge 绑定 Docker socket。qBittorrent 和 OpenList 进程分别为 911:100、912:100，umask 均为 0002。下载器联动另验。 |
| 电源（W32、W35） | NUT 监控正常，USB 组权限可读写，市电、电量、续航、负载与接口一致。两个策略定时器已启用，最近执行成功。自动关机脚本无 SMART 轮询。实测 SMB 会话超时后进入空闲计时，按策略关机并由 RTC 从 S5 准时唤醒。 |

临时服务、账号状态、测试目录及嵌套挂载已清理，原服务、四个容器和卷挂载正常。另在 Debian WSL 通过 `go test -count=1 ./internal/...`、`tests/auto-policy.sh` 和 `tests/ups-policy.sh`，模拟结果不计作现场通过。

## 剩余人工验收

按[实机清单](hardware.md)执行，记录包摘要、环境、预期与实测结果。仅使用新建测试数据。涉及停服或电源的操作先安排维护窗口和本机控制台。

- [x] **优先核对网络边界**。分别核对 IPv4、IPv6 入站规则、可信网段和上游防火墙，再从隔离的非可信网段验证管理端、Host 和桥接发布端口不可访问。核对网口地址复制、断链、速率和流量去重。
- [ ] **登录和网页**。两台设备验证单独退出、全部退出、旧事件流断开和重启后会话。隔离机补测 CLI 重置、过期、并发保存、断线草稿、双语键鼠、窄屏和动效性能，核对日志脱敏及审计。
- [x] **下载与联动**。先确认 PeerBanHelper 初始化和 qBittorrent 认证，再用自制任务核对真实 Peer 地址、外部 TCP/UDP 入站、分类与缓存、跨盘移动、续传和做种，重启后联动和进度应保留。
- [ ] **休眠与维护**。对照空闲基线和实际网页浏览的功耗、启停计数及日志，单独排查宿主探测引起的唤醒。核对 SMART 弹窗与新自检记录、TRIM 和 XFS 实际运行结果。后台长测前开启「保持开机至重启」。
- [x] **电源与 UPS**。实机已通过：两轮夜间空闲自动关机与 RTC S5 准时唤醒、阻拦原因变化记日志、人工睡眠/重启/关机、WOL、断电拉闸安全关机与复电自启、UPS 电池短测（仅剩余独立 UPS 首次接管、多机拒绝与 RTC 占用/失败异常边界按需在隔离环境补测）。
- [ ] **仅限可丢弃测试卷**。验证整卷普通硬链接与 ACL、挂载边界，GPT 格式化、重挂、合池增删、缺盘和校验文件。用 Windows 复核发现、双用户协作、访客只读与私有文件拒绝。禁止对用户盘做整卷改权或格式化。
- [ ] **仅限隔离部署**。验证镜像拉取、端口冲突、缺盘和空间不足保护、首次失败原地重试、重部署失败内存回滚且不新增备份。复测干净安装与按需依赖、升级重连、SSH 变更发现、停服和卸载后独立运行及重装接管。

## 验收目标

- **构建与静态检查**：通过 `gofmt`、`go vet`、`go test -race ./...`、`Prettier`、`tsc --noEmit`、`vite build` 与 `.deb` 打包。
- **W39（A9、A11）**：
  - Go 单测核验 `WebUI\Username` 与 `WebUI\Password_PBKDF2` 格式、随机盐与 INI 注入拒绝；
  - 真实 qBittorrent 容器首次部署后，直接用设定账号密码通过 `/api/v2/auth/login` 与浏览器登录成功，容器重启后原凭据仍有效；
  - 重新部署（修改存储路径/缓存）时不显示凭据输入框且不覆盖现有 `qBittorrent.conf` 中的登录凭据；
  - 核对 `compose.yml`、审计日志、错误提示与 SSE 任务流均不携带明文密码；
  - 覆盖 375 / 1280 px 中英文界面与键盘操作。
- **W40（A7）**：375 / 1280 px 中英文验证「关于」卡片在发现新版本与检查报错时，「检查更新」与「更新」成组靠右不居中漂移、报错独占行不挤压按钮；物理磁盘容量说明与长 `WWN` 在 375 px 窄屏换行齐整；顶栏右侧电源按钮、账户按钮与运行中活跃任务胶囊严格 `36 px` 等高微底框对齐，宽屏电源按钮带文字、窄屏收为图标按钮，电源与账户下拉菜单均具备合理宽度与线性图标且不发生遮挡或溢出；导航、标签、按钮、开关、菜单项与图标在拖曳点击时不产生文字选区或拖影，同时磁盘型号、路径、`WWN`、IP、日志与报错保持正常划选复制。
- **W41（A6、A7、A8、A11）**
  - 扩展[权限测试](../../internal/storage/permissions_test.go)。在可丢弃样例上分别连续执行两次整卷和子目录整理，第二次 `Changed = 0`，已合规目录和文件的属主、属组、模式及 `ctime` 均不变。再从外部改动一项，下一次只修复该项。覆盖硬链接、ACL、符号链接、跨挂载点和写入失败。
  - 核对任务完成事件、通知与日志的最终计数一致，跳过分类之和等于跳过总数。验证两种范围可区分，日志不含测试子目录名或文件名。检查数增长但修改数为零时，不显示「已应用」。
  - 375 / 1280 px 中英文覆盖表中五种状态、失败和中断，核对键鼠展开与收起、刷新重连、重复执行和多标签页。确认不重复通知、不增加请求或遍历次数。实机仅使用空白测试卷或可丢弃副本。
- **W42（A7、A8）**：
  - Go 单测覆盖 `parseDevices` 过滤 `mmcblk0boot0`/`mmcblk0boot1`/`mmcblk0rpmb` 且保留主设备 `mmcblk0`；
  - 375 / 1280 px 中英文验证：机械盘卡片不显示 `空闲 N 分钟休眠` 徽章，休眠按钮在关闭/开启时正确切换 `休眠设置`（普通 `subtle`）与 `休眠 N 分钟`（浅主色 `subtle`）；系统盘与不支持的 eMMC 隐藏 `格式化` 且不显示假可用 `挂载` 与空底栏；已挂载/占用/fstab 受阻数据盘保留透明无底框禁用态 `格式化` 且悬停与键盘聚焦均显示前置操作提示；全站带底栏资源卡按「左破坏性、右常规高频」排列（物理磁盘左 `格式化` / 右 `统一权限` `休眠` `挂载或卸载`，合并存储左 `解除合并` / 右 `编辑` 且无冗余成员计数，共享目录左 `解除共享` / 右 `编辑`，共享用户右侧 `移除` 在左 `修改密码` 在右）；Docker 停用态无操作应用卡不渲染空底栏分隔线。
- **W43（A9、A10、A11）**：
  - 更新 `tests/auto-policy.sh` 与 `tests/ups-policy.sh` 验证：阻拦解除首次进入空闲记录 `idle: waiting`、触发关机前记录 `poweroff: wake`、`cancel_alarm` 失败留痕、重复等待不刷屏，且两份脚本均无 `upsc` SSL stderr 噪音；
  - Go 单测与 `testparm -s` 验证 Samba `[global]` 写入 `socket options` TCP Keepalive 参数合法且不破坏既有配置接管；
  - Go 单测与实机 `journalctl` 核验：系统日志 8 项来源按侧栏顺序排列（`硬盘休眠` 仅含 `hd-idle`、`定时开关机` 仅含 `barenas-auto`），「物理磁盘 → 休眠日志」直达 `硬盘休眠`；`BareNAS`、`UPS`、`定时开关机` 均不再被高频/按需辅助单元的正常 `Starting/Started/Deactivated/Finished` 刷屏，同时完整保留进程自身输出、审计日志与 systemd 失败告警。
- **实机验证衔接**　按[剩余人工验收](#剩余人工验收)分项回填，候选包变更后复验受影响项目。

## 候选包验收

以下记录对应审计前的候选包，整改后的包和复验结果见文末。

2026-12-31，Codex。Debian 13 amd64，基于 `ebb6db9` 的工作区，候选包 `barenas_0.1.0-alpha.4_amd64.deb`，SHA-256 为 `b49b292b500605df1e06d19fae4f6e49e5d25e401a1a25af10bbf2ef5b143d4b`。升级起点为上文的 Alpha.3 发布包。候选包未发布。

隔离虚拟机通过本地 HTTPS 发布源执行 Alpha.3 → Alpha.4 网页自更新，验证认证重载、预览通道持久化、同版拒绝重复安装、卸载重装及账号和更新配置摘要。

- **构建**　Go 1.27.5、Node.js 24.22.3。按仓库 LF 换行核对 gofmt、Prettier 3.10.3，通过 `go vet ./...`、`go test -race -count=1 ./...`、TypeScript、Vite、打包、包版本与二进制比对、安装摘要及兼容门禁测试。测试版提示 15 处标记，W43 新增两处，见[清理清单](ledger.md#正式版前兼容清理清单)。
- **W39**　[Docker 隔离测试](../../tests/debian.py)使用本地镜像和 VueTorrent 缓存。Alpha.3 升级后，以自定义账号首次部署，浏览器与 API 登录通过。重启容器、重新部署切换缓存后，登录会话均能读取版本，密码哈希未变。Compose、应用配置、Journal 未发现测试密码。Go 测试覆盖哈希、注入拒绝、部署错误及任务事件脱敏。编辑表单和重部署请求均无凭据字段。另在本轮较早构建中通过四预设联测、缺盘写保护、失败回滚、卸载控制器后重启及下载器联动，最终包复测 W39 使用专用模式 `VM_QBIT=1`。
- **W40、W42**　[Chromium 161 回归](../../tests/smoke.cjs)覆盖 375 / 1280 px 中英文、键鼠、更新按钮分组与错误换行、顶栏等高、菜单宽度和图标。磁盘覆盖休眠开关、系统盘、eMMC、挂载与占用、fstab、长标识换行和禁用提示，核对空底栏及共享、容器操作。Go 测试过滤 eMMC 硬件分区。正常与减少动效的帧间隔 P95 分别为 17.8 / 17.7 ms，均无长任务或超过 25 ms 的帧。双客户端采样窗口 CPU 增量 0 tick，回环流量 2,789 字节。
- **W41**　[权限回归](../../internal/storage/permissions_test.go)验证整卷和子目录第二次写入为零、ctime 等不变，外部修改后仅修复一项。覆盖硬链接、ACL、符号链接和写入失败。虚拟机子目录检查 4 项、修改 2 项、跳过链接及子挂载各 1 项，整卷检查超过 2 万项。核对结果通知、审计范围、跳过原因、无子目录名，以及双语单复数、部分写入、中断、重复事件与新任务清零。
- **W43**　自动关机和 UPS 模拟验证只记一次空闲、关机前唤醒时间、取消闹钟失败、读取失败保护、SSL 噪音过滤。隔离 Debian 通过 testparm、共享读写、卸载重装、跨启动日志与 160 条记录分页无重复。实机只读查询与临时 testparm 检查通过。按相同字段规则分别取 100 条 BareNAS、UPS、定时开关机和硬盘休眠记录，过滤常规消息 912、299、203、0 条。三类高频来源从最近游标启动跟随，无重复记录。告警保留另由构造样例验证。

本轮未在生产 NAS 安装候选包。约 8 分钟是 TCP 探测参数推算值，真实客户端异常断联回收、电源和独立 UPS 测试仍按[人工清单](#剩余人工验收)安排，历史勾选仅适用于对应版本。

---

## Alpha.4 代码审计复验

2026-12-31，Debian 13 amd64。重新构建 `barenas_0.1.0-alpha.4_amd64.deb`，SHA-256 为 `255ae63bbc871f6f5d4050caf1adcd8b953f12ed3ced7061fcef57331ed36c13`。未发布，未安装到生产 NAS。

- **W42**　[休眠按钮](../../web/src/Storage.tsx)保持透明，开启用 `rose`，关闭用 `gray`。[Chromium 暗色实测](../../tests/smoke.cjs)对卡片背景 `#252538` 的文字对比度分别为 13.72:1、14.23:1。两色均偏白，开关状态同时通过有无分钟数区分。
- **W43**　[升级脚本](../../packaging/debian/postinst)只补缺失的日志标识。[隔离虚拟机](../../tests/debian.py)从 Alpha.3 通过网页自升级后，systemd 读取到两个正确标识，各仅一行，其余内容逐字不变，策略保持未启动。用自定义标识和替换过的启动命令重装，文件摘要不变。临时目录另验首装、缺失文件、软链接、重复执行和多条启动命令。兼容门禁报告 18 处标记，新增 3 处登记在[清理清单](ledger.md#正式版前兼容清理清单)。
- **W39**　[首次部署](../../web/src/Docker.tsx)复用提交校验规则，非空错误输入显示单条行内提示。375 / 1280 px 中英文验证空密码、非法用户名、短密码、逐项改正、辅助技术关联和提交按钮状态。隔离虚拟机使用真实镜像通过 VueTorrent 首次登录、容器重启及缓存目录变更后的 API 登录，密码哈希不变，Compose、配置和 Journal 未发现测试密码。

通过 gofmt、Go vet、竞态测试、Prettier、TypeScript、Vite、Debian 打包、安装摘要、兼容门禁及自动关机与 UPS 模拟。与审计前包相比，正常 / 减少动效的帧间隔 P95 从 17.8 / 17.7 ms 变为 17.5 / 17.3 ms，仍无长任务。双客户端 CPU 增量仍为 0 tick，回环流量从 2,789 变为 2,783 字节。

---

## Alpha.4 发布版实机复验

2027-01-01，Debian 13 amd64，已装包 `barenas 0.1.0~alpha.4`（`barenas version` 输出 `0.1.0-alpha.4`）。以下均为非破坏性只读验收，未改动用户数据或触发人工断电。

| 范围 | 实测结果与证据 |
| --- | --- |
| 服务与访问边界 | 10 项核心单元（`barenas`、`barenas-helper.socket`、`barenas-auto.timer`、`barenas-ups.timer`、`hd-idle`、`smbd`、`wsdd2`、`docker`、`nut-monitor`、`nut-server`）全部 `active`。首页 HTTP `200`，匿名请求 `/api/v1/storage`、`/api/v1/docker`、`/api/v1/events` 均为 `401`，未授权本机普通账号执行 `barenas status` 退出码 `1`。上一运行周期（约 12 小时）`barenas.service` 内存峰值 `29M`，无报错。 |
| W43 夜间自动关机、Samba 死链回收与 RTC 唤醒 | 跨日实测中，Samba Keepalive 参数 300 / 60 / 3 生效，僵死会话约 8 分钟后释放。随后进入空闲计时，写入 RTC 闹钟后自动关机，并从 S5 按计划唤醒。 |
| W43 日志标识与消噪 | 覆盖升级后 `/etc/systemd/system/barenas-auto.service` 与 `barenas-ups.service` 均已补齐 `SyslogIdentifier=barenas-auto` / `barenas-ups`；上一启动周期 `barenas-auto` 进程输出精简为 5 行状态与动作记录，本次开机 `barenas-ups` 进程输出 0 行，完全消除 `upsc` 的 `Init SSL` 噪音。 |
| 存储、休眠、维护与共享 | 两块数据盘和合并池（mergerfs）重启后自动恢复挂载，`findmnt --verify` 为 `0 parse errors, 0 errors`；`hd-idle` 正常执行 `spindown`/`spinup`；`xfs_scrub_all.timer` 与 `fstrim.timer` 正常排期。 |
| 容器与 UPS | 四个内置应用开机自启且入口全部返回 HTTP `200`。UPS 在线，电量、续航与负载读数正常。 |

**受实机安全边界限制未在本轮只读验收中重复执行的项**：格式化/整卷改权等破坏性操作（须用可丢弃测试盘）、以及干净安装与卸载重装（须在隔离环境执行）。用户确认此前及本版本已人工实测通过睡眠、重启、关机、WOL、断电拉闸与 UPS 电池短测。
