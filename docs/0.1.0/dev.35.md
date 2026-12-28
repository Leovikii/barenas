# BareNAS 0.1.0-dev.35 统一视觉质感升级、前置引导与交互边界修复

W20 · 已通过开发版隔离验收。基线为 [dev.34](dev.34.md)。本文档记录 `dev.34` 审计与视觉评审后定稿的 9 项优化（F1–F9），涵盖共享名预填顺序、主题柔和色阶与 `Chip` 对比度、全站前置直达引导、初始化清单自动识别、新建合并成员泄漏与重名校验、子标签吸顶与层叠修复、UPS 卡片分层及全站统一材质层次语言升级。

---

## 一、新建共享填写非 ASCII/空格子目录后切换存储空间，自动预填未跟随更新（F1）

- **位置**：[web/src/Shares.tsx](../../web/src/Shares.tsx#L73-L79)（`suggestedName` 函数）
- **现状**：当子目录末段不符合共享名正则（例如中文 `备份` 或带空格 `TV Show`）时，`suggestedName` 先检查旧的 `validShareName(share.name)`，再回退到当前 `share.path` 的根目录名。若用户先选 `/srv/media`、填子目录 `备份`（共享名保持 `media`），随后未手改共享名直接切换存储空间到 `/srv/archive`，自动预填仍停留在旧空间名 `media` 而非更新为 `archive`。
- **方案**：调换回退优先级——子目录末段不合法时，优先回退到当前 `share.path` 的根目录名，最后再兜底旧的 `share.name`：
  ```ts
  function suggestedName(share: Share) {
    const candidate = fullPath(share).split("/").at(-1) ?? "";
    if (validShareName(candidate)) return candidate;
    const root = share.path.split("/").at(-1) ?? "";
    if (validShareName(root)) return root;
    return validShareName(share.name) ? share.name : "";
  }
  ```

---

## 二、主题 `light` 变体色阶与 `Chip` 选中态对比度修复（F2）

核对 [web/src/theme.ts](../../web/src/theme.ts#L7-L75) 与实机截图，定位到两处「设计与实际渲染不符」的主题级问题：

1. **`Badge` 与 `Alert`（及 `light` 变体）渲染成沉重暗实底块**：
   - **根因**：`statusColor` 仅替换了色阶 `[2]` 与 `[5]`，未覆盖 Mantine 暗色模式下 `light` 变体实际使用的底色/文字色阶，且未定义 Catppuccin `gray` 阶。结果导致：
     - `Badge` 渲染成偏暗实底 + 刺眼白字，尤其是 `color="gray"`（「休眠中」「空闲 N 分钟休眠」「未挂载」）在 `#252538` 卡片上变成比背景还深的黑底白字砖块；
     - `Alert color="yellow"` 渲染成浑浊深棕橙实底块而非柔和 Catppuccin 黄色提示。
   - **方案**：在 [web/src/theme.ts](../../web/src/theme.ts) 通过 Mantine 官方 `variantColorResolver`（或完整色阶定义）统一校准暗色模式下的 `light` 变体，一处修复全站 `Badge`、`Alert` 与 `Button variant="light"`：
     - `blue` / `green` / `yellow` / `red` / `rose`：低透明柔和彩底（约 `14%–16%`）+ 对应 Catppuccin Mocha 亮色字（`#89B4FA` / `#A6E3A1` / `#F9E2AF` / `#F38BA8` / `#F5C2E7`）；
     - `gray`：柔和浅灰底（`rgba(166, 173, 200, 0.14)`）+ `#BAC2DE` 字，彻底消除黑底白字。
2. **`Chip` 选中态浅粉底配白字低对比度**（[web/src/Power.tsx](../../web/src/Power.tsx) 唤醒重复星期）：
   - **现状**：选中星期 `Chip` 渲染为浅粉 `#F5C2E7` 实底配白色文字与白色勾选图标，不符合 [design.md](../../docs/design.md#catppuccin-mocha--pink)「粉色实底用 Crust 前景」规范，文字辨识度偏低。
   - **方案**：在 `theme.ts` 确保 `Chip` 选中为粉色实底时文字与勾选图标使用 Crust `#11111B`（或统一采用 `variant="light"` 柔和粉底 + `#F5C2E7` 粉字）。

---

## 三、全站前置条件空态与弹窗直达引导（F3）

遵循 [design.md](../../docs/design.md#文案与层级) 的状态驱动引导规范（用可点击的直达按钮替代静态教学文本，且严格禁止弹窗嵌套），为共用 `EmptyState`（[web/src/feedback.tsx](../../web/src/feedback.tsx#L71)）补充可选 `action?: ReactNode` 属性，全站排查并升级 4 处仅用纯文本提示前置条件的场景：

1. **文件共享 → 共享目录（缺共享用户）**（[web/src/Shares.tsx](../../web/src/Shares.tsx#L321-L324)、[L458](../../web/src/Shares.tsx#L458)）：
   - **空态前置引导**：当存在可用存储卷且 `!s.shares.length && !s.users.length` 时，空态下直接提供 **`[前往创建用户 →]`**（`variant="filled"`，切至 `#shares/users`），右上角 `＋ 新建共享` 暂退为 `variant="light"`（仍允许直接建访客只读共享）；建好至少 1 个用户后空态引导自动消失、`＋ 新建共享` 恢复为 `filled`。
   - **新建共享弹窗内引导**：当 `!s.users.length` 时，将纯文本「请先创建用户或启用访客只读」替换为紧凑引导行（左 `尚未创建共享用户` ｜ 右 **`[前往创建用户 →]`** `variant="light" size="xs"`），未修改时直接关闭，已修改时在原弹窗内确认放弃，再切至 `#shares/users`（零弹窗嵌套），下方「访客只读」开关保持直接可用。
2. **文件共享 → 共享目录（无已挂载数据卷）**（[web/src/Shares.tsx](../../web/src/Shares.tsx#L457)）：
   - 当 `!s.targets.length` 时，空态下附带 **`[前往物理磁盘 →]`**（`variant="filled"`，跳转 `#storage/disks`）。
3. **存储管理 → 合并存储（已挂载独立卷不足 2 个）**（[web/src/Storage.tsx](../../web/src/Storage.tsx#L775-L780)）：
   - 当 `!pools.length && single.length < 2` 时，空态下附带 **`[前往物理磁盘 →]`**（`variant="filled"`，跳转 `#storage/disks`）。
4. **Docker → qBittorrent 部署弹窗（无已挂载数据盘）**（[web/src/Docker.tsx](../../web/src/Docker.tsx#L476)）：
   - 当 `!paths.length` 时，在下载目录选择器下方展示紧凑引导行（左 `尚未挂载数据盘` ｜ 右 **`[前往物理磁盘 →]`** `variant="light" size="xs"`），点击关闭弹窗并跳转 `#storage/disks`（零弹窗嵌套）。

*(注：需将 `navigate` 透传至 `Shares` 与 `Docker` 组件；其余如 Docker「请在页顶开启 Docker」同页顶已有总开关，无需额外跳转按钮。)*

---

## 四、总览初始化清单真实状态自动识别（F4）

- **位置**：[internal/monitor/services.go](../../internal/monitor/services.go)、[web/src/spaces.ts](../../web/src/spaces.ts) 与 [web/src/main.tsx](../../web/src/main.tsx#L215-L275)（`ChecklistView`）
- **现状**：初始化清单仅「系统组件」与「存储管理」接入自动检测，「文件共享」「Docker」「电源管理」均为纯手动勾选，用户直接到对应页面或通过 SSH 启用服务后清单状态不会更新。
- **方案（极简可靠，零文件解析、零磁盘唤醒）**：
  1. **后端在既有 `GET /api/v1/services`（`monitor.Summary`）中仅增加 3 个轻量只读布尔状态**（一次 `systemctl show --property=Id,ActiveState` 批量读取三个单元，沿用服务缓存，不新增接口、不读业务配置、不唤醒休眠盘）：
     - `Samba`：`smbd.service` 处于 `active`；
     - `Docker`：`docker.service` 处于 `active`；
     - `Power`：已检测到 UPS（`s.UPS != ""`）或 `barenas-auto.timer` 处于 `active`。
  2. **前端「自动同步 + 可选手动跳过」**：
     - 5 项判定统一为：系统组件（已有非基础分组全装，`staleTime: 0`）、存储管理（`Volumes.length > 0`）、文件共享（`services.Samba`）、Docker（`services.Docker`）、电源管理（`services.Power`）；
     - 复选框改为 `checked={done || checked.includes(key)}` 且 `disabled={done}`：真实状态就绪时自动打勾并锁定；未启用但用户不需要的可选模块仍支持手动勾选跳过，不阻塞下一步高亮顺延。

---

## 五、修复新建合并成员泄漏与全站新建重名/路径冲突就地校验（F5）

1. **新建合并错误放行已有池成员与默认路径撞名**（[web/src/Storage.tsx](../../web/src/Storage.tsx#L167-L170)、[L758](../../web/src/Storage.tsx#L758)）：
   - **现状**：点击「＋ 新建合并」硬编码默认挂载目录为 `/srv/pool`，而成员过滤条件 `(pools ?? []).filter((p) => p.target !== selected?.pool?.target)` 未区分 `create` 与 `update`。当本机已存在 `/srv/pool` 时，代码误把新建当成编辑 `/srv/pool`，导致已有池成员漏入新建可选列表，点保存时再报「挂载点无效或已占用」。
   - **方案**：
     - `selected?.action === "create"` 时不排除任何已有合并池（已归属其他池的盘彻底不出现在新建可选成员中）；
     - 新建合并自动选取未占用的默认挂载目录（`/srv/pool`、`/srv/pool2`、`/srv/pool3`…）；
     - 新建合并与单盘挂载均根据当前已知的已挂载卷与合并池路径，在「挂载目录」输入框下就地校验冲突（提示「挂载目录已占用」并禁用保存）。
2. **同类新建重名就地校验**（[web/src/Shares.tsx](../../web/src/Shares.tsx#L241-L265)）：
   - **现状**：新建共享输入已存在共享名（忽略大小写）或新建用户输入已存在共享用户名时，前端未拦截，需点保存才由后端返回错误。
   - **方案**：在新建态利用当前已加载的 `s.shares` / `s.users` 就地校验重名，分别在「共享名」「用户名」字段下直接提示「共享名已占用」「用户名已存在」并禁用保存。

---

## 六、彻底修复子标签点击/激活态遮挡底部分割线（F6）

- **位置**：[web/src/style.css](../../web/src/style.css#L178-L195)（`.sections`）
- **现状**：Mantine 内置样式会给激活或聚焦的 `.mantine-Tabs-tab` 设置 `z-index: 1`，与 `dev.34` 新增的 `.sections::before { z-index: 1 }` 同级；按 DOM 绘制顺序子元素盖过伪元素，导致点击标签后悬停背景再次遮住底部分割线。
- **方案**：在 `.sections` 局部层叠上下文内提高伪元素层级，彻底高于 Mantine 内置的 `z-index: 1`：
  - `.sections::before { z-index: 2; pointer-events: none; }`（底部分割线）
  - `.sections::after { z-index: 3; }`（粉色激活指示条）

---

## 七、UPS 状态卡信息分层与系统维护结果语义徽章统一（F7）

1. **「电源管理 → UPS」状态卡分层**（[web/src/UPS.tsx](../../web/src/UPS.tsx#L195-L250)）：
   - **现状**：核心供电指标（电量、续航、负载）与驱动名、蜂鸣器开关、自检结果全平铺在同一个 2×3 细字键值表内，缺少视觉主次，且「自检结果」仅为纯文字，易被忽略。
   - **方案**：
     - **顶行**：驱动名（如 `usbhid-ups`）移至型号右侧作浅色次要标注（对齐物理磁盘卡的 `型号 /dev/sdX`），右端保留供电状态徽章；
     - **核心指标区**：`电量`、`续航`、`负载` 横排展示大号加粗主值，一眼看清供电状态；
     - **控制与诊断区**（上方用细分隔线区隔）：`蜂鸣器` 独占一行（支持双向且可读时行内 `Switch`，否则展示可用按钮）；`自检结果` 与「电池短测」按钮同行闭环，结果使用柔和语义 `Badge`（`成功` 绿、`进行中` 蓝、`失败` 红、`未自检` 灰）。
2. **「系统设置 → 系统维护」执行结果列语义徽章统一**（[web/src/Maintenance.tsx](../../web/src/Maintenance.tsx#L86-L94)）：
   - 将执行结果统一为柔和语义 `Badge`（`成功` 绿、`运行中` 蓝、`失败` 红，`暂无记录` 保持次要灰字），与 UPS 自检结果视觉语言保持一致。

---

## 八、页标题行与顶部子标签栏一同吸顶（F8）

- **位置**：[web/src/main.tsx](../../web/src/main.tsx) 与 [web/src/style.css](../../web/src/style.css#L160-L195)、[L353-L385](../../web/src/style.css#L353-L385)
- **现状**：目前仅 `.page-toolbar` 吸顶，滚动页面时子标签栏（`.sections`）会滚出视野，导致标题悬停在上方却无法切换子标签。
- **方案**：
  - 宽窄屏统一将页标题行与顶部子标签栏一同吸顶固定在顶部工具栏（`header`）下方；
  - 吸顶区需使用全宽一整块 F9 磨砂背景，允许模糊色彩透出，文字和卡片边缘不可辨。标题行、标签和右侧空白区域连续覆盖，相应调大 `html { scroll-padding-top }`，保证键盘聚焦或滚动定位不被吸顶区遮挡；
  - 保持 F6 的 `.sections` 局部层叠上下文（`::before` `z-index: 2`、`::after` `z-index: 3`），悬停与点击切换均不遮挡底部分割线。

---

## 九、全站统一材质、光影与视觉层次升级（F9）

遵循 [design.md](../../docs/design.md#catppuccin-mocha--pink) 新增的全局材质与层次规范，集中通过 [web/src/theme.ts](../../web/src/theme.ts) 与 [web/src/style.css](../../web/src/style.css)（配合总览与各页卡片结构微调）向全站 6 页、登录页、弹窗与抽屉推广统一设计语言：

1. **静态氛围背景与磨砂固定层**：
   - 主工作区背景增加极克制的静态径向氛围光（左上 Pink ~5%–6%、右上 Blue ~4%，零常驻动画）；
   - 顶部 `header`、F8 的吸顶「页标题行 + 子标签栏」及页底吸底浮动操作栏（`ActionBar`）统一使用半透明磨砂玻璃（`color-mix(in srgb, var(--base) 82%, transparent)` + `backdrop-filter: blur(12px)` + 极细边线）；严格不在滚动卡片上叠加 `backdrop-filter`，避免性能退化。
2. **全站所有表面、浮层与表单控件统一质感**：
   - `theme.ts` / `style.css` 统一覆及 `Paper`、`Modal`、`Drawer`、`Menu.Dropdown`、`Select` 下拉面板与 `Notification`：`12px` 圆角（小浮层 `10px`）、低透明细边（`rgba(205, 214, 244, 0.085)`）、顶部 `1px` 浅白内高光与柔和环境浅影，卡片悬停态轻微提亮边框；
   - `TextInput` / `NumberInput` / `PasswordInput` / `Select` 统一略深凹陷底色与柔和粉聚焦轮廓；
   - 总览「初始化清单」作为临时引导卡采用极淡粉色微渐变与柔和粉边，并保持紧凑排布，与下方日常监控卡形成明确视觉区隔。
3. **语义图标胶囊、柔和徽章与 `tabular-nums`**：
   - 总览核心卡片（CPU 粉、内存 蓝、系统盘 绿、网络 青/蓝、挂载卷 紫/粉）及各页同级模块卡片标题图标统一配 `26×26` 低透明语义色胶囊底；
   - 与 F2 协同，全站 `Badge` / `Alert` / `light` 按钮呈现一致的柔和半透明质感；
   - 全站百分比、温度、网速、容量、UPS 电量/续航/负载等数值统一开启 `font-variant-numeric: tabular-nums`，大号主值单位适当降字号与透明度；
   - 顶部「已连接」绿点加静态柔和光晕（无闪烁动画，严格遵守减少动效规范）。

---

## 验收清单

- **构建与检查**：通过 `gofmt`、`go vet`、`go test -race ./...`、`Prettier`、`tsc --noEmit`、`vite build` 与 `.deb` 构建（含 `PRE_RELEASE_COMPAT` 零残留检查）。
- **浏览器回归（375 / 1280 px、中英文、键鼠与动效性能）**：
  - 全站 6 页、登录页、弹窗与窄屏抽屉视觉语言统一：卡片均呈现低透明细边 + 顶部微高光 + 柔和浅影，固定顶栏与吸顶标题/子标签栏磨砂玻璃滚动自然无透缝，总览核心图标带柔和语义胶囊底，动态读数启用 `tabular-nums` 不抖动；
  - 性能与减少动效核对：正常与 `prefers-reduced-motion: reduce` 下滚动流畅、无常驻动画循环、不增加网络请求或磁盘唤醒；
  - 含子标签的页面向下滚动时（375 px 与 1280 px），页标题行与顶部子标签栏一同吸顶固定，标题与标签间及标签右侧无卡片内容透出，随时可切换子标签；
  - 「电源管理 → UPS」：驱动名显示在型号旁，电量/续航/负载以突出主值横排展示，下方细分隔线区隔蜂鸣器与自检行，「自检结果」以柔和语义 `Badge` 与「电池短测」同行展示；
  - 「系统设置 → 系统维护」：「执行结果」列中「成功」「运行中」「失败」统一使用柔和语义 `Badge`；
  - 顶部子标签：悬停未选中项、点击切换激活项、以及点击后悬停激活/聚焦项时，底部分割线与粉色激活条均始终完整可见、不被背景遮挡；
  - 「存储管理 → 合并存储」：已存在 `/srv/pool` 时点击「＋ 新建合并」，默认挂载目录自动顺延为 `/srv/pool2`，且 `/srv/pool` 的成员不再出现在可选列表；手动改为已有挂载卷或合并池路径时，输入框下就地提示「挂载目录已占用」且禁用保存（单盘挂载同理）；
  - 「文件共享」：新建共享输入已有共享名（含大小写不同）或新建用户输入已有共享用户名时，输入框下就地报错并禁用保存；
  - 「总览 → 初始化清单」：不通过清单按钮跳转，直接从侧栏开启 Samba、开启 Docker、连接 UPS 或启用定时开关机后返回总览，对应条目自动勾选并锁定，高亮顺延至下一未完成项；未启用的可选条目仍可手动勾选跳过；
  - 「文件共享 → 共享目录」：无挂载卷时提供「前往物理磁盘 →」直达 `#storage/disks`；有卷但无用户时，空态提供「前往创建用户 →」主引导且「＋ 新建共享」退为 `light`，弹窗内也提供「前往创建用户 →」（未修改直接跳转，已修改可返回保留草稿或在原窗确认放弃并切至 `#shares/users`）；建好用户后恢复正常；
  - 「存储管理 → 合并存储」：无池且已挂载独立卷 `< 2` 时，空态提供「前往物理磁盘 →」直达 `#storage/disks`；
  - 「Docker → qBittorrent 部署弹窗」：无可用挂载盘时提供「前往物理磁盘 →」直达 `#storage/disks`（点击关窗跳转，无弹窗嵌套）；
  - 全站 `Badge`（物理磁盘文件系统/挂载/休眠中/空闲休眠、合并存储、文件共享、Docker、UPS、系统维护）均为柔和半透明底 + 对应 Catppuccin 亮色字，不再出现黑底白字砖块；`Alert color="yellow"` / `"red"` 呈现柔和半透明警告底而非浑浊深棕块；
  - 「电源管理 → 定时开关机」的「唤醒重复星期」选中 `Chip` 对比度清晰可读（不再出现浅粉底配白字）；
  - 「文件共享 → 新建共享」：选 `/srv/media` 后输入子目录 `备份`（共享名保持 `media`），再将存储空间切换为 `/srv/archive` 时，共享名自动更新为 `archive`；手动改过共享名后再切换存储空间仍不被覆盖。

## 实施与隔离验收记录

- Debian 13 amd64 测试包 `barenas_0.1.0~dev.35_amd64.deb`，SHA-256 为 `52be5c2dac352c1e5bd6f61e1e9e64275aca5863005fc92c284af7835e62d9ba`。包内主程序和受限助手与构建输出逐字节一致。见[安装说明](release.md)。
- 通过 gofmt、go vet、Go 竞态测试、Prettier、TypeScript、Vite、兼容标记扫描、Debian 打包、自动关机和 UPS 策略脚本。未增加依赖。
- Debian 实测一次查询返回三个单元的 Id 与 ActiveState。[单测](../../internal/monitor/monitor_test.go)覆盖乱序单元和混合状态。沿用 10 秒服务缓存，写操作使缓存失效。返回总览重新请求状态，清单显示时重新读取组件，未增加定时轮询。SSH 修改需等缓存到期再刷新。
- [浏览器回归](../../tests/smoke.cjs)在 375 与 1280 px 检查六页导航、键鼠、吸顶和标签线，覆盖简体中文及英文、前置引导、共享草稿保留与放弃、切换空间、重名、合并成员排除与目录顺延、挂载冲突、清单自动识别、停服解除锁定与手动跳过、星期选中颜色、UPS 及维护结果。
- 对照 dev.34，同环境总览与设置来回切换 20 次，常规和减少动效的下一帧耗时 P95 从 17.3 / 17.3 ms 变为 17.7 / 17.4 ms，未见长任务和超过 25 ms 的帧。双客户端采样 CPU 时钟计数从 0 到 1，驻留页数从 36528 到 36457，回环流量从 2546 到 2386 字节。单次采样仅供回归参考。

### 验证边界

浏览器使用隔离服务与虚构设备数据。本轮未重跑 QEMU 安装升级和卸载，未部署真实容器。机械盘停转、真实 UPS 切换和外部服务变更按[实机清单](hardware.md)另验。
