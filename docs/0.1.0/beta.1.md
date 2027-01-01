# BareNAS 0.1.0-beta.1 开发与验证

2027-01-01 关闭 Alpha 开发阶段，进入 Beta 首个开发与打磨阶段，基线与已发布版本为 `0.1.0-alpha.6`。见[开发计划](plan.md)、[任务台账](ledger.md)、[Alpha.6 记录](alpha.6.md)和[实机清单](hardware.md)。本阶段聚焦稳定性收口、界面一致性与发布前打磨，不新增功能面。

---

## W50 自更新完成后自动重载与重连同步修复

**问题现象与根因**　实机从 `0.1.0-alpha.5` 网页自更新至 `0.1.0-alpha.6` 后，服务已升级并重启成功（徽章已变为 `0.1.0-alpha.6`），但浏览器未自动刷新，仍停留在旧版前端代码且「关于」继续显示 `发现新版本 0.1.0-alpha.6`。

排查确认两条链路叠加导致：
1. [packaging/debian/postinst](../../packaging/debian/postinst) 升级时先 `systemctl try-restart barenas-helper.socket`、再 `deb-systemd-invoke restart barenas.service`。`barenas-helper` 连接先断开导致 [internal/api/update.go](../../internal/api/update.go) 返回 **HTTP 503** 并推送 `task.Error`；[web/src/Update.tsx](../../web/src/Update.tsx) 收到 503（`Failure`）和错误事件后立即将 `pending` 清空，随后新服务启动、SSE 重连推送新版本号时 `if (!pending) return` 直接退出，未触发 `location.reload()`。
2. [web/src/main.tsx](../../web/src/main.tsx) 的 `events.onopen` 在 SSE 重连后刷新了 `overview` 和 `components`，但未失效 `["update"]` 查询缓存，导致未刷新时「关于」残留旧的更新提示。

**定稿方案**
1. **按服务端版本号变化自动重载**（[web/src/Update.tsx](../../web/src/Update.tsx) 或 [web/src/main.tsx](../../web/src/main.tsx)）：
   - 用 `useRef` 记录当前前端页面首次收到的 `overview.version`；后续只要 SSE 推送的 `version` 非空且与初始版本不一致，立即执行 `location.reload()`。
   - 该机制不依赖 `pending` 状态，能同时覆盖网页自更新期间 503、断网重连、其他标签页或本机 CLI / APT 升级后的前端自动同步。
2. **自更新 503 容错不误报**（[web/src/Update.tsx](../../web/src/Update.tsx)）：
   - 确认无法连接助手时返回 502 并立即提示。提交后结果未知时返回 503，后端不广播错误或成功。`POST /api/v1/update/apply` 捕获 `Failure` 且状态码为 `503` 时，视为服务正在重启，不弹出错误提示也不清空 `pending`，继续等待 SSE 重连核对结果（仍受超时保护与 `/run/barenas-update.json` 失败回读约束）。
3. **重连刷新更新缓存**（[web/src/main.tsx](../../web/src/main.tsx)）：
   - `events.onopen` 补充 `queries.invalidateQueries({ queryKey: ["update"] })`，消除重连后「发现新版本」陈旧缓存。
4. **调整维护脚本重启顺序**（[packaging/debian/postinst](../../packaging/debian/postinst)）：
   - 将 `deb-systemd-invoke restart barenas.service` 置于 `systemctl try-restart barenas-helper.socket` 之前，使主服务先平滑关闭 HTTP 连接而非先触发 helper 503；此为永久正确的重启顺序（非临时兼容），同时确保 `alpha.6 → beta.1` 升级时旧前端也能正常自动重载。

---

## W51 文件管理界面对齐与全站四档按钮视觉统一

**问题现象与全站审计**　Alpha.6 实机对照定稿预览并全量扫描 `web/src/` 中所有 `<Button>` 后，发现以下偏差：
1. **「文件管理 → 文件共享」**（[web/src/Shares.tsx](../../web/src/Shares.tsx)）：
   - 沿用了 `<ServiceHeader />`，把 Samba 状态徽章与开关挂到了「文件管理」一级页头右上角，既未标明服务名，也容易误解为整个文件管理页开关；
   - `＋ 新建共享` 与 `＋ 新建用户` 同时使用实心 `filled` 主按钮，同页出现两个刺眼粉块；
   - `共享目录`、`共享用户` 分区标题缺少左侧线性图标。
