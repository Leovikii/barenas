# BareNAS 0.1.0-alpha.5 开发与验证

2026-12-31 进入问题确认与计划阶段，基线与已发布版本为 `0.1.0-alpha.4`。见[开发计划](plan.md)、[任务台账](ledger.md)、[Alpha.4 记录](alpha.4.md)和[实机清单](hardware.md)。2027-01-01 进入开发与候选包验收。

---

## W44 局部控件与行间距对齐收口

**背景与实机截图确认**　Alpha.4 实机界面复查发现三处局部排版不规整，均源自细节间距或控件样式未对齐：

1. **「文件共享 → 用户」单行卡片内容偏上、垂直不居中**
   - **位置**：[web/src/style.css](../../web/src/style.css#L593-L596)、[web/src/Shares.tsx](../../web/src/Shares.tsx#L565-L587)
   - **根因**：`.user-row` 复用 `.card-head` 继承了 `margin-bottom: 8px`（原用于多段卡片分隔正文），导致单行卡片下内边距多出 `8 px`，整行视觉明显上移。
   - **方案**：通过 `.card-head:last-child { margin-bottom: 0 }` 消除单行卡片多余下边距，使左右内容在卡片内严格垂直居中（一处规则兜底全站所有单行卡片）。

2. **`PresetNumber` 自定义输入框右侧单位与下拉箭头错位、标题重复**
   - **位置**：[web/src/PresetNumber.tsx](../../web/src/PresetNumber.tsx#L56-L75)
   - **根因**：切换到自定义后，`rightSection` 内的 `<small>{unit}</small>` 与裸字符 `▾` 未垂直居中且高对比度实心三角与 Mantine `Select` 线性箭头割裂；同时 `label` 从 `检查间隔` 跳变为 `自定义 检查间隔（分钟）`，既多余又与输入框右侧的 `分钟` 单位重复。
   - **方案**：自定义态 `NumberInput` 复用与 `Select` 相同的 `label`（不跳变、不重复括号单位）；`rightSection` 改为 `align="center"` 的紧凑 `Group`，配次要色 `Text size="xs" c="dimmed"` 单位与 Tabler 线性 `IconChevronDown size={15}`（中性次要色），与常规 `Select` 的右侧间距与视觉质感保持一致。

3. **「系统设置 → 常规设置」中「语言」行与分隔线紧贴、上下行间距不对称**
   - **位置**：[web/src/main.tsx](../../web/src/main.tsx#L1029-L1051)、[web/src/style.css](../../web/src/style.css#L439-L469)
   - **根因**：`<LanguagePicker />` 渲染的 `.language` 未套用 `.setting-line` 的 `padding: 10px 0`，导致 `.general .language + .setting-line` 的上边框紧贴「跟随系统」下拉框底边（0 px 留白），而下方「初始化引导」行拥有完整上下内边距，造成整卡行节奏明显错位。
   - **方案**：统一「语言」行与「初始化引导」行使用一致的 `.setting-line` 上下内边距与分隔线节奏（并同步核对卡片首行与末行留白，避免控件紧贴分隔线或卡片底边）。

---

## W45 系统时区与 NAS 本地时间

**背景与诉求**　定时开关机、RTC 唤醒、系统日志与维护计划均依赖 NAS 本地时间，而 Debian 13 Minimal 全新安装常默认为 `UTC`，用户若不通过 SSH 运行 `timedatectl` 会直接导致定时关机时段错位。

**定稿方案**
1. **界面（「系统设置 → 常规设置」卡片）**（[web/src/main.tsx](../../web/src/main.tsx)）：
   - 在「语言」行下方增加一行 `时区`（复用 `.setting-line`）：左侧显示 `时区` 与当前 NAS 本地时间（如 `2026-12-31 22:34 CST`，仅随加载/刷新读取，不新增轮询）；
   - 右侧提供 Mantine 可搜索 `Select`（选项直接来自本机 `timedatectl list-timezones`，不硬编码列表），选中即生效并给右下角轻提示，提示开关机计划按 NAS 时区执行，不增加确认窗；
   - **范围边界**：不提供手动修改系统时钟或自定义 NTP 服务器表单（继续交给 Debian 原生 `systemd-timesyncd`）。
2. **后端与提权边界**（[internal/api/](../../internal/api/)、[cmd/barenas-helper/](../../cmd/barenas-helper/)）：
   - **只读**：主服务通过本机原生接口读取当前时区、NAS 本地时间与可用时区清单，无需提权；
   - **写入**：与电源操作共用互斥锁，受限助手比对提交的原时区与当前值，发现 SSH 外部修改时拒绝覆盖。严格核验目标值属于本机 `timedatectl list-timezones` 有效项（防路径穿越与命令注入）后，调用原生 `timedatectl set-timezone <tz>`，回读验证并记录审计结果。写入失败且确认已应用目标时尝试恢复原时区，无法核实则提示刷新。已有 RTC 闹钟不改写。
   - **联动**：`auto.sh` 与 `wake.sh` 每次均按当前本地时间动态计算，切换后自动生效且无需重启服务；前端在时区变更成功后刷新常规设置与电源计划视图。

---

## W46 OpenList 本地存储对齐 qBittorrent（默认卷根 + 子目录选填）

**背景与实机确认**　Alpha.4 实机使用发现，qBittorrent 已按 W27 改为「默认挂载所选存储空间根目录 + 子目录选填」，而 OpenList 预设仍在 [compose.go](../../internal/docker/compose.go#L61-L68) 中固定强拼 `<所选空间>/openlist/storage` 至容器 `/storage`，导致用户在 OpenList 挂载 `/storage` 后只能看到新建的空子目录、看不到存储池根目录下的既有文件。

**定稿方案**
1. **前端部署与编辑表单**（[web/src/Docker.tsx](../../web/src/Docker.tsx)）：
   - OpenList 选择「本地存储」（非「不挂载」）后，与 qBittorrent 一致增加「子目录（选填）」输入框；留空时直接绑定所选卷根目录至容器 `/storage` 并提示根目录可见范围，填写子目录时绑定 `<卷>/<子目录>` 至 `/storage`；
   - 编辑/重新部署时回填实际 `Disk` 与 `Subpath`，仅修改子目录同样触发路径变化提示并允许提交重新部署；不显示或改动 OpenList 登录凭据。
2. **后端模板与配置识别**（[internal/docker/compose.go](../../internal/docker/compose.go)、[internal/docker/redeploy.go](../../internal/docker/redeploy.go)、[internal/docker/service.go](../../internal/docker/service.go)）：
   - 取消强拼 `/openlist/storage`，放开 OpenList 使用可选 `Subpath`（先做 `native.ValidSubpath` 校验，再共用 qBittorrent 的 Docker 规则。每段以字母、数字或下划线开头，其余可含字母、数字、下划线、点、短横线及内部空格，拒绝 `lost+found` 和 Compose 特殊字符），按 `<Disk>` 或 `<Disk>/<Subpath>` 挂载至 `/storage`；保留 `create_host_path: false`、缺盘防写与 `912:100` / `UMASK=002` 权限检查；
   - 旧版 Alpha.1–Alpha.4 已部署的 `<Disk>/openlist/storage` 绑定在 `recognize` 时自然解析为 `Subpath = "openlist/storage"`（无需额外 `PRE_RELEASE_COMPAT` 过渡代码），用户在网页点「编辑」清空子目录重新部署即可平滑切换至卷根目录。

---

## 验收目标

- **构建与静态检查**：通过 `gofmt`、`go vet`、`go test -race ./...`、`Prettier`、`tsc --noEmit`、`vite build` 与 `.deb` 打包。
- **W44（A7）**：375 / 1280 px 中英文界面逐项核验：
  - 「文件共享 → 用户」单行卡片上下内边距对称、内容严格垂直居中；
  - `PresetNumber`（覆盖定时开关机、UPS、合并存储、物理磁盘休眠弹窗）在预设态与自定义态切换时标题不跳变、不重复单位，右侧单位文字与线性下拉箭头垂直居中且与常规 `Select` 视觉一致；
  - 「系统设置 → 常规设置」中「语言」与「初始化引导」两行及分隔线上下留白均匀对称，不贴边不挤压。
- **W45（A4、A7、A11）**：
  - Go 单测覆盖时区白名单校验（拒绝非法格式、路径穿越、空值及不在本机 `list-timezones` 清单中的值）与审计记录；
  - Debian 13 隔离机验证切换时区后 `timedatectl` 实际时区与 NAS 本地时间同步更新、重启后持久化、SSH 修改后刷新重读，且不触发额外轮询或磁盘唤醒；
  - 375 / 1280 px 中英文界面验证可搜索时区 `Select` 的键鼠选择、选中即时生效提示、断线禁用及与「语言」「初始化引导」的行对齐节奏。
- **W46（A9、A11）**：
  - Go 单测验证 OpenList 支持「不挂载」、卷根目录挂载及合法相对子目录挂载，拒绝非法子目录路径，并能正确识别旧版 `<Disk>/openlist/storage` 配置为 `Subpath = "openlist/storage"`；
  - 隔离机验证 OpenList 绑定卷根目录后容器内 `/storage` 可直接访问卷根顶层目录，清空/修改子目录重新部署正常保留配置与数据且 `create_host_path: false` 生效；
  - 375 / 1280 px 中英文界面验证「本地存储」切换「不挂载」与具体卷时「子目录（选填）」显隐、根目录可见范围说明与路径差异提示。

---

## 候选包验收

2027-01-01，基于 `959c09b` 的工作区，Debian 13 amd64，`barenas_0.1.0-alpha.5_amd64.deb`。SHA-256 为 `bddf1497ed34db290fd44c777c39ac50068e6a92427ca307935383df82467998`。未发布，未在生产 NAS 安装。

- **构建**　Go 1.27.5、Node.js 24.22.3。按 LF 核对 gofmt，通过 go vet、Go 全量竞态测试、Prettier、TypeScript、Vite、四预设 Compose 校验、安装摘要与兼容门禁。沿用 18 处既有兼容标记。包内两个二进制逐字比对通过，CLI 和网页自升级显示完整版本。
- **升级**　[Debian 隔离测试](../../tests/debian.py)用 Alpha.4 发布包通过本地 HTTPS 模拟发布源自升级。登录会话、预览通道、策略文件、同版拒装、卸载重装后账号与更新配置核验通过。另验端口占用时的本机命令、未授权退出、虚拟机睡眠、RTC 唤醒、重启和关机。
- **W44**　[Chromium 回归](../../tests/smoke.cjs)核对中英文 375 / 1280 px 的常规设置、用户卡、休眠、UPS、自动关机、合并存储及 OpenList 新建和编辑，共 32 张截图。用户行与卡片中心误差不超过 1 px，窄屏英文操作自然换行。自定义态标题稳定，单位与箭头居中。首轮发现箭头随单位长度偏移，改为固定靠右后复核。时区选择器在窄屏单独占一行。
- **W45**　浏览器验证搜索、键盘、鼠标、即时反馈、断线禁用及刷新。隔离机用真实 timedatectl 从 Etc/UTC 切至 Asia/Shanghai，核对本地时间、系统属性和审计。通过虚拟机控制台执行与 SSH 相同的原生命令切换至 Europe/Paris，旧提交被拒，重读得到新值。重新设为 Asia/Shanghai，重启后仍保持。切换前后服务主进程、虚拟辅助盘 I/O 计数与 RTC 闹钟不变。没有在实体盘上测量转速。
- **W46**　真实 OpenList 镜像依次绑定卷根、`openlist/storage`、`Media/TV Show` 和卷根。核对容器内顶层文件、各次写入、配置目录标记、路径回填与 `create_host_path: false`。卸载虚拟数据盘后重新启动容器，UID 912 写入被拒。恢复挂载后原文件可读。Go 测试另覆盖空挂载及非法路径。共用目录校验的 qBittorrent 另通过真实镜像登录、重启、切换缓存与哈希保留测试。
- **开销**　Alpha.4 审计后记录的正常 / 减少动效帧间隔 P95 为 17.5 / 17.3 ms，本包两次回归为 18.4 / 19.1 和 20.6 / 18.1 ms，均无长任务和超过 25 ms 的帧。双客户端采样 CPU 增量仍为 0 tick，回环流量由 2,783 字节变为 2,328 和 2,326 字节。不同时间的共享环境采样仅作对照。最终时区交互测试中，首次加载和四次提交共读五次，手动刷新再读一次。
