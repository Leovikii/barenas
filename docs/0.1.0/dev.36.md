# BareNAS 0.1.0-dev.36 解除合并修复、通栏磨砂、双列卡片、密码统一、应用图标与选单交互

W21 · 已通过开发版隔离验收。基线为 [dev.35](dev.35.md)。本文档记录 `dev.35` 审计与实测发现的 8 项优化：解除合并弹窗成员容量显示回归、吸顶标题栏通栏动态磨砂、「自动关机」卡片头左标题右开关修复、全站宽屏双列等高卡片网格、WebUI 管理员与 SMB 密码下限统一为至少 8 位、四个内置 Docker 应用本地官方图标展示，以及全局 `Select` 对勾右置与 UPS/硬盘休眠预设下拉交互及初始化清单完成后自动关闭。

---

## 一、修复「解除合并」确认弹窗成员容量全部显示 `—`（F1）

- **位置**：[web/src/Storage.tsx](../../web/src/Storage.tsx#L180-L186)（`members` 过滤逻辑）与 [L1066-L1075](../../web/src/Storage.tsx#L1066-L1075)（解除合并成员容量展示）
- **现状**：`dev.35` F5 为修复新建合并泄漏已有池成员，将过滤条件写为 `selected?.action !== "update" || p.target !== selected.pool?.target`。点击「解除合并」时 `selected.action` 为 `"delete"`，导致待解除合并池自身的成员也被排除出 `single`，传入 `VolumeEditor` 的 `options` 中找不到这些成员，确认弹窗内所有保留成员的容量徽章均回退为 `—`。
- **方案**：将 [web/src/Storage.tsx](../../web/src/Storage.tsx#L182) 改为仅在新建态保留全部池过滤，编辑与解除合并均放行当前目标池自身成员：
  ```ts
  (p) => selected?.action === "create" || p.target !== selected?.pool?.target,
  ```

---

## 二、吸顶标题栏改为全宽通栏并仅在滚动吸顶时渐显磨砂材质（F2）

- **位置**：[web/src/main.tsx](../../web/src/main.tsx) 与 [web/src/style.css](../../web/src/style.css#L255-L262)、[L395-L412](../../web/src/style.css#L395-L412)
- **现状**：`.page-heading` 位于带左右内边距和 `max-width: 1180px` 的 `.content` 内部且常驻半透明背景与底边线，导致页面顶部未滚动时即出现一块左右悬空的磨砂贴片，割裂氛围光背景。
- **方案**：
  1. **全宽通栏结构**：让 `<main>` 内的 Mantine `Tabs` 与 `.page-heading` 铺满工作区全宽，保留标签和面板的键盘导航（左贴侧栏、右贴窗口边、上紧贴 `header` 零缝隙），内部标题与子标签容器与正文共用 `.page-width` 的 `max-width: 1180px; margin: auto; padding-inline: clamp(18px, 4vw, 56px)`，与下方卡片保持严格垂直对齐；
  2. **仅滚动吸顶时渐显磨砂**：使用 `IntersectionObserver` 监听页顶 1 px 哨兵元素（仅在离顶/回顶瞬间翻转 `data-stuck="true"`，不注册逐帧滚动监听）：
     - 未滚动（`!stuck`）：`background: transparent; backdrop-filter: none; border-bottom-color: transparent;` 完全通透；
     - 滚动吸顶（`data-stuck="true"`）：150 ms 平滑渐显全宽半透明磨砂玻璃（`color-mix(in srgb, var(--base) 82%, transparent)` + `backdrop-filter: blur(12px)`）与极细底边线（`var(--edge)`）；减少动效下即时切换。

---

## 三、修复「自动关机」卡片头开关位于标题左侧（F3）

- **位置**：[web/src/Power.tsx](../../web/src/Power.tsx#L305-L320)（「自动关机」卡片顶行）
- **现状**：将 `<Switch>` 直接作为卡片标题渲染，Mantine 默认把开关画在 `label` 左侧，出现 `[开关] [图标] 自动关机`，与全站所有卡片「左图标 + 标题、右状态/开关」的对齐规范相反。
- **方案**：左侧改为标准卡片标题 **`[图标] 自动关机`**，右侧放置 **`状态文字 + Switch`**（保持 `aria-label` 与点击切换行为不变），与同卡底部的「保持开机至重启」及页顶服务开关完全一致。

---

## 四、全站宽屏双列等高卡片网格（F4）

遵循 [design.md](../../docs/design.md#对齐与信息展示) 新增的宽屏双列卡片规范，解决 `1180px` 宽屏下单列卡片标签与右侧控件跨度过大（800–900 px）的共性问题，同时保留每张卡内部的垂直列表层级与充裕留白：

- **位置**：[web/src/Storage.tsx](../../web/src/Storage.tsx)、[web/src/Shares.tsx](../../web/src/Shares.tsx)、[web/src/UPS.tsx](../../web/src/UPS.tsx)、[web/src/Power.tsx](../../web/src/Power.tsx)、[web/src/main.tsx](../../web/src/main.tsx)（常规设置）与 [web/src/style.css](../../web/src/style.css)
- **方案**：
  1. **宽屏双列（`lg` 断点，中窄屏回落单列）**：对多卡列表（物理磁盘、合并存储、共享目录、用户）与双卡互补页（UPS：设备状态 + 断电保护；定时开关机：自动关机 + 定时唤醒；常规设置：常规设置 + 系统组件）统一使用 `<SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">`；保留 `16px 20px` 卡片内边距与适度留白，不压缩行高、不拥挤。
  2. **同排等高 + 底栏吸底基线对齐**：网格保持 `align-items: stretch` 同排等高，卡片内部采用纵向 flex（`height: 100%`）并将底栏操作行或底部状态分隔区设 `margin-top: auto`，消除因卡片内容多少不同造成的底部锯齿；物理磁盘底栏过长 `WWN` 允许自然截断或换行，绝不挤压右侧按钮。
  3. **天然单列页面保持清晰**：系统维护（5 列表格）、系统日志保持全宽单列；网络唤醒单卡内的 `.setting-line` 增加极淡悬停行底色提升宽屏扫视体验。

---

## 五、统一 WebUI 管理员密码下限为至少 8 位（F5）

- **位置**：[internal/api/auth.go](../../internal/api/auth.go#L134-L212)、[web/src/main.tsx](../../web/src/main.tsx#L131-L158)、[L944-L964](../../web/src/main.tsx#L944-L964)、[web/src/en.ts](../../web/src/en.ts) 及相关单测与回归脚本
- **现状**：WebUI 管理员（拥有格式化、挂载、Docker、Samba、UPS 全部管理权限）密码下限为 4 位，而权限更低的 SMB 共享用户密码下限为 8 位，安全级别倒挂。
- **方案**：
  - 创建管理员、修改管理员密码、新增 SMB 用户与修改共享密码统一要求至少 8 位，仅限英文字母、数字和半角标点，不含空格（ASCII 0x21–0x7E）。不强制组合，SMB 保留 128 字节上限。登录与当前密码核验不改变。
  - 前后端同步校验和提示，更新 API 与浏览器测试。

---

## 六、四个内置 Docker 应用展示本地官方图标（F6）

- **资产位置**（已随本方案落盘，由 Vite 与 `go:embed` 内嵌，离线可用、零外链）：
  - Dockge：[web/public/apps/dockge.svg](../../web/public/apps/dockge.svg)（来源：`homarr-labs/dashboard-icons`，已补齐 `viewBox="0 0 640 640"`）
  - qBittorrent：[web/public/apps/qbittorrent.svg](../../web/public/apps/qbittorrent.svg)（来源：`homarr-labs/dashboard-icons` / `qbittorrent/qBittorrent`）
  - PeerBanHelper：[web/public/apps/peerbanhelper.png](../../web/public/apps/peerbanhelper.png)（来源：`PBH-BTN/PeerBanHelper` 官方文档站）
  - OpenList：[web/public/apps/openlist.svg](../../web/public/apps/openlist.svg)（来源：`homarr-labs/dashboard-icons` / `OpenListTeam/Logo`，注意上游 Logo 仓库标注 `CC BY-NC-SA 4.0`，本版按确认使用所附原图，分发仍受上游许可约束）
- **方案**：
  - 仅限这 4 个固定内置应用（外部「其他容器」不推断或显示图标），在 **Docker 页「内置应用」卡片** 与 **总览「已部署内置应用」入口卡片** 标题左侧展示对应官方图标（`/apps/<文件名>`）；
  - 图标统一置于 `32×32` 圆角深色微底框（`padding: 4–5px; border-radius: 9px; background: rgba(17, 17, 27, 0.5); border: 1px solid var(--edge)`，`object-fit: contain`），压平不同官方 Logo 的形状与饱和度差异，与全站 Mocha 质感融为一体；
  - `<img>` 使用 `alt=""`（应用名紧邻右侧朗读，避免读屏重复播报）。

---

## 七、全局 `Select` 对勾右置与 UPS/硬盘休眠「预设下拉 + 自定义」交互（F7）

1. **全局 `Select` 对勾右置与选中态柔粉高亮**（[web/src/theme.ts](../../web/src/theme.ts)、[web/src/style.css](../../web/src/style.css)）：
   - **现状**：Mantine `Select` 默认 `checkIconPosition="left"`，选中项左侧多出一个对勾把文字顶偏，下拉列不齐。
   - **方案**：在 `theme.ts` 全局设置 `Select: { defaultProps: { checkIconPosition: "right" } }`，并在 `style.css` 为选中项 `[data-checked]` 配柔和粉底 + 粉字，全站所有下拉选单文字严格左齐、对勾落于右侧。
2. **UPS 关机阈值与单盘「休眠设置」改用「预设下拉 + 自定义手输」**（[web/src/UPS.tsx](../../web/src/UPS.tsx#L346-L385)、[web/src/Storage.tsx](../../web/src/Storage.tsx#L690-L710)）：
   - **现状**：UPS 切换至未配置条件时阈值默认留空，点击步进箭头只能从 `1` 起步；单盘休眠与 UPS 阈值的高频场景均集中在几个常用档位。
   - **方案**：直接复用原生 Mantine `<Select>` + 按需展示 `<NumberInput hideControls />`（不魔改组件库）：
     - **UPS 断电时长**：预设 `1 分钟`（60）/ `3 分钟`（180）/ `5 分钟`（300，默认）/ `10 分钟`（600）+ `自定义`（选自定义时展开无步进箭头的自定义秒数输入框，范围 `1–86400`）；
     - **UPS 剩余电量**：预设 `15%` / `20%`（默认）/ `30%` / `50%` + `自定义`（展开无步进箭头的自定义百分比输入框，范围 `1–100`）；
     - **UPS 剩余续航**：预设 `3 分钟`（180）/ `5 分钟`（300，默认）/ `10 分钟`（600）/ `15 分钟`（900）+ `自定义`（展开无步进箭头的自定义秒数输入框，范围 `1–86400`）；
     - **单盘「休眠设置」空闲时间**：预设 `10 分钟` / `20 分钟` / `30 分钟`（默认）/ `60 分钟` + `自定义`（展开无步进箭头的自定义分钟输入框，范围 `1–1440`）；
     - 回读已有原生配置时，若值命中预设则直接选中对应预设，若为非预设整数（如 SSH 手改的 `45 分钟`）则自动选中「自定义」并如实回显原值。

---

## 八、初始化清单全部完成后自动关闭（F8）

- **位置**：[web/src/main.tsx](../../web/src/main.tsx#L215-L275)（`ChecklistView` 与「重新显示引导」入口）
- **现状**：5 项初始化清单全部勾选完成后，引导卡片仍常驻占据总览顶部，需用户手动点关闭。
- **方案**：
  - 首次建号默认展开的清单，在 `components` 与 `services` 均成功加载且没有正在进行的刷新，5 项全部已完成（`!nextStep`）时，自动将清单设为关闭（`visible: false`）并弹出非阻塞轻提示（`初始化已完成，可在系统设置的常规设置中重新显示引导`）；
  - 若用户在「系统设置 → 常规设置」手动点击「重新显示引导」，标记为手动重开，避免刚打开又立即自动收起，仍可手动关闭。

---

## 验收清单

- **构建与检查**：通过 `gofmt`、`go vet`、`go test -race ./...`、`Prettier`、`tsc --noEmit`、`vite build` 与 `.deb` 构建（含 `PRE_RELEASE_COMPAT` 零残留检查）。
- **浏览器回归（375 / 1280 px、中英文、键鼠）**：
  - 「总览 → 初始化清单」：完成最后一项后返回总览自动收起清单并弹出轻提示；在「系统设置 → 常规设置」点击「重新显示引导」后可正常查看且不会立即自动关闭；
  - 全站 `Select` 下拉项文字严格左对齐、对勾位于右侧且选中项呈柔和粉高亮；
  - UPS 切换关机条件自动预选合理默认档位（不再留空），单盘「休眠设置」与 UPS 阈值均可一键选预设；选择「自定义」或回读非预设原生值时，正常展开无步进箭头的 `<NumberInput hideControls />` 并校验范围；
  - Docker 页「内置应用」与总览已部署应用入口：4 个内置应用均正确加载本地 `/apps/*` 官方图标并居于统一圆角微底框内，无外链网络请求、无裁剪变形、读屏不重复朗读；外部容器不显示图标；
  - 首次创建管理员与「修改密码」弹窗：提示「至少 8 位」，输入少于 8 位字符时提交按钮禁用且后端拒绝（400），符合字符范围的 8 位密码可创建与修改，汉字、空格和控制字符均拒绝；
  - 宽屏（1280 px）下物理磁盘、合并存储、共享目录、用户、UPS、定时开关机、常规设置均呈现双列等高卡片网格，同行外框底边与底栏操作/状态行严格齐平、留白舒展不拥挤，中英文长标签无溢出或按钮挤压；窄屏（375 px）自动回落单列；
  - 「电源管理 → 定时开关机」：「自动关机」卡片顶行左侧显示图标与标题、右侧显示状态与开关，与全站卡片头方向一致；
  - 全站含标题/子标签页面（375 px 与 1280 px）：位于页顶未滚动时 `.page-heading` 背景与底边完全透明、无悬浮贴片感；向下滚动后平滑浮现全宽通栏磨砂玻璃与底边线，内部标题与子标签仍与下方卡片严格对齐，滚回顶部后褪回透明；
  - 「存储管理 → 合并存储」：点击已有合并池的「解除合并」，确认弹窗正确展示各保留成员的挂载路径与实际容量（不再显示 `—`）；点击「＋ 新建合并」仍不会出现已有池成员。

## 隔离验收记录

- Debian 13 WSL 构建 `barenas_0.1.0~dev.36_amd64.deb`，SHA-256 为 `2d5671bde25faf76a9013723d99ae2eab68cacf6a92481248ff4d77ce34d3aef`。解包后核对二进制，构建脚本兼容逻辑扫描、TypeScript、Vite、gofmt、go vet、go test -race ./...、Prettier 均通过。日志见本地 `build/package36.log`、`build/verify36.log`。
- `tests/smoke.sh` 通过首次建号、修改密码、SMB 用户输入校验、清单收起和手动重开、滚动吸顶、合并成员容量与新建过滤、应用图标、预设与自定义输入、键鼠及双浏览器会话回归。新密码在浏览器和服务端校验，接口与请求单位不变。电源和 UPS 模拟策略脚本均通过。
- 本地 Chromium 使用模拟数据检查 8 个页面的中英文布局，375、1024 px 单列，1280 px 双列，共 48 组，无横向溢出及外部资源请求。定时开关机末行底边坐标相同。UPS 断电时长 45 秒、单盘休眠 35 分钟分别提交并刷新，均以自定义原值回显。日志见 `build/layout36final.log`、`build/save36.log`。
- `build/final36.log` 常规与减少动效的帧间隔 P95 分别为 17.3、17.2 ms（dev.35 为 17.7、17.4 ms），两次均无长任务或超过 25 ms 的帧。双客户端采样 CPU 0 tick、RSS 36528 页、回环 2779 字节（dev.35 分别为 1 tick、36457 页、2386 字节）。单次采样仅供对照。未增加轮询或设备查询。
- 未做 QEMU 全新安装、实体磁盘或 UPS 实机验收。图标来源与分发限制见 F6。