2. **「文件管理 → 文件浏览」**（[web/src/Browse.tsx](../../web/src/Browse.tsx)）：
   - `新建文件夹` 使用了 `variant="light"`，且勾选文件后 `复制` 与 `移动` 同时变为 `variant="filled"`。
3. **「Docker」内置应用卡片**（[web/src/Docker.tsx](../../web/src/Docker.tsx)）：
   - `打开 ↗` 按钮未传 `variant`，Mantine 默认为 `filled`，导致 4 张卡片同时亮起 4 块大实心粉底。
4. **全站卡片危险入口与状态化按钮不统一**（[web/src/Storage.tsx](../../web/src/Storage.tsx)、[web/src/Shares.tsx](../../web/src/Shares.tsx)、[web/src/theme.ts](../../web/src/theme.ts)）：
   - `解除合并`、`解除共享`、`移除` 与空白盘 `格式化` 使用带红底块的 `light`，反而比右侧常规 `编辑`、`修改密码`、`卸载` 更抢眼；
   - 物理磁盘底栏的 `统一权限`、`卸载` 未传 `color` 继承了 `primaryColor: "rose"`，而 Mantine 暗色模式 `subtle` 默认取 `rose[2]`（`#fbdff3`，近乎纯白），导致已开启的 `休眠 30 分钟` 与常规中性按钮颜色完全一致、失去激活态区分。

