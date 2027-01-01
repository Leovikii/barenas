# BareNAS 0.1.0-alpha.6 开发与验证

2027-01-01 进入问题确认与计划阶段，基线与已发布版本为 `0.1.0-alpha.5`。见[开发计划](plan.md)、[任务台账](ledger.md)、[Alpha.5 记录](alpha.5.md)和[实机清单](hardware.md)。下列方案已按开发期间的确认更新，验收记录见文末。

---

## W47 内置 Docker 预设注入宿主机时区 `TZ` 与 qBittorrent 优雅停机时长

**背景与实机确认**　Alpha.5 审计四个内置预设的 `compose.yml` 模板发现均未设置 `TZ`，依赖默认时区的应用可能按 UTC 执行定时任务或输出日志。此外，qBittorrent 未设置 `stop_grace_period`，做种数量较多时默认 10 秒停止宽限偏紧。

**定稿方案**
1. **部署与重部署自动写入宿主机 `TZ`**（[internal/docker/compose.go](../../internal/docker/compose.go)、[templates/docker/](../../templates/docker/)）：
   - 复用 W45 的时区读取逻辑取得宿主机当前有效 IANA 时区，在生成四个内置预设（Dockge、qBittorrent、PeerBanHelper、OpenList）的 `compose.yml` 时，于 `environment:` 中写入 `TZ: <宿主机时区>`。不额外挂载 `/etc/timezone` 或时区库。
   - PeerBanHelper [官方 Compose](https://github.com/PBH-BTN/PeerBanHelper/blob/v9.7.2/docker-compose.yml) 未指定 TZ。BareNAS 保留原挂载范围，仅用 TZ 覆盖镜像默认 UTC。Java 使用内置时区库，容器缺少 Linux 时区库时，命令行 `date` 仍可显示 UTC。网页[封禁记录](https://github.com/PBH-BTN/PeerBanHelper/blob/v9.7.2/webui/src/views/data-view/banlog/components/banlogTable.vue#L22)和[日志查看器](https://github.com/PBH-BTN/PeerBanHelper/blob/v9.7.2/webui/src/views/settings/components/info/components/logViewer.vue#L65)按浏览器时区格式化时间。
2. **qBittorrent 补齐优雅停机宽限**（[templates/docker/qbittorrent/compose.yml](../../templates/docker/qbittorrent/compose.yml)）：
   - 与 PeerBanHelper 对齐，增加 `stop_grace_period: 30s`，为大量做种任务关停时写回 `fastresume` 状态留出更多时间。
3. **边界与不联动重启**：
   - 仅在首次部署或用户主动编辑重新部署时写入当前宿主机时区；后续在「系统设置 → 常规设置」切换宿主机时区时，**不自动改写或重启已运行容器**，避免静默中断下载与在线服务。已有 qBittorrent 和 OpenList 缺少 TZ 或时区不一致时，允许不改挂载直接重新部署。Dockge、PeerBanHelper 由管理员手工维护，失败重试复用原 Compose。
4. **旧测试版项目兼容识别**（[internal/docker/redeploy.go](../../internal/docker/redeploy.go)）：
   - 识别已有内置项目时，按 `PRE_RELEASE_COMPAT W47` 兼容 Alpha.5 及之前未含 `TZ`（及 qBittorrent 未含 `stop_grace_period: 30s`）的受管模板，确保既有 qBittorrent / OpenList 仍可在网页编辑并平滑升级至新模板；正式版前按台账清理清单移除。

---

## W48 精简常规设置「时区」行冗余说明

- **位置**：[web/src/main.tsx](../../web/src/main.tsx#L604-L606)、[web/src/en.ts](../../web/src/en.ts)
- **背景与方案**：定时开关机页已标明「唤醒时间（NAS 本地）」与带时区的下次计划，常规设置「时区」行下的第三行常驻说明 `开关机计划按 NAS 时区执行` 属于重复解释且撑高行距；直接移除该行说明及对应英文译文，使「时区」行保持两行（`时区` + 当前 NAS 本地时间），与右侧下拉框及下方「关于」卡片的行节奏对齐。

---

## W49 升级「文件共享」为「文件管理」并新增原生后台文件浏览与迁移

**背景与目标**　家用 NAS 日常需要将下载盘的大文件或文件夹安全移动/复制到冷备盘或进行盘内整理；现成容器难以联动 BareNAS 的定时关机防护与存储互斥锁，且容易因后台索引唤醒休眠盘。本项复用 Debian 原生 `rsync` / `renameat2` 与 BareNAS 现有顶栏活跃任务胶囊，提供稳健的「前端选路径 → 后端异步执行 → 断线不中断、重连看进度与取消」能力，并同步精简「文件管理」标签结构。

**定稿方案**
1. **导航与标签整合**（[web/src/main.tsx](../../web/src/main.tsx)、[web/src/Shares.tsx](../../web/src/Shares.tsx)）：
   - 侧栏仍保持 6 项，将原一级页面「文件共享」升级为 **`文件管理`**（英文 `Files`），顶部设 **2 个对称标签**：
     - **`文件浏览`**（英文 `Browse`，默认首标签）：本地卷浏览与后台移动/复制，**不显示 Samba 服务开关**，不依赖 Samba 安装或运行；
     - **`文件共享`**（英文 `Sharing`）：将原「共享目录」与「用户」整合为同页上下两区（顶行放 `Samba 服务` 状态与开关，上区「共享目录 + `＋ 新建共享`」，下区「共享用户 + `＋ 新建用户`」），消除缺用户时跨标签来回跳转。总览「初始化清单」原共享引导跳转至 `文件管理 / 文件共享`。
2. **「文件浏览」界面与交互（磁盘首页 + 统一地址栏 + 吸底浮动栏）**：
   - **根视图（「存储空间」）**：以资源管理器「此电脑」风格展示已挂载的独立卷与合并池卡片（线性图标、类型徽章、容量进度条与可用空间），**仅读容量缓存，不点击卷绝不唤醒休眠硬盘**；
   - **统一地址栏**：进入某卷后，顶行左为「返回上一级 + 可点击面包屑地址栏（`存储空间 / 1_hgst / Anime`）」，点「存储空间」一键回磁盘卡片换盘；顶行右为 `新建文件夹`、`复制`、`移动`（勾选后带件数并高亮主操作）；
   - **吸底浮动栏（剪贴板模式）**：点击 `移动` 或 `复制` 后，隐藏列表复选框并退灰非目录项，页底浮出 BareNAS 磨砂操作栏（`准备移动 N 项` + `取消` + `移动到此处` / `复制到此处`）；切回「存储空间」换盘时自动置灰与来源存在合并池重叠关系的卷卡片，进入源目录本身或所选源目录子目录时禁用确认按钮；切离 `文件浏览` 或一级页面时自动退出待粘贴态；
   - **单层确认与后台任务**：点击 `移动到此处` / `复制到此处` 弹出极简单层确认窗（核对来源、项目、目标路径，同名目录始终合并，`覆盖同名文件` 开关每次默认关闭，开启时只替换同名普通文件。目标独有文件始终保留，类型冲突跳过并计数）；「新建文件夹」使用单层弹窗并校验 `native.ValidSubpath`；确认后关窗交由**顶栏活跃任务胶囊**展示百分比、速率与**「取消任务」**按钮（支持刷新/换设备重连接管，完成经右下角轻提示反馈）。
   - **克制边界**：不做网页上传、下载、在线预览、编辑、重命名或删除，保持最小破坏面。
3. **后端原生执行与安全边界**（[internal/storage/](../../internal/storage/)、[internal/api/](../../internal/api/)、[cmd/barenas-helper/](../../cmd/barenas-helper/)）：
   - **只读浏览**：单层列目录接口（不递归算文件夹体积），严格限定在 `/srv/*` 已挂载合法卷内，`openat2` + `RESOLVE_NO_SYMLINKS` 防符号链接与路径穿越；
   - **按需依赖与组件分组**（[internal/native/install.go](../../internal/native/install.go)、[web/src/Components.tsx](../../web/src/Components.tsx)）：将 `rsync` 纳入 `shares` 分组（前端组件分组名同步升级为「文件管理」：`samba`、`wsdd2`、`rsync`）；在 `Features` 中将 `rsync` 拆为独立按需特性（如 `"transfer": {"rsync"}`），同时 Samba 按需特性保持仅 `{"samba", "wsdd2"}`——勾选「文件管理」组件组批量安装时一次补齐，而在「文件浏览」首次触发跨盘移动/复制且未装 `rsync` 时仅按需弹窗安装 `rsync` 单个包，不强行拉装 Samba；
   - **执行策略**：
     - 同卷移动（同一文件系统且非合并池跨成员）优先使用 `renameat2`，整目录直接移动时不遍历内部条目。同名目录递归合并，默认跳过同名文件。
     - 跨盘移动与所有复制逐文件调用原生 rsync。助手以固定句柄提供普通文件，在目标卷私有临时目录中写入，复核来源和目标、同步并原子发布后才清理对应源文件。拒绝符号链接、特殊文件和嵌套挂载，跳过并计数。不直接把用户路径交给 rsync 递归处理或删源。取消时终止进程组并清理临时文件，已经完成的项目不回滚，未完成或跳过的源文件保留，仅清理已空源目录。新目录 2770，普通文件 0660 并保留原文件的属主执行位和组执行位，新副本属组 users。单任务上限 24 小时，逐文件启动 rsync 处理大量小文件时开销较高。同盘直接移动保留原权限，已有目标目录不改权。
   - **强约束与联动**：后端显式拒绝「合并池 ↔ 其自身成员盘」互迁、拒绝移入自身子目录、拒绝系统盘与未挂载路径；持有 `storage.Lock()` 互斥锁（迁移期间拦截卸载、格式化、睡眠与关机），由 [auto.sh](../../internal/power/auto.sh) 的 `flock` 检查阻止夜间自动关机；审计日志仅记录源卷、目标卷、动作、耗时、结果与错误状态，**严禁记录用户文件名或子目录名**。

---

## 验收目标

- **构建与静态检查**：通过 `gofmt`、`go vet`、`go test -race ./...`、`Prettier`、`tsc --noEmit`、`vite build` 与 `.deb` 打包。
- **W47（A9、A11）**：
  - Go 单测覆盖四个内置预设生成 `TZ: <宿主机时区>`、qBittorrent 含 `stop_grace_period: 30s`、拒绝非法时区值，以及兼容识别 Alpha.5 无 `TZ` 模板并支持重新部署刷新；
  - Debian 13 隔离机验证部署四个内置应用后应用使用宿主机时区（PeerBanHelper 检查 Java，其余检查容器本地时间）；在常规设置切换宿主机时区后已运行容器不被自动重启，主动重新部署后更新为新时区。
- **W48（A7）**：375 / 1280 px 中英文核验「系统设置 → 常规设置」中「时区」行仅显示 `时区` 与当前 NAS 本地时间（移除冗余第三行说明），与右侧时区下拉框垂直居中对齐。
- **W49（A6、A7、A8、A9、A11）**：
  - Go 单测覆盖路径边界校验（拒绝 `/srv/*` 之外、未挂载路径、符号链接穿越、移入自身子目录以及「合并池 ↔ 其自身成员盘」互迁）、同名跳过/覆盖语义、取消清理、权限保持与脱敏审计（不含文件名）；
  - Debian 13 隔离机验证：未装 `rsync` 时按需安装提示；同卷移动瞬时完成；跨盘移动完整落盘后删除源文件并清理空源目录，中途取消保留源文件且不留半成品；迁移期间 `storage.Lock()` 与 `auto.sh` 正确阻拦卸载/定时关机；停用或未装 Samba 时 `文件浏览` 仍正常工作；
  - 375 / 1280 px 中英文验证「文件管理」双标签（`文件浏览` / `文件共享`）、磁盘卡片根视图零唤醒、统一地址栏导航、吸底浮动栏选目标与切页自动复位、单层确认弹窗、顶栏任务胶囊进度/速率/重连/取消，以及「文件共享」同页上下分区展示 Samba 开关、共享目录与共享用户。

## 候选包验收

Debian 13 隔离虚拟机，Alpha.5 升级至 `barenas_0.1.0-alpha.6_amd64.deb`，SHA256 `754d6f182341cb3048e20590bdeaccd28554a1fac87e45a65ff5a0c9a910e422`。仅使用临时虚拟磁盘，未部署到用户 NAS。

- 构建与回归通过。含 gofmt、go vet、Go 全量竞态测试、Prettier、TypeScript、Vite、Debian 打包、策略脚本、Compose 校验与浏览器烟测。
- W47 运行 [Debian 测试](../../tests/debian.py) 的 VM_ZONE 场景。上海时区下三个镜像显示 +0800，PeerBanHelper 的 Java 显示 +08:00[Asia/Shanghai]，容器 date 显示 +0000。按官方网页格式配置在 Chromium 对照同一时间戳，上海显示 13:00，UTC 显示 05:00。宿主切换柏林后四容器启动时间未变，qBittorrent 和 OpenList 主动刷新成功。
- W48、W49 运行 `sh tests/smoke.sh` 和 `FILES_ONLY=1 sh tests/smoke.sh`。375 / 1280 px 中英文键鼠通过，核对时区行及文件管理 7 个场景截图，含移动、复制两种确认窗。卷首页没有发起目录列表请求。共享标题与操作按钮已对齐。
- W49 运行 VM_FILES 和 Samba 回归。双盘实测无 Samba 和 rsync 时浏览、新建、同卷移动，按需仅安装 rsync，返回确认窗等待提交。验证目录合并、覆盖开关、目标独有文件保留、组权限、清理空源目录、重连接管、取消无半成品、卸载和自动关机拦截、审计脱敏。共享双会话、SMB 写入、权限任务、重启、解除共享与数据保留通过。
- 烟测采样对照 Alpha.5 → Alpha.6。默认动效帧间隔 P95 从 20.6 到 21.8 ms，减少动效从 18.1 到 19.0 ms，均无长任务。0 / 1 / 2 客户端的 CPU ticks 从 0 / 0 / 0 到 1 / 0 / 2，RSS 页数从 2445 / 20355 / 37475 到 2423 / 20436 / 37268，回环字节从 1056 / 1090 / 2326 到 1056 / 1088 / 2837。单次采样仅供回归对照。
