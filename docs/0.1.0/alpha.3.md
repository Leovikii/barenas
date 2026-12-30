# BareNAS 0.1.0-alpha.3 开发与验证

2026-12-30 进入开发与验收，基线为 `0.1.0-alpha.2`，本轮覆盖 W32–W38。见[开发计划](plan.md)、[任务台账](ledger.md)和[实机清单](hardware.md)。

---

## W32 Alpha.2 审计收口修复

### 1. 重开「统一权限」弹窗误显上次已完成/失败任务结果（F1 · Should fix）
- **位置**：[web/src/Permissions.tsx](../../web/src/Permissions.tsx#L109)
- **现状**：`const result = same && (active || job.Subpath === folder) && job;` 未判断当前弹窗是否已发起本次任务。同一挂载卷此前运行过「统一权限」（完成或报错）后，再次打开弹窗尚未点击执行时，会直接露出陈旧的 `已处理 / 已修改 / 已跳过` 统计与旧红框报错。
- **实现**　与 W36 合并。提交后关窗，进度和错误由顶栏展示。每次打开确认窗只核对本次授权范围。

### 2. Docker 受阻告警内的「统一权限」按钮使用无边框 `subtle`（F2 · Should fix）
- **位置**：[web/src/Docker.tsx](../../web/src/Docker.tsx#L656-L667)
- **现状**：红色 `<Alert>` 内的受阻恢复按钮使用了 `variant="subtle"`，违反 [design.md](../design.md#共用页面与控件)「受阻操作能在 WebUI 解除时禁止使用无边框 `variant="subtle"` 文本样式」规范，在红底告警内辨识度偏低。
- **方案**：在[顶栏任务浮层](../../web/src/Task.tsx)使用 `variant="default"`，保留受阻路径、返回表单和日志入口。

### 3. 顶栏「关机」最终确认按钮未标红（F3 · Should fix）
- **位置**：[web/src/main.tsx](../../web/src/main.tsx#L1129-L1145)
- **现状**：顶栏菜单中「关机」已标红，但最终确认弹窗的确认按钮仍为默认粉色实底配泛词「确认」，未按 [design.md](../design.md#文案与层级) 对破坏性最终确认使用 `color="red"`。
- **方案**：为 `poweroff` 最终确认按钮设置 `color={dialog === "poweroff" ? "red" : undefined}`（按钮文案同步明确动词，如 `system ? t(system[0]) : t("确认")`），保留默认聚焦「取消」。

### 4. qBittorrent 仅修改「子目录」重新部署时黄色差异提示漏显路径变化（F4 · Nice to have）
- **位置**：[web/src/Docker.tsx](../../web/src/Docker.tsx#L631-L635)
- **现状**：黄色重新部署提示仅比较 `(q ? disk : local) !== initial.Disk`。当所选存储空间不变、仅修改 `子目录`（如从 `Downloads` 改为留空盘根）时，提示框不展示旧路径 → 新路径的变化。
- **方案**：qBittorrent 差异行改为比较完整下载路径（`disk + (subpath ? "/" + subpath : "")` 与 `initial.Disk + (initial.Subpath ? "/" + initial.Subpath : "")`），变化时清晰展示完整新旧路径。

### 5. UPS 首次连接 `udevadm` 触发期间遭遇 USB 瞬时重连误报缺失（F5 · Nice to have）
- **位置**：[internal/ups/usb.go](../../internal/ups/usb.go#L90-L94)
- **现状**：`after != d` 强制要求 `udevadm settle` 后的设备节点路径（含 `devnum`）与触发前完全一致。若 CyberPower UT650EGC 在无驱动接管阶段恰巧于 `trigger` + `settle` 窗口内触发 11 秒周期性重连，`devnum` 自增会导致即使新节点已具备 `nut` 组读写权限仍被判定为 `missingUSB`。
- **方案**：`settle` 后复查 `findUSB(root, vendor, product)` 仅要求设备仍唯一存在且 `after.ready(uint32(gid))` 为真即可通过（允许 `devnum` 在重连后变化，仍拒绝多台同型号冲突或权限不足）。

---

## W33 qBittorrent 和 PeerBanHelper 必须使用 Host 网络

**实机问题**　Alpha.2 预设将宿主的 6881 TCP 和 UDP 转发到容器的同一端口，但 VueTorrent「连接」显示的 BT 入站监听端口与映射不一致。访问 8080 管理页面正常，无法据此证明 BT 入站可达。宿主 6881 上的 Docker 转发也不能证明应用在该端口监听。

**官方依据**　[PeerBanHelper 的 Docker 部署示例](https://docs.pbh-btn.com/docs/setup/Docker)采用 Host。[下载器配置文档](https://docs.pbh-btn.com/docs/downloader/qBittorrent)明确要求 Docker 中的 qBittorrent 使用 Host，以便识别真实入站 Peer 地址。[Dockge](https://github.com/louislam/dockge/blob/master/compose.yaml) 和 [OpenList](https://doc.oplist.org/guide/installation/docker) 的官方示例均采用端口映射。

**已确定的方案**

- [qBittorrent](../../templates/docker/qbittorrent/compose.yml) 和 [PeerBanHelper](../../templates/docker/peerbanhelper/compose.yml) 预设均强制使用 `network_mode: host`，删除整个 `ports` 段，不添加 `networks`，不提供桥接选项。两者保留 `restart: unless-stopped`。qBittorrent 保留独立身份、缓存、存储绑定和 VueTorrent。PeerBanHelper 保留 `./data:/app/data` 绑定和 `stop_grace_period: 30s`。Dockge 和 OpenList 继续使用 Compose 默认桥接网络，分别映射 `5001:5001`、`5244:5244`。
- PeerBanHelper WebUI 默认使用宿主 TCP 9898。两个应用在同一宿主机运行且均使用 Host 时，若 qBittorrent WebUI 在回环地址或所有 IPv4 地址上监听默认端口，可在 PeerBanHelper 中将下载器地址填为 `http://127.0.0.1:8080`。自定义监听时按实际可达地址和端口填写。用户在 PeerBanHelper 内配置认证，BareNAS 不代填或保存凭据。
- qBittorrent WebUI 默认使用宿主 TCP 8080。BT 端口由 qBittorrent 管理，允许在 VueTorrent 中修改，不强制设置 `TORRENTING_PORT=6881`，不覆盖已有监听、UPnP、限速、连接数或做种设置。Host 共享宿主网络命名空间，进程直接监听宿主端口，不会自动放行防火墙或完成路由器转发。
- [部署校验与识别](../../internal/docker/compose.go)共用 Host 模式校验与端口冲突检查，分别核对两个应用的 WebUI 监听端口，重新部署时区分自身占用和其他服务占用。BT 端口不能确定时不猜测，也不因 6881 被占用直接拒绝部署。确认弹窗说明网络隔离变化、WebUI 访问范围及 BT 入站端口由应用管理。提醒仅向可信网络开放管理端口。
- [Docker 页](../../web/src/Docker.tsx)和总览共用入口逻辑。结合受信任的 Compose 项目、运行容器的网络模式及实际 WebUI 配置识别入口。Host 模式下 Docker 发布端口列表可为空，不得因此丢失入口，也不得把其他进程占用的 8080 或 9898 当作内置应用。无法确认时不生成链接，不扫描端口。
- [重新部署](../../internal/docker/redeploy.go)保留旧项目。升级、刷新及发现时不自动改写桥接项目。对已核实的旧 qBittorrent 预设，在原弹窗明确提示切换到 Host、移除映射和服务短暂中断，用户确认后才重建。保留配置、任务、缓存和数据，失败回滚原 Compose。旧 PeerBanHelper 沿用只读管理，不新增编辑入口。如需切换，管理员通过 SSH 或 Dockge 备份 Compose，移除端口映射、设置 Host 并重建，保留原数据目录，刷新后按实际网络模式识别。外部定制或无法核实的项目保留现场，提示用原生 Compose 维护。

## W34 Docker 部署失败诊断与手动重试

**实机问题**　首次部署已通过目录权限检查，随后约 8 秒失败。页面仅显示「部署失败，可重试」和隐藏备份路径。containerd 记录了镜像清单写入取消，手动重试成功。现有证据无法确定最初的失败原因，不应直接归因于网络、权限或端口错配。

**方案**　[Compose 调用](../../internal/docker/compose.go)在失败时保留有长度限制的脱敏错误摘要。[首次部署](../../internal/docker/files.go)和[重新部署](../../internal/docker/redeploy.go)分别报告执行阶段、可确认的原因、项目实际状态与下一步。区分镜像拉取、容器创建或启动、WebUI 就绪检查和回滚失败。证据不足时标明原因未确认，提供日志排查入口，不靠译文匹配业务状态。沿用 Compose 原生拉取行为，不新增自动重试。

提交后关闭弹窗。失败时顶栏浮层展示原因、查看日志和返回部署表单的入口。当前页面保留本次选择，权限受阻时可进入对应目录的「统一权限」。中英文同步，审计和页面仅使用固定摘要，不输出原始 stderr、凭据或签名链接。

首次失败保留原项目目录，无容器且配置和挂载核验通过时可手动重试。不再移至隐藏备份。容器已创建或状态不明时保留现场供 SSH 排查。重部署不写 `compose.yml.bak`，仅在内存保留原 Compose，失败时检查外部修改并回滚。进程中断时不保证回滚。已有备份不动。

## W35 简化自动关机磁盘轮询、补齐阻拦日志并修复 NVMe SMART 查询节点

**Alpha.2 实机复现**　在 Debian 13 上，使用 smartmontools 7.4 查询 NVMe 自检状态时，命名空间与控制器节点返回不同结果。关机条件满足后，旧策略仍反复阻止关机，未写入 RTC 闹钟。
- `smartctl -d nvme -l selftest /dev/nvme0n1` → `Read Self-test Log failed: Invalid Field in Command (0x4002)`（退出码 `4`），导致 [internal/power/auto.sh](../../internal/power/auto.sh#L54-L56) 每次均命中 `block NVMe自检状态未知`；
- `smartctl -d nvme -l selftest /dev/nvme0` → `Self-test status: No self-test in progress`（退出码 `0`）。

同源问题：① 对照成熟项目 OMV `autoshutdown`，定时关机脚本每 5 分钟遍历全机磁盘轮询 `smartctl` 自检状态且“未知即永久拦截”的策略过于脆弱，极易受各类 NVMe/SATA 固件与控制卡差异影响导致自动关机永久失效；② [internal/storage/health.go](../../internal/storage/health.go#L46-L51) 同样对 `/dev/nvme<N>n<M>` 执行 `-a -l selftest`，在 `smartmontools 7.4` 下命中同一缺陷；③ [internal/power/auto.sh](../../internal/power/auto.sh#L5-L9) 的 `block()` 仅覆盖 `/run/barenas-auto/reason` 而不写入 journald，过关机时段后被 `非关机时段` 抹掉，事后无法从系统日志追溯昨晚阻拦原因。

**定稿方案**
- **简化自动关机脚本（看齐 OMV `autoshutdown`）**：删除 [internal/power/auto.sh](../../internal/power/auto.sh#L49-L67) 中每 5 分钟遍历所有 SATA/NVMe 磁盘调用 `smartctl` 轮询自检状态的整段循环，保留稳定可靠的时段、临时保持开机、UPS 市电、SSH/SMB 连接、活跃维护进程（含前台 `smartctl`、`xfs_scrub`、`fstrim`、`apt`、`mkfs`、`rsync`、`mv`）、指定局域网 IP 探测与存储互斥锁检查；管理员如通过 SSH 手动发起后台长测，按需开启「保持开机至重启」即可。
- **自动关机阻拦原因变化留痕**：[internal/power/auto.sh](../../internal/power/auto.sh#L5-L9) 的 `block()` 仅在阻拦原因发生变化时向 stdout/journald 输出一行记录（如 `blocked: 指定设备在线`），不刷屏且可在「系统日志 → 休眠与关机」追溯夜间状态流转。
- **修复 SMART 健康查询的 NVMe 控制器节点**：[internal/storage/health.go](../../internal/storage/health.go#L46-L51) 的 `smartArgs` 对 `nvme<N>n<M>` 统一去掉 `n<M>` 后缀，改为查询控制器节点 `/dev/nvme<N>`，修复 `smartmontools 7.4` 读取 NVMe 自检日志失败并避免污染 SSD 内部错误日志。

## W36 顶栏活跃任务胶囊、自更新弹窗收敛与「统一权限」简化

**背景与目标**　组件安装、Docker 部署、自更新与「统一权限」目前各自维护独立的进度事件、面板内文字或卡片徽章，前端状态分散；「关于」卡片直接内嵌更新日志撑乱左列布局；「统一权限」弹窗偏运维术语且整卷处理会跳过 PT/影音常见硬链接。本项在不引入重型任务队列与 POSIX ACL 的前提下，将全站后台长任务统一收敛至顶栏「活跃任务胶囊」，并精简自更新与「统一权限」交互。

**定稿方案**
1. **顶栏活跃任务胶囊（无队列、平时隐身）**：
   - **单活跃任务收敛**：后端将组件安装、Docker 部署/重新部署、自更新与统一权限的后台进度统一收敛为单活跃任务状态与 SSE 事件（契合共享存储/APT 互斥锁，同一时刻最多 1 个活跃任务，不引入队列或持久化数据库）。
   - **弹窗与顶栏分工**：组件安装、Docker 部署/重新部署、自更新、统一权限在单层确认弹窗点击确认后立即关窗（仅 1–3 秒的磁盘格式化仍留在原窗内等待结果）；移除散落在 [Components.tsx](../../web/src/Components.tsx)、[Permissions.tsx](../../web/src/Permissions.tsx)、[Storage.tsx](../../web/src/Storage.tsx)、[Docker.tsx](../../web/src/Docker.tsx) 与 [Update.tsx](../../web/src/Update.tsx) 中的各自进度条、弹窗内进度页与卡片临时徽章。
   - **胶囊显隐与自动展开浮层**：无长任务时顶栏完全隐身（保持 `[⏻] [👤]` 极简布局）；任务运行中在顶栏电源菜单左侧浮现紧凑胶囊（如 `⟳ 正在安装 Docker (2/4)`、`⟳ 正在部署 qBittorrent`、`⟳ 正在更新 0.1.0-alpha.3`、`⟳ 正在统一权限 4,280`；不使用中点连接）。**当前页面新发起任务时自动展开无遮罩极简浮层**（显示任务名、当前阶段/计数、目标路径，不阻塞操作；点击空白处或切页自动收起为顶栏胶囊；刷新或新开标签页仅显示胶囊，不反复自动展开）。
   - **完成、失败与互斥**：任务成功时自动收起胶囊与浮层，复用右下角绿色轻提示并刷新页面数据；失败时胶囊转红并自动展开一次浮层，展示脱敏失败原因与「查看日志」快捷入口（用户点关闭或发起新任务后清除）；有活跃任务时统一禁用冲突的写操作与系统电源按钮。
2. **自更新 UI 弹窗化、接入任务胶囊与自动刷新**（[Update.tsx](../../web/src/Update.tsx)）：
   - **「关于」卡片精简**：移除卡片内嵌的更新日志块，发现新版本时仅在「软件更新」同行展示 `发现新版本 <版本号>`、`检查更新` 与柔和粉底 `更新` 按钮；
   - **单层弹窗展示更新日志与确认**：点击「更新」打开单层弹窗（长日志正文区可滚动），依次展示 `当前版本 → 目标版本`、`正式版 / 预览版` 徽章、Release 更新日志正文、简要影响提示与 `取消 / 确认更新`；
   - **阶段进度与自动重载**：点击「确认更新」后立即关窗并由顶栏活跃任务胶囊接管阶段进度（`下载安装包` → `校验 SHA-256` → `安装并重启服务…`）；服务重启后经现有 SSE 自动重连，检测到新 `version === target` 时自动执行 `location.reload()` 加载新版内嵌 WebUI；若重连后版本未变且助手记录了错误，顶栏胶囊转红并自动展开浮层展示脱敏原因与「查看日志」入口。
3. **简化「统一权限」（看齐 OMV，坚持无 ACL）**：
   - 明确不引入 POSIX ACL 管理，继续坚持 Debian 原生 `users (100)` 组 + Samba 共享层两层模型；
   - 去掉 [Permissions.tsx](../../web/src/Permissions.tsx) 弹窗中的「子目录（选填）」手输框（物理磁盘卡片直接作用于整卷，Docker 受阻提示自动带入受阻目录）；
   - 整卷统一权限（`Subpath == ""`）时放行同文件系统普通硬链接（照顾 PT/影音做种场景，仍严格保持 `NO_SYMLINKS`、`NO_XDEV`、`RESOLVE_BENEATH`、跳过 `lost+found` 与设备/FIFO 特殊文件、保留原属主）；
   - 弹窗仅保留一句大白话确认文案（`将 <路径> 下目录和文件的属组统一为 users 并设为组可读写。`），移除「已处理 / 已修改 / 已跳过」三联计数，实时进度统一由顶栏胶囊展示。

## W37 `PresetNumber` 改为原地单控件切换

**问题**　[web/src/PresetNumber.tsx](../../web/src/PresetNumber.tsx) 选中「自定义」时在 `<Select>` 下方额外渲染第二个 `<NumberInput>`，在「定时开关机 → 自动关机」等双列网格中会把单列撑高一倍，破坏同行对齐。

**定稿方案**
- **始终只占 1 行高度**：将 `PresetNumber` 改为原地互斥渲染单个控件（`Select` ↔ `<NumberInput hideControls />`），不再叠放双框：
  - **预设态（默认）**：渲染原生 Mantine `<Select>`（常用档位 + `自定义`）；
  - **自定义态**（选中「自定义」或回读非预设原生整数）：原地切换为单个 `<NumberInput hideControls />`（自动聚焦便于直接输入，右侧显示单位文字与紧凑的 `▾` 按钮 `aria-label="选择预设"`）；
- **一键展开预设选单**：点击 `<NumberInput>` 右侧 `▾` 时原地切回 `<Select defaultDropdownOpened />`（纯 Mantine 原生属性，不魔改组件）并**直接自动展开预设下拉选单**；若用户未选预设直接点空白收起，保留原自定义数值不变，不误清空；禁用态仍不显示校验红字。

## W38 全站双列卡片自然高度、物理磁盘卡片舒展排版与「统一权限」图标补齐

**核实问题**
1. **等高特例补丁过重**：[style.css](../../web/src/style.css#L180-L195) 为强凑双列等高引入了 `.ups-policy { margin-top: auto }`、`.setting-line.hold/.next-run { min-height: 45px }`、`.user-row` 与 `.card-foot` 吸底推力，不仅在高度悬殊卡片（系统盘 vs 双分区盘、UPS、定时开关机）中拉出不自然空白，也导致单双列内部结构不一致、维护负担高；
2. **物理磁盘底栏拥挤**：[Storage.tsx](../../web/src/Storage.tsx#L407-L460) 将长 `WWN` 与 4 个操作按钮挤在同一底栏行，宽屏双列或英文界面下易折行打架；
3. **「统一权限」缺少线性图标**：核实 [Storage.tsx](../../web/src/Storage.tsx#L413-L431)，相邻的「挂载/卸载」「休眠设置」「格式化」「SMART」均配有 15 px Tabler 线性图标，唯独「统一权限」未设置 `leftSection`，不符合 [design.md](../design.md#文案与层级) 卡片辅助按钮规范。

**定稿方案**
1. **全站双列 `CardGrid` 统一自然高度**：`CardGrid` 统一采用 `align-items: start`，保持单列与双列卡片内部留白、行距与结构 100% 一致；清理 [style.css](../../web/src/style.css) 中为强凑等高而写的 `.ups-policy`、`.user-row`、`.setting-line.hold/.next-run` 固定高度及强推吸底补丁。
2. **物理磁盘卡片舒展排版与图标补齐**：
   - 物理磁盘卡片适当增加内边距与区段呼吸感；`WWN` 与受限说明不再与操作按钮同排争抢宽度（已挂载盘放在容量说明行右侧，未挂载/系统盘独立占一行暗色元信息，按空格分隔、不使用中点）；
   - 底栏上方加细分隔线，独占一行右对齐放置操作按钮；
   - 为「统一权限」按钮补齐 15 px Tabler 线性图标（如 `IconShieldCheck` / `IconUsers`，与同行 `IconPlug`、`IconMoon`、`IconEraser` 视觉一致）。

## 候选包验收

2026-12-30 在 Debian 13 amd64 构建 `barenas_0.1.0-alpha.3_amd64.deb`，SHA-256 为 `a5515f226bcfef19ed0b46d0f4653c350ccef4d05ddd9b047df868f761a61fde`。以下检查使用临时目录、独立网络命名空间和 QEMU 快照。另在实机隔离运行同一候选包，详见[实机复验](hardware.md#alpha3-实机复验)。

- **工程检查**　格式、类型、构建、Go 竞态测试、vet、Debian 包版本与 systemd 单元校验通过。四个 Compose 模板和两组电源策略脚本通过。
- **W32、W36–W38**　浏览器回归通过。覆盖 375 和 1280 px、中文与英文、键盘与鼠标、关机确认、完整挂载路径、失败后返回部署表单、用键盘直接进入受阻目录权限确认并取消返回、预设值与自定义值切换、卡片和弹窗布局。五盘混合样例覆盖系统盘、已挂载盘、未挂载盘和双分区盘，检查卡片自然高度、WWN 与底栏分行和横向溢出。修复首次安装休眠组件后草稿丢失，存储套件复验通过。默认动效和减少动效下均无长任务，帧间隔 P95 分别为 17.5 和 17.4 ms，无超过 25 ms 的帧。两个客户端共享采样。
- **W32、W35**　虚拟 USB 拒绝访问、定向修复与 NUT 回滚通过。模拟 NVMe 正常和告警、SATA 待机与恢复通过。关机策略覆盖维护进程、保持开机、RTC 冲突、UPS 断电与阻拦日志，另在隔离虚拟机验证睡眠、RTC 唤醒、会话恢复、重启及关机，电源请求均返回 HTTP 204。未触发实机关机。
- **W33**　QEMU 四镜像复验通过。qBittorrent 和 PeerBanHelper 使用 Host，Dockge 和 OpenList 保留桥接。验证 8080、9898 冲突、6881 已占用时使用其他 BT 端口、旧 qBittorrent 切换失败后恢复桥接端口及再次确认切换、旧 PeerBanHelper 通过原生 Compose 重建为 Host 后重新发现且数据标记保留、VueTorrent 登录与六类下载路径。停止 BareNAS 后，PeerBanHelper 首次配置接口通过回环地址认证 qBittorrent。36881、36882 均通过 TCP 握手、入站 Peer IP 核对和 UDP DHT 应答。Docker 重启后缺盘底层目录拒绝 UID 911 写入。另在本地隔离环境验证 16 KiB 做种上传和磁盘满恢复。
- **复验说明**　首次联动测试请求缺少 `User-Agent`，PeerBanHelper 返回 404。在隔离环境复现并补充测试客户端标识后通过。两个虚拟 CPU 的 QEMU TCG 环境下，PeerBanHelper 两次以 139 退出并重启。第二次日志指向 OpenJDK 25.0.5.1 在编译后的 ClassReaderImpl.readU2 中发生 SIGSEGV。根因尚未确定。改用单虚拟 CPU 复验，保持镜像及部署配置不变。一次切换 BT 端口后单次 UDP 探测超时，测试改为限次重发并匹配来源、事务编号和响应类型。
- **W33 独立运行**　最终单核虚拟机全套通过。保存临时下载器配置后，PeerBanHelper 报告 HEALTHY，四个容器的重启计数均为零。卸载 BareNAS、重启虚拟机后，两个应用自动恢复联动，六个任务哈希和完成进度保持一致，修改后的 36882 端口再次通过 TCP 握手、入站地址和 UDP DHT 应答验证。仅测试机保存临时凭据，随快照销毁。真实网络入站和实机重启由设备管理员复验。
- **W34**　虚拟机验证拉取失败后原目录手动重试、外部修改拦截、WebUI 就绪超时、重部署失败时恢复 Compose 及容器恢复失败时保留原配置。无新增部署备份。Docker 重装后重新发现原容器。
- **W36**　共享与存储套件验证整卷权限整理、挂载边界、后台进度恢复和断连后继续安装。双客户端互斥与本地测试版本更新后网页自动重载通过。

### 兼容标记与打包复验

补齐 W28 和 W33 的 13 处代码与测试标记，见[正式版前清理清单](ledger.md#正式版前兼容清理清单)。构建使用 CLI 版本，安装脚本不变。测试覆盖 Alpha、Beta、RC 警告、干净正式版放行、带标记正式版拦截及扫描错误。补标后本地包 SHA-256 为 `8c9a4c8363e079aa152bf0385ce818f98a879b761f6025cf8ae06609522595b1`，复验打包、版本、格式、类型检查、Go vet、竞态和浏览器回归。前述实机和虚拟机记录仅对应原包。发布资产请按同次 Release 的 `SHA256SUMS` 核验。

## 验收目标

- **构建与静态检查**：通过 `gofmt`、`go vet`、`go test -race ./...`、`Prettier`、`tsc --noEmit`、`vite build` 与 `.deb` 打包（沿用当前打包脚本的兼容标记检查）。
- **F1–F5 回归（375 / 1280 px、中英文、键鼠）**：
  - 同一挂载卷完成或失败一次「统一权限」后，重开弹窗不再显示旧统计与旧报错；后台运行时顶栏恢复进度；
  - Docker 部署因目录权限受阻时，顶栏失败浮层内的「统一权限」按钮具备清晰边框/底色；
  - 顶栏「关机」确认弹窗确认按钮呈红色实底，默认焦点仍落于「取消」；
  - qBittorrent 仅修改子目录重新部署时，黄色告警准确展示旧完整路径 → 新完整路径；
  - `internal/ups/ups_test.go` 补充 `settle` 后 `devnum` 递增但权限就绪的用例。
- **W33（A7、A9、A11）**　更新 [Compose 断言](../../tests/presets.py)、后端测试和浏览器样例。用 `docker compose config` 和 `docker inspect` 核实 qBittorrent 和 PeerBanHelper 均为 Host 且无发布映射，Dockge 和 OpenList 仍为桥接且端口映射有效。分别验证 8080 和 9898 被其他服务占用时拦截对应部署，6881 已被占用且 BT 使用其他端口时仍能正常工作。用隔离对端验证实际监听端口的 TCP 与 UDP 入站、下载和做种。修改 BT 端口并重启后复验，无需重建映射。验证两个 Host 应用在 Docker 页和总览的跳转、中英文宽窄屏、旧 qBittorrent 确认切换与失败回滚、旧 PeerBanHelper 原生重建后重新发现。
  - 在 PeerBanHelper 中通过回环地址连接 qBittorrent，核对认证成功、隔离测试对端的实际入站 IP 与下载器记录一致。停止 BareNAS 并重启宿主后，核对两者独立运行、数据保留、联动恢复。
- **W34（A9、A11）**　分别模拟拉取失败、启动冲突、就绪超时和回滚失败。核对页面与日志能定位问题，含凭据和签名链接的样例不泄密，无新增磁盘备份，原项目状态与提示一致。每次确认只发起一次部署，手动重试成功后不再显示旧错误。
- **W35（A8、A10、A11）**　`internal/storage/health_test.go` 核验 NVMe `smartArgs` 使用 `/dev/nvme<N>` 控制器节点；`tests/auto-policy.sh` 核验 `auto.sh` 不再轮询调用 `smartctl`（仅保留前台进程拦截）、其余维护/连接/IP/UPS 防护正常，以及 `block()` 仅在原因变化时输出 journald 日志。
- **W36（A5、A6、A7、A9、A11）**　宽窄屏（375 / 1280 px）与中英文验证：无任务时顶栏无占位；发起组件安装 / Docker 部署 / 自更新 / 统一权限确认后立即关窗，顶栏胶囊出现并自动展开无遮罩浮层，点击空白或切页收起为胶囊，刷新/第二标签页仅显示胶囊不反复弹出；「关于」卡片不再内嵌日志，点击「更新」在单层弹窗内滚动查看更新日志并确认，自更新阶段进度经胶囊展示，服务重启重连核对新版本后自动 `location.reload()`；失败时胶囊转红自动展开并可跳转日志且可手动关闭；整卷统一权限放行同卷普通硬链接，单测核验符号链接/跨挂载点/特殊文件仍被安全拦截。
- **W37（A7）**　在「自动关机」双列网格、UPS 阈值、单盘「休眠设置」与「合并存储」最小剩余空间验证：选择「自定义」后原地变为单行 `<NumberInput hideControls />`（含单位与右侧 `▾`），双列网格行高保持齐平；点击 `▾` 自动展开预设下拉，未选择直接点空白收起时保留原自定义值；回读非预设原生值正确进入自定义输入态。
- **W38（A7、A8）**　375 / 1280 px 中英文验证：UPS、定时开关机、常规设置、物理磁盘（含系统盘、已挂载盘、未挂载盘、双分区盘混合场景）均以自然高度呈现，无中段拉长空白与等高特例 CSS 残留；物理磁盘 `WWN` 不与底栏按钮挤压折行；「统一权限」按钮带有 15 px Tabler 线性图标并与同行按钮基线对齐；全站界面无中点连接文案。
- **实机验证衔接**：在测试机升级 `0.1.0-alpha.3` 后复测夜间自动关机、RTC 写入与 S5 按时唤醒，并继续推进 [ledger.md](ledger.md#首个-alpha-版验收记录) 与 [hardware.md](hardware.md) 中的未完成实机项（含 W24 真实预接 UPS 首次连接、W30 实机电源操作）。