**定稿方案**（同步更新至[设计规范](../design.md#文案与层级)）
按「**打开入口 / 多卡主操作 / 引导下一步用 `light`；立刻提交 / 确认执行 / 唯一阻塞引导用 `filled`；次要工具用 `default`；卡片内行操作用 `subtle`**」统一全站按钮：
1. **「文件共享」标签页对齐预览**（[web/src/Shares.tsx](../../web/src/Shares.tsx)）：
   - 移除 `<ServiceHeader />`，在「文件共享」标签页顶部渲染独立的 `Samba 服务` 行卡片（左侧 `Samba 服务` + 状态徽章，右侧开关），不占用「文件管理」一级页头；
   - 为 `共享目录`、`共享用户` 分区标题补齐左侧线性图标（`IconFolderShare`、`IconUser`）；
   - `＋ 新建共享` 改为 `variant={needUser ? "default" : "light"}`，`＋ 新建用户` 改为 `variant={needUser ? "light" : "default"}`（常态仅主新建亮柔和粉底，缺用户时切换引导先建用户）。
2. **「文件浏览」「合并存储」「Docker」入口统一为 `light` / `default`**（[web/src/Browse.tsx](../../web/src/Browse.tsx)、[web/src/Storage.tsx](../../web/src/Storage.tsx)、[web/src/Docker.tsx](../../web/src/Docker.tsx)）：
   - `＋ 新建合并` 与 Docker 内置应用卡 `打开 ↗` 改为 `variant="light"`；
   - `文件浏览` 工具栏中 `新建文件夹` 与 `复制` 统一为 `variant="default"`，仅勾选后 `移动` 亮起 `variant="light"`（真正的 `filled` 留给吸底栏 `移动到此处` 与确认弹窗 `确认开始`）。
3. **全站卡片内操作统一三态 `subtle`**（[web/src/theme.ts](../../web/src/theme.ts)、[web/src/Storage.tsx](../../web/src/Storage.tsx)、[web/src/Shares.tsx](../../web/src/Shares.tsx)）：
   - 卡片内移除/危险入口（可用态 `格式化`、`解除合并`、`解除共享`、`移除`）统一为 `variant="subtle" color="red"`（无底框柔和红字 + 图标，悬停出现淡红底；实心红底 `filled` 只留给最终确认弹窗）；
   - 在 [web/src/theme.ts](../../web/src/theme.ts) 的 `variantColorResolver` 中区分 `subtle` 语义：显式 `color="rose"`（如开启态 `休眠 30 分钟`）亮柔和主色 `#f5c2e7`（`rose[5]`），未显式设色或 `color="gray"` 的常规 `subtle` 按钮（`编辑`、`修改密码`、`卸载`、`统一权限`、`SMART`、`休眠设置` 未开启态）统一显示中性灰白，确保已开启策略一眼可辨且不抢焦点。
4. **「文件浏览」卷类型徽章分色与顶栏传输浮层进度条**（[web/src/Browse.tsx](../../web/src/Browse.tsx)、[web/src/Task.tsx](../../web/src/Task.tsx)）：
   - 「存储空间」根视图卡片的卷类型 `<Badge>` 按语义分色：`合并` 用 `color="blue"`、`独立` 用 `color="green"`、`合并成员` 用 `color="gray"`，一眼区分合并池与底层成员盘；
   - 顶栏活跃任务浮层对具备真实百分比的文件传输任务补齐 `<Progress size="sm" />` 进度条（顶行左动作、右等宽百分比，中行进度条，下行次要色速率），未知进度任务不画假条；浮层内 `取消任务` 按钮统一为 `variant="subtle" color="red"`。
5. **移动端（375 px）物理磁盘卡片换行收口**（[web/src/Storage.tsx](../../web/src/Storage.tsx)、[web/src/style.css](../../web/src/style.css)）：
   - 将右侧常规操作按钮（`统一权限`、`休眠 N 分钟`/`休眠设置`、`卸载`/`挂载`）包入独立内层常规组（`justify-content: flex-start` 自然左对齐折行），外层 `.disk-foot` 采用 `flex-wrap: wrap-reverse` 与 `justify-content: space-between`——宽屏及 2 按钮卡片保持单行「左危险、右常规」；窄屏 4 按钮放不下时自动变为「常规操作组在上、危险操作 `格式化` 沉底独立于左下」，保留物理隔离且消除中间空洞与右对齐阶梯；
   - 窄屏下将设备路径（如 `/dev/sda`）与温度、容量合并于同一副行（左路径、右温度容量），从 3 行阶梯收敛为整齐的 2 行。

---

## W52 合并「定时开关机」与「网络唤醒」为「电源策略」标签

**背景与目标**　「网络唤醒（WOL）」在多数家用 NAS 上仅含 1–2 个网卡开关，单独占一标签页显空旷；且语义上与「定时唤醒（RTC）」同属唤醒能力。将其与「定时开关机」合并，可让「电源管理」与「存储管理」「文件管理」一样收敛为对称的 **2 个标签页**。

**定稿方案**
1. **标签与路由收敛**（[web/src/main.tsx](../../web/src/main.tsx)、[web/src/Power.tsx](../../web/src/Power.tsx)、[web/src/en.ts](../../web/src/en.ts)）：
   - 「电源管理」顶部标签由 3 个（`UPS` / `定时开关机` / `网络唤醒`）收敛为 **2 个**：`UPS`（`UPS`）与 **`电源策略`**（`Power Policy`），4 字与全站其他标签对齐；
   - 永久链接 `#power/wol` 进入 `电源策略` 标签并聚焦网络唤醒卡片；系统日志中的 `定时开关机` 日志来源保持不变。
2. **双列互补布局与统一底部操作栏**（[web/src/Power.tsx](../../web/src/Power.tsx)）：
   - 宽屏（`lg` 及以上）采用左关机、右唤醒的双列不对称堆叠：左列放「自动关机」卡片，右列纵向 `<Stack>` 上放「定时唤醒（RTC）」、下放「网络唤醒（WOL）」，两列视觉高度均衡；窄屏按「自动关机 → 定时唤醒 → 网络唤醒」单列纵排；
   - 复用 `GET/POST /api/v1/power`，新增 `PolicyRevision` 校验计划、临时开关、网卡及原生配置，原 `Revision` 只校验硬盘休眠，将「自动关机 / 定时唤醒」与「网络唤醒」草稿合并至同一个页底吸底浮动操作栏（`复位` / `应用`），修改任意一项统一提示并一次提交，避免同页多操作栏冲突。助手持有同一把锁，整批预检、顺序写入和逐项核验。部分失败时返回已完成项数，界面列明已应用项和失败原因，重读状态，不撤销先前生效项；
   - 未安装 `ethtool` 时，「网络唤醒」卡片右上角的「检测网络唤醒」按钮按 W51 四档规范使用 `variant="light"`（柔和粉底），不再以实心 `filled` 抢占整页焦点。

---

## W53 总览分区卡片化、挂载卷自然高度与多 IPv6 折叠

**背景与问题**　实机总览页存在三处视觉瑕疵：
1. 「应用列表」以裸分区标题加 4 张独立卡片悬浮于中间，与下方同为 `16px` 间距、无分区标题的「网络」「挂载卷」卡片视觉混在一起；
2. 底部双列 `.details`（[web/src/style.css](../../web/src/style.css)）漏加 `align-items: start`，导致单条 `/srv/media` 的「挂载卷」卡片被左侧较高的「网络」卡片强行拉伸出大面积空底，且单行左右拼接的容量条偏单薄；
3. 双栈环境下单个网口常有 4 条以上 IPv6 地址（SLAAC/ULA/GUA），全部展开会把「网络」卡片撑成首页最重的一块。

**定稿方案**
1. **「应用列表」收进通栏容器卡片**（[web/src/Docker.tsx](../../web/src/Docker.tsx)、[web/src/style.css](../../web/src/style.css)）：
   - 将总览中的「应用列表」整体包入一张通栏 `Paper` 卡片（顶行左 `应用列表` 标题、右 `Docker →` 按钮，卡片内 4 列展示浅凹槽内置应用入口），保留靠上高频点击位置，同时与下方「网络」「挂载卷」卡片形成清晰边界；无已部署应用时仍整体隐藏。
2. **「挂载卷」自然高度与两行通栏排版**（[web/src/main.tsx](../../web/src/main.tsx)、[web/src/style.css](../../web/src/style.css)）：
   - `.details` 补齐 `align-items: start`，与全站自然高度规范一致；
   - 每条挂载卷改为上下两行（上行左 `/srv/... →` 路径链接、右已用容量与百分比，下行通栏容量进度条），与顶部 `CPU / 内存 / 系统盘` 视觉语言一致。
3. **「网络接口」紧凑行距与多 IPv6 按需折叠**（[web/src/Interfaces.tsx](../../web/src/Interfaces.tsx)、[web/src/en.ts](../../web/src/en.ts)）：
   - 收紧接口与地址列表行距，IP 地址采用等宽紧凑排版，未连接接口省略多余的 `—` 占位行；
   - 复用「系统组件 → 查看软件包」同款文字按钮与 Tabler 线性方向箭头（`IconChevronDown` / `IconChevronUp`，无三角折叠、带 `aria-expanded`）：IPv4 始终直接展示；当网口同时存在 IPv4 且 IPv6 数量 `> 1` 时默认收起为一行 `查看 IPv6（N 个）`（展开后切换为 `收起 IPv6（N 个）` 并保留逐条复制按钮）；仅 1 条 IPv6 或纯 IPv6 接口直接展示首条（纯 IPv6 多条时收起其余条），避免接口显示为空。

---

## W54 分步退出测试版兼容代码（Beta.1 清旧账，0.1.0 正式版零兼容）

**发布节奏与边界**　`0.1.0-beta.1` 是最后一个测试版；下一版本 `0.1.0` 正式版发布后将从 GitHub Releases 删除全部历史测试版，以 `0.1.0` 作为首个公开发行版，**正式版完全不保留任何历史测试版升级或迁移兼容代码**。

**分步退出方案**（对应[正式版前兼容清理清单](ledger.md#正式版前兼容清理清单)）
1. **阶段一：`0.1.0-beta.1` 立即退出（清理 W28、W33、W43 共 3 组，移除约 90% 历史兼容代码）**：
   - **W28（Alpha.1 容器身份兼容）**：移除 [internal/docker/redeploy.go](../../internal/docker/redeploy.go) 中对无显式 `user`/`PUID` 的 Alpha.1 OpenList、qBittorrent 识别及 [internal/docker/compose_test.go](../../internal/docker/compose_test.go) 对应样例，保留拒绝未知身份测试。
   - **W33（Alpha.1/2 桥接迁移兼容）**：移除 [internal/docker/redeploy.go](../../internal/docker/redeploy.go) 中的 `Bridge` 字段、`bridgePorts` 映射与桥接切换识别，移除 [web/src/Docker.tsx](../../web/src/Docker.tsx) 与 [web/src/en.ts](../../web/src/en.ts) 中对应校验、旧端口链接与切换提示，同步清理 [internal/docker/compose_test.go](../../internal/docker/compose_test.go)、[tests/docker_errors.py](../../tests/docker_errors.py)、[tests/smoke.cjs](../../tests/smoke.cjs) 中的旧桥接样例。保留 Dockge/OpenList 原生桥接、Host 监听核验、手动重试与常规回滚。
   - **W43（Alpha.3 Samba 与策略单元升级兼容）**：移除 [internal/samba/config.go](../../internal/samba/config.go) 对无 Keepalive 段 Alpha.3 受管共享的宽松回退及 [internal/samba/config_test.go](../../internal/samba/config_test.go) 升级样例（要求无外部 `socket options` 时必须含受管 Keepalive 段）；移除 [packaging/debian/postinst](../../packaging/debian/postinst) 中为 Alpha.3 策略单元注入 `SyslogIdentifier` 的 `awk/sed` 升级脚本及 [tests/debian.py](../../tests/debian.py) 对应迁移用例（保留新建单元的 `SyslogIdentifier` 与外部自定义单元保护）。
2. **阶段一暂留（仅此 1 组，严控零新增）**：
   - **`PRE_RELEASE_COMPAT W47`**（[internal/docker/redeploy.go](../../internal/docker/redeploy.go)、[internal/docker/compose_test.go](../../internal/docker/compose_test.go)、[tests/debian.py](../../tests/debian.py)）：保留对 Alpha.5 及更早无 `TZ` / qBittorrent 无 `stop_grace_period: 30s` 模板的识别，供最后一个测试版 `beta.1` 完成存量容器的网页一键重部署迁移。
   - 本版本 W50–W55 **零新增 `PRE_RELEASE_COMPAT`**（`#power/wol` 走通用未知标签回退，`postinst` 重启顺序属永久修正，`beta.1 → 0.1.0` 经既有版本比较逻辑自然升级）。
3. **阶段二：`0.1.0` 正式版发布前彻底清零**：
   - 移除最后一组 `PRE_RELEASE_COMPAT W47` 及其迁移测试；
   - 人工复核全仓库确认不存在任何未标记的旧测试版升级/双读/回退逻辑，执行 `sh tests/compat.sh` 与 `sh packaging/debian/check-compat.sh 0.1.0` 通过零残留门禁；
   - 正式版发布后清理 GitHub Releases 中的全部测试版，后续以 `0.1.0` 为唯一初版基线。

---

## W55 前后端性能审计优化与安装包体积瘦身

**审计结论与定稿方案**
1. **静态资源缓存策略**（[internal/api/server.go](../../internal/api/server.go)）：
   - 仅对 `/api/v1/*` 与 `index.html` 保留 `Cache-Control: no-store`；
   - 对 Vite 内容哈希产物 `/assets/` 设置 `Cache-Control: public, max-age=31536000, immutable`，对 `/apps/` 与 `/barenas.svg` 设置 `Cache-Control: public, max-age=86400`，消除刷新时重复传输 ~1.1 MB 静态资源。
2. **后端采样按需暂停与路径缓存**（[internal/api/server.go](../../internal/api/server.go)、[internal/monitor/monitor.go](../../internal/monitor/monitor.go)）：
   - 启动时缓存 `/etc/debian_version` 与 CPU `hwmon` 温度传感器路径（`temp*_input` 列表），消除每 2 秒重复 `filepath.Glob("/sys/class/hwmon/hwmon*/name")`；
   - 按活跃 SSE 连接数管理 2 秒定时采样：**0 客户端连接时暂停周期采样**，首个 SSE 建立时恢复周期采样，`GET /overview` 仅按需获取最新快照，两秒内复用；
   - 采样完成后预编码一次 JSON 字节切片供多 SSE 连接共享广播，消除重复 `json.Marshal`。
3. **前端按需样式与 Docker 页懒加载**（[web/src/main.tsx](../../web/src/main.tsx)、[web/src/Docker.tsx](../../web/src/Docker.tsx)）：
   - 将全量 `@mantine/core/styles.css`（285.8 KB）替换为基础样式、默认变量、全局样式与实际使用的 Mantine 组件及其依赖样式文件，大幅缩减 CSS 体积；
   - 将总览使用的轻量内置应用入口卡片从 [web/src/Docker.tsx](../../web/src/Docker.tsx) 拆出，使完整 `Docker` 管理页与其他一级页面一致走 `lazy()` 按需加载。
4. **安装包（`.deb`）体积瘦身**（[packaging/debian/build.sh](../../packaging/debian/build.sh)、[web/public/apps/peerbanhelper.png](../../web/public/apps/peerbanhelper.png)）：
   - [packaging/debian/build.sh](../../packaging/debian/build.sh) 中 `barenas` 与 `barenas-helper` 的 `go build` 补充 `-ldflags="-s -w"` 剥离 DWARF 调试符号（保留 Go 运行时堆栈跟踪）；
   - 将 [web/public/apps/peerbanhelper.png](../../web/public/apps/peerbanhelper.png) 从 82.1 KB 缩放压缩为 `64×64`（2x 高清）无损 PNG（初估 3 KB，实测 9.6 KB）；
   - `dpkg-deb` 显式使用 `-Zxz -z9` 压缩（不引入 UPX 壳或额外运行时依赖）。

---

## 验收目标

- **构建与静态检查**：通过 `gofmt`、`go vet`、`go test -race ./...`、`Prettier`、`tsc --noEmit`、`vite build` 与 `.deb` 打包。
- **W50（A6、A11）**：
  - 浏览器自动化或隔离升级测试验证：服务端版本号变化后前端自动 `location.reload()`；`update/apply` 遭遇 `503` 时不闪现错误也不阻断重载；SSE 重连后「关于」立即同步最新更新状态。
- **W51（A7）**：
  - 375 / 1280 px 中英文核验「文件管理 → 文件共享」：Samba 服务行位于标签页内顶部且页头右上角无孤立开关、分区标题带图标、`＋ 新建共享`（`light`）与 `＋ 新建用户`（`default`，`needUser` 时互换）层级清晰；
  - 核验「文件管理 → 文件浏览」：目录工具栏中 `新建文件夹` 与 `复制` 为 `default`，仅勾选后 `移动` 亮起 `light`，吸底栏与确认弹窗提交为 `filled`；
  - 核验「存储管理」（物理磁盘 + 合并存储）、「文件共享」与「Docker」：Docker `打开` 与 `＋ 新建合并` 为柔和 `light`；全站卡片危险入口（`格式化`、`解除合并`、`解除共享`、`移除`）统一为无底框红字 `subtle`；物理磁盘已开启的 `休眠 N 分钟` 清晰亮起柔和粉色 `#f5c2e7` 且与中性灰白的 `统一权限`、`卸载`、`休眠设置` 明确区分；
  - 核验「文件浏览」存储空间卷类型徽章分色（`合并` 蓝、`独立` 绿、`合并成员` 灰）及顶栏传输浮层进度条与无底红字 `取消任务` 按钮；
  - 375 px 移动端专项视觉验收：逐页核查物理磁盘（窄屏 4 按钮「常规组在上、格式化沉底隔离」与 2 按钮单行、2 行收紧顶行）、合并存储、文件管理、Docker、电源管理与总览的换行、对齐与触控间距，确认无梯形折行或悬空留白。
- **W52（A7、A10）**：
  - 375 / 1280 px 中英文核验「电源管理」仅含 `UPS` 与 `电源策略`（`Power Policy`）两标签，宽屏为左「自动关机」、右「定时唤醒（RTC）+ 网络唤醒（WOL）」双列堆叠，窄屏单列纵排；
  - 验证同时修改自动关机/RTC 与 WOL 开关时共用单一底部「复位 / 应用」栏并一次提交生效；未装 `ethtool` 时「检测网络唤醒」按钮为 `light` 样式；访问旧地址 `#power/wol` 正常落入 `电源策略` 标签。
- **W53（A7）**：
  - 375 / 1280 px 中英文核验总览页：「应用列表」收于通栏卡片内并与下方「网络 / 挂载卷」边界分明；「挂载卷」保持自然高度不拉空底且采用两行通栏容量条；多 IPv6 网口默认展示 IPv4 与 `查看 IPv6（N 个）` 线性箭头按钮，点击原位展开/收起并可复制全部地址（纯 IPv6 与单 IPv6 边界场景正常显示）。
- **W54（分步清理与回归）**：
  - Beta.1 构建执行 `sh packaging/debian/check-compat.sh 0.1.0-beta.1`，确认仅剩 `PRE_RELEASE_COMPAT W47` 一组告警，W28/W33/W43 零残留；
  - Debian 13 隔离机复测全新安装、原生 Docker/Samba/策略配置接管、未知外部配置拒写，以及 `alpha.6 → beta.1` 升级；
  - `0.1.0` 正式版发版前移除 W47 并执行 `sh tests/compat.sh` 与 `sh packaging/debian/check-compat.sh 0.1.0`，零告警、零阻断通过后方可发布。
- **W55（性能与体积基准对照）**：
  - 记录 Alpha.6 → Beta.1 的 `.deb` 体积、`barenas` / `barenas-helper` 二进制体积、前端 `dist` 总体积及 CSS 体积对照；
  - 核验静态资源 `Cache-Control` 响应头（`/assets/*` `immutable`、`/api/v1/*` 与 `index.html` `no-store`）、0 客户端时后端 CPU 采样停止与连接后即时恢复，并按[性能审计](plan.md#性能审计)记录帧耗时、CPU ticks、RSS 与回环字节对照；全量浏览器截图核验 Mantine 按需 CSS 无样式缺失。

## 候选包验收

发布包另见[实机复验和正式版前待修复项](hardware.md#beta1-发布版实机复验)。

2027-01-01 在 WSL Debian 隔离回环网络、Chromium 和 Debian 13 KVM 临时虚拟盘验证 amd64 包。SHA-256 为 `07d28bd9d920c95d4b46fb8cec004c13cd1e7e7d88a6b814b77bdfaa97cbd252`。未接触真实 NAS，虚拟机电源测试不代表物理主板唤醒或真实 UPS 断电验证。

- **检查**　`gofmt`、`go vet ./...`、`go test -race ./...`、Prettier、TypeScript、Vite、deb 打包、Compose 四预设校验、兼容门禁、安装摘要、自动关机和 UPS 策略脚本均通过。
- **W50**　[升级用例](../../tests/update.cjs)从已发布的 Alpha.6 通过网页安装候选包，验证主页面自动导航、版本、登录和预览通道保留。[浏览器回归](../../tests/smoke.cjs)覆盖助手未连接、503 结果未知、重连刷新和外部升级。
- **W51、W53**　[文件管理](../../tests/files.cjs)和[视觉回归](../../tests/visual.cjs)覆盖中英文 375 / 1280 px。人工对照六页截图与设计规范，核对共享服务行、四档按钮、磁盘休眠高亮、卷徽章、任务进度、应用卡和挂载卷高度。多 IPv6 可展开、复制与收起，单地址和纯 IPv6 均保留可见地址。稀有状态使用测试响应。
- **W52**　双语宽窄屏检查两标签、键盘直达、鼠标、复位与共用提交栏。修正 375 px 星期日落单后复核七列。浏览器模拟同时修改定时策略和 WOL，断言单请求和部分失败反馈。Debian 虚拟机另以测试脚本模拟 ethtool 网卡能力，通过真实助手和 systemd 一并应用自动关机、保持开机及 WOL。外部编辑 WOL 单元后，旧版本整批拒写，重读后提交验证仅前项生效、接口返回已应用 1 项、外部单元内容不变。另验证配置重读、过期版本与外部文件拒写、时区、睡眠、RTC 唤醒、重启及关机。未测试物理网卡魔术包唤醒。
- **W54**　全新安装及升级均验证，Samba 双会话读写、四个 Docker 预设、原生配置重新发现及未知配置拒写通过。兼容扫描仅 W47 三处，正式版前仍须移除并复测。
- **W55**　首页与 API 返回 `no-store`，哈希资源缓存一年并带 `immutable`，固定图标缓存一天。单测核对末个订阅断开后停止定时器、重新连接即时更新及共享快照。Docker 独立加载，截图核对按需 CSS。PeerBanHelper 图标由 82,129 B 缩至 64×64、9,615 B，保留全色及透明通道，高于初估 3 KB。

### 移动端磁盘卡片复验

[浏览器回归](../../tests/visual.cjs)覆盖中英文 375 / 1280 px，使用长型号、35 °C 及两种操作数量。375 px 下型号独占首行，路径与温度、容量同排。四按钮卡片的常规操作左对齐自然换行，格式化在左下独占一行。双按钮卡片和 1280 px 四按钮卡片均左右分列、保持单行。自动核对按钮边界、窄屏底栏触控高度至少 36 px、SMART 文本无裁切。逐页检查总览、物理磁盘、合并存储、文件浏览与共享、Docker 和电源策略截图。

### 硬盘休眠首次启用

Debian 13 的 hd-idle 1.21 默认 `START_HD_IDLE=false`。进程退出后 systemd 仍会重试，刚安装就启用可能触发 `start-limit-hit`。只检查 `is-failed` 会漏掉重试中的状态。

安装及查看状态不操作服务。配置禁用时不按进程短暂运行推断 10 分钟休眠。仅在用户启用休眠、原配置为 `START_HD_IDLE=false` 且服务仍开机自启时，停止 hd-idle 的重试并清除该服务的失败计数。手动关闭后 systemd 可能已卸载该单元，重新启用时跳过这两步。准备失败不写新配置，后续沿用原有启用、核验及失败回滚流程。未改软件包单元和 systemd 限制，未增加等待或自动重试。

[浏览器测试](../../tests/ups.cjs)与[虚拟机回归](../../tests/debian.py)在 Beta.1 新装和 Alpha.6 升级两轮均通过。安装后未启用休眠，随即逐盘设置 30 分钟并核对运行状态，双盘修改为 15 分钟、关闭、重新设为 30 分钟均通过。卸载 BareNAS 并重启后，hd-idle 仍运行，两个 1800 秒设置均保留。验证的是服务和配置，未测物理硬盘停转。

两轮均通过电源策略双会话冲突、虚拟 RTC 闹钟回滚、NUT 模拟断电和恢复、重启后独立保护与 FSD。系统日志并发、脱敏、300 行上限、滚动与取消订阅通过，常规及减少动效下帧间隔 P95 为 16.7–16.8 ms，未出现超过 25 ms 的帧。

### 性能对照

| 同机本地构建，单位 B | Alpha.6 | Beta.1 |
| --- | ---: | ---: |
| amd64 deb | 11,918,188 | 3,660,956 |
| barenas | 13,039,816 | 8,990,880 |
| barenas-helper | 11,383,632 | 7,704,736 |
| Web dist | 1,128,280 | 915,513 |
| CSS | 285,811 | 142,577 |

性能采样在修正 hd-idle 初始状态前执行，采样与页面代码相同。Chromium 以 60 Hz 为参考，20 次切换的输入至下一帧 P95，常规动效 21.8 → 23.0 ms，减少动效 19.0 → 22.1 ms。两组均超过单帧预算，未见超过 25 ms 的样本或长任务。Layout / Paint 次数分别从 35 / 138 到 35 / 139、35 / 61 到 43 / 82。256 Kibit/s 双客户端共享采样通过。短测结果不表明帧耗时有改善。

同机各测 0 / 1 / 2 个 SSE 客户端各 4.2 秒，CPU ticks 为 0 / 0 / 0 → 0 / 0 / 1，RSS（4 KiB 页）为 19054 / 19118 / 19150 → 19127 / 19191 / 19191，回环接收字节为 0 / 1087 / 2178 → 0 / 1086 / 2174。50 次总览 GET 中位 / P95 为 0.396 / 0.518 → 0.381 / 0.439 ms。另各断开重连 20,000 次，每 2,000 次观察文件描述符均回落到 9，Beta.1 从第 8,000 次起 RSS 维持在 3698–3829 页，结束时 Alpha.6 / Beta.1 为 3583 / 3822 页。
