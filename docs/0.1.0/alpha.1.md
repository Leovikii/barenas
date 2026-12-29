# BareNAS 0.1.0-alpha.1 首个 Alpha 收口修复、关于与自更新及发布验收

W22 · Codex · 进行中。`0.1.0-dev.*` 开发测试版阶段已于 [dev.36](dev.36.md) 正式收尾，本文档记录 `dev.36` 审计收口、定时开关机与常规设置排版优化、新增「关于」卡片与原生 `.deb` 自更新功能，以及首个 Alpha 候选包发布验收范围。基线为 [dev.36](dev.36.md)。

---

## 一、修复物理磁盘空态位于双列网格内部导致宽屏偏左（F1）

- **位置**：[web/src/Storage.tsx](../../web/src/Storage.tsx#L285-L287)
- **现状**：物理磁盘页将 `{!disks.length && <EmptyState>{t("未发现物理磁盘")}</EmptyState>}` 渲染在 `<CardGrid>`（宽屏 `lg` 双列网格）内部，与合并存储（[Storage.tsx](../../web/src/Storage.tsx#L795-L809)）和文件共享（[Shares.tsx](../../web/src/Shares.tsx#L480-L491)）放在 `<CardGrid>` 外部的做法不一致；宽屏无物理磁盘时，空态提示仅在左半列居中而非整行居中。
- **方案**：将 `{!disks.length && <EmptyState>{t("未发现物理磁盘")}</EmptyState>}` 移至 `<CardGrid>` 之前（[style.css](../../web/src/style.css#L843-L845) 已有 `.card-grid:empty { display: none; }` 自动隐藏空网格）。

---

## 二、修复 `PresetNumber` 禁用态仍显示自定义数值报错（F2）

- **位置**：[web/src/PresetNumber.tsx](../../web/src/PresetNumber.tsx#L66-L70)
- **现状**：`<NumberInput>` 的 `error` 仅根据 `value` 计算，未判断 `disabled`。在单盘「休眠设置」弹窗中，若选择「自定义」并清空输入框（`value` 为 `NaN`）后再关闭「自动休眠」开关，上方已禁用的自定义输入框仍保留红字报错 `请输入数值 (1–1440)`，而底部「应用」按钮实际可用（提交 `0` 关闭休眠）。
- **方案**：为 `error` 增加 `!disabled` 保护，禁用态不展示校验错误：
  ```tsx
  error={
    !disabled && (!Number.isInteger(value) || value < 1 || value > max)
      ? t("请输入数值") + " (1–" + max + ")"
      : undefined
  }
  ```

---

## 三、全站数值控件统一升级为 `PresetNumber`（F3）

- **位置**：[web/src/PresetNumber.tsx](../../web/src/PresetNumber.tsx)、[web/src/Power.tsx](../../web/src/Power.tsx#L357-L386)、[web/src/Storage.tsx](../../web/src/Storage.tsx#L1088)
- **现状**：UPS 阈值与单盘休眠已升级为「预设下拉 + 自定义无步进输入框」，但「定时开关机 → 自动关机」的「连续空闲」「检查间隔」以及「合并存储」弹窗的「最小剩余空间」仍沿用旧式带步进箭头的 `<NumberInput>`，全站控件风格不统一。
- **方案**：扩展 `PresetNumber` 支持以下 3 种类型，彻底消除全站旧式步进 `NumberInput`：
  - **自动关机 · 连续空闲**：预设 `15 分钟` / `30 分钟`（默认）/ `60 分钟` / `120 分钟` + `自定义`（展开无步进输入框，范围 `5–1440`）；
  - **自动关机 · 检查间隔**：预设 `1 分钟` / `5 分钟`（默认）/ `10 分钟` / `15 分钟` + `自定义`（展开无步进输入框，范围 `1–60`，保留「检查间隔不能超过连续空闲时间」的联动校验）；
  - **合并存储 · 最小剩余空间**：预设 `4 GiB`（默认）/ `10 GiB` / `50 GiB` / `100 GiB` + `自定义`（展开无步进输入框，范围 `0–1048576` 或遵循原有后端整数范围，支持 `0`）；
  - 回读已有原生配置时，命中预设自动选中对应项，非预设整数自动选中「自定义」并如实回显原值。

---

## 四、优化「定时唤醒（RTC）」卡片排版（F4）

- **位置**：[web/src/Power.tsx](../../web/src/Power.tsx#L417-L445)
- **现状**：外层已进入宽屏双列 `CardGrid`，右卡「定时唤醒（RTC）」内部仍嵌套了一层 `cols={{ base: 1, sm: 2 }}` 的 `<SimpleGrid>`，导致「唤醒重复星期」被挤压在半张卡片宽度内折成 3 行（孤立掉出「日」），且卡片中段形成大块空白。
- **方案**：移除「定时唤醒（RTC）」内部的 `SimpleGrid`，改为单列纵向堆叠：
  1. 第一行：「唤醒时间（NAS 本地）」独占卡片全宽；
  2. 第二行：「唤醒重复星期」独占卡片全宽，使 7 个星期 Chip 在宽屏下稳稳排成一整行，消除折行掉字与中段空洞。

---

## 五、「系统设置 → 常规设置」布局重构与「关于 / 自更新」功能（F5）

### 1. 页面布局与「关于」卡片 UI
- **位置**：[web/src/main.tsx](../../web/src/main.tsx#L943-L968)、[web/src/style.css](../../web/src/style.css)
- **现状**：左卡「常规设置」仅有 3 行内容，右卡「系统组件」包含 5 组可折叠清单，强行等高拉伸并把「初始化引导」推至底栏，导致左卡中段出现占卡片约 60% 面积的黑洞空白，且右卡展开软件包时会拽动左卡伸缩。
- **方案**：
  - 宽屏（`lg`）保留双列，但「常规设置」页使用顶部对齐（`align-items: start`），让左右列保持各自自然高度；
  - **左列**纵向堆叠两张紧凑卡片（`Stack gap="md"`），总高度与右列「系统组件」自然平衡，右列展开/收起「查看软件包」不再牵连左列：
    1. **常规设置卡片**：仅保留「语言」下拉与「初始化引导 → 重新显示引导」按钮，采用 `.setting-line` 细分隔线紧凑成组（移除底栏强推）；
    2. **关于卡片**：
       - 卡片头：左侧图标 +「关于」，右侧语义 `Badge` 展示当前完整版本号（如 `0.1.0-alpha.1`）；
       - **软件更新行**：左侧显示「软件更新」与实时状态文案（如「当前已是最新版本」/「正在检查更新…」/「发现新版本 X.Y.Z」），右侧提供「检查更新」按钮；发现可用更新时原地展示简洁更新摘要卡片（含版本号、是否预览版徽章与简要说明），并亮起柔和粉底「更新」按钮；点击「更新」弹出单层确认弹窗（列明目标版本、官方 GitHub Release 来源与 SHA-256 校验、服务将短暂重启且不影响原生服务运行，单步「确认更新」）；自动检查发现新版本时，仅在侧栏「系统设置」入口旁展示克制的小圆点提示，不弹弹窗或横幅；
       - **包含预览版开关**：行内 `Switch` 控制检查更新时是否包含 GitHub Releases 的 `prerelease`（Alpha / Beta 等测试版本），切换即生效并持久化；
       - **署名与仓库行**：左侧署名 `Leovikii　GPLv3`，右侧提供 `GitHub` 外链按钮（带线性外链图标，新标签页打开 `https://github.com/Leovikii/barenas`）。
  - **右列**：保持「系统组件」卡片不变。

### 2. 自更新后端逻辑（原生 `.deb`、24 小时冷却静默检查、无常驻守护进程）
- **位置**：`internal/config/`、`internal/api/`、`cmd/barenas-helper/`（新增受限白名单动作 `self-update`）
- **原则与流程**：
  1. **偏好持久化**：在 BareNAS 自有设置目录 `/var/lib/barenas/` 保存 `includePrerelease`（布尔值，默认 `false`），遵循现有原子替换与校验约定；不新增后台定时轮询任务。
  2. **检查更新机制（24 小时冷却静默检查 + 手动即时检查）**：
     - **登录态打开 WebUI 静默检查**（`GET /api/v1/update?auto=1`）：服务端维护内存缓存与 24 小时冷却期；距上次成功检查不足 24 小时直接返回缓存（零外网请求），超过 24 小时才异步请求一次 GitHub Releases API（避免触碰匿名 60 次/小时限流）。自动检查遇断网或超时静默失败，不在总览/顶栏弹报错；发现新版本时仅在侧栏「系统设置」显示小圆点并在「关于」卡片亮起「更新」按钮。
     - **手动检查**（`POST /api/v1/update/check`）：在「关于」卡片点击「检查更新」强制绕过 24 小时冷却（仅做短防抖），即时拉取结果并在失败时就地显示明确原因。
  3. **通道过滤与 SemVer 数值比较规则**：
     - 请求 `https://api.github.com/repos/Leovikii/barenas/releases?per_page=20`（不使用会忽略预览版的 `/releases/latest`），跳过 `draft: true` 及不含当前宿主机架构（`dpkg --print-architecture`，如 `amd64`）对应 `.deb` 与 `SHA256SUMS` 资产的 Release；
     - **稳定版通道**（`includePrerelease=false`）：仅保留 `prerelease == false` 且无预发布后缀的正式版本（如 `0.1.0`、`0.2.0`）；
     - **预览版通道**（`includePrerelease=true`）：同时保留正式版与 `prerelease == true`（允许 `alpha`、`beta`、`rc`，忽略内部 `dev` 临时标签）；
     - 严格按 SemVer 2.0 数值顺序比较（与 Debian `~` 版本序一致）：`Major.Minor.Patch` 逐段整数比较，同主次修订号下 `正式版 > rc > beta > alpha > dev` 且同阶段按末尾序号整数比较（如 `0.1.0-alpha.1 < 0.1.0-alpha.2 < 0.1.0-alpha.10 < 0.1.0-beta.1 < 0.1.0-rc.1 < 0.1.0`）；在候选中取最高版本，**仅当 `candidate > current` 时提示可更新**，绝不降级或重复安装同版；当前处于预览版的用户关闭开关后，仍可平滑升级到更高版本的正式版并脱离预览通道。
  4. **受限特权助手执行更新与前端自动重载**（`POST /api/v1/update/apply`）：
     - 仅允许管理员已认证会话调用，前端**仅提交目标版本号**（如 `{"version":"0.1.0-alpha.2"}`），禁止传入任意下载 URL 或本地路径；与「系统组件安装」共享 APT 互斥锁，避免 `dpkg` 锁冲突；
     - `barenas-helper` 保留禁网沙箱，持有组件安装共用的排他锁，通过 `systemd-run` 启动固定的 `barenas-apt.service` 一次性任务，由同一助手的 `self-update` 入口独立查询官方仓库 `Leovikii/barenas` 对应纯版本号 tag（如 `0.1.0-alpha.2`，无 `v` 前缀）的 Release，严格限定仅通过 HTTPS 从官方 GitHub 域名下载对应架构 `.deb` 与 `SHA256SUMS` 至受控临时目录；
     - **安装前三道硬校验**（任一失败立即删临时文件并中止，系统零改动）：① 强制校验 `.deb` 实际 SHA-256 与 `SHA256SUMS` 完全一致；② `dpkg-deb -f` 复核包名确为 `barenas`、架构与宿主机一致；③ `dpkg --compare-versions` 确认高于当前已装版本；
     - 校验通过后调用原生 `apt-get install -y <临时.deb>` 完成升级并清理临时目录；因 `barenas-helper` 由 systemd 独立拉起，不在 `barenas.service` cgroup 内，包维护脚本重启 `barenas.service` 时不会误杀正在执行的安装进程，且不影响运行中的 Samba、Docker、挂载卷、NUT 与 `hd-idle`；
     - 前端进入「正在更新并重启服务…」，待服务重启后通过现有 SSE 自动重连并核对新版本号与目标一致后执行 `location.reload()` 加载新版内嵌 WebUI；若安装失败则读取助手记录的错误信息并展示。
     - **发版前置约束**：发布标签、文件名、校验清单、下载地址、CLI 与 WebUI 统一使用原版本号。每个 Release 必须提供 `barenas_<版本号>_<架构>.deb` 与 `SHA256SUMS`。仅 Debian 包内版本将预发布分隔符 `-` 替换为 `~`，校验时按此核对。

---

## 六、GitHub Ruleset 与高效 CI/CD 自动发布流程（F6）

- **位置**：`.github/workflows/ci.yml`、`.github/workflows/cd.yml` 及仓库 `main` 分支 Ruleset
- **Ruleset 保护策略**：
  - 保护 `refs/heads/main`：要求通过 Pull Request 合并（仅启用 Squash merge，合并前由人工保证 PR 标题为极简英文）、禁止强推与删分支；
  - 启用必填状态检查（固定聚合检查名或必选 job），并勾选 **Require branches to be up to date before merging**（来源分支落后于 `main` 时禁止合并）；
  - 版本标签不设保护规则，允许撤版后重发。重发同一版本前须删除原 Release 和对应标签，再触发 main 构建并重新验收。已安装同版本的用户不会收到自动更新提示。
- **CI 流程（`.github/workflows/ci.yml`，`pull_request` → `main`）**：
  - **效率与安全**：最小权限 `permissions: { contents: read }`；配置 `concurrency`（同一 PR 新提交自动取消旧运行）；启用 Go module 与 npm 原生缓存；可并行拆分的检查并行执行，缩短总耗时；
  - **完整检查项**：
    1. Go：`gofmt` 格式检查、`go vet ./cmd/... ./internal/... ./web`、`go test -race ./cmd/... ./internal/... ./web`；
    2. Web：`npm --prefix web ci`、Prettier 格式检查、`npm --prefix web run build`（含 `tsc --noEmit` 与 `vite build`）；
    3. 打包：执行 `sh packaging/debian/build.sh`（同步触发 `PRE_RELEASE_COMPAT` 零残留扫描并产出 `.deb`），使用 `dpkg-deb -I` 核验包元数据；
    4. 浏览器冒烟（按 runner 能力高效集成）：在缓存 Playwright 浏览器且 runner 支持隔离命名空间时并行执行 `tests/smoke.sh` 核心回归，不拖慢无谓的重复下载。
- **CD 流程（`.github/workflows/cd.yml`，`push` → `main`）**：
  - **幂等触发**：最小权限 `permissions: { contents: write }`；读取 `config.Version`（或构建产物 `barenas version`），若同名纯版本号 Tag 已存在则直接绿灯跳过（文档/未升版 PR 不重复发版）；
  - **纯版本号 Tag 与通道**：直接打纯版本号 Tag（如 `0.1.0-alpha.1`、`0.1.0`，不加品牌名也不加 `v` 前缀，与 `config.Version` 及自更新 `tags/<version>` 1:1 对应）；版本号含 `-` 自动标记 Release 为 `prerelease: true`，纯 `X.Y.Z` 标记为 `prerelease: false`；
  - **构建与自动发布**：将安装包和只含该文件名及其摘要的 `SHA256SUMS` 保存为工作流产物。release 环境仅允许受保护的分支，自动复核 main 提交、清单摘要、包哈希和包内版本后发布原包。合并与发布均不要求人工审批。Release 标题使用纯版本号，正文遵循 [AGENTS.md](../../AGENTS.md#版本管理) 仅保留极简英文变更条目（汇总自上个 Tag 起的 PR 标题，去掉自动生成的冗余套话）及校验安装命令。
- **Actions 与依赖版本硬约束**：
  - 编写与更新 workflow 时，**必须现场核查所有使用的 GitHub Actions（如 `actions/checkout`、`actions/setup-go`、`actions/setup-node` 等）及工具链的当前最新稳定版**，禁止凭记忆写旧版本号，并按安全最佳实践固定可信版本。

---

## 七、版本切换、发布说明同步与阻断项清查（F7）

- **版本号升级**：将版本常量与打包元数据由 `0.1.0-dev.36` 切换为 `0.1.0-alpha.1`（含 [internal/config/config.go](../../internal/config/config.go)、[packaging/debian/build.sh](../../packaging/debian/build.sh) 及相关测试/文档）。
- **发布说明校对**：更新 [release.md](release.md) 标题、安装包摘要、自更新说明及两处已滞后的描述：
  1. [release.md](release.md#L17)：将「管理员密码至少 4 个字符……Samba 共享用户下限仍为 8 字节」同步为 `dev.36` 统一规范（管理员与 SMB 新密码均至少 8 位，仅限英文字母、数字和半角标点，不含空格；SMB 上限 128 字节）；
  2. [release.md](release.md#L29)：将初始化清单「前两项自动勾选，后三项手动勾选」同步为 `dev.35`/`dev.36` 实际行为（5 项均按真实状态自动识别，保留手动勾选跳过；全部完成后自动收起并提示，手动重开后保持显示）。
- **首个 Alpha 发布阻断项复核**：按 [AGENTS.md](../../AGENTS.md#版本管理) 在打包前全仓搜索 `PRE_RELEASE_COMPAT` 并人工复核未标记的兼容/回退/迁移路径，确认零残留；同步核对 [web/public/apps/openlist.svg](../../web/public/apps/openlist.svg) 上游 `CC BY-NC-SA 4.0` 许可与本项目 `GPLv3` 对外分发的合规边界。

---

## 八、候选包整机与实机验收（V04 / R01）

1. **自动化与构建**：通过 `gofmt`、`go vet`、`go test -race ./...`、`Prettier`、`tsc --noEmit`、`vite build`、兼容逻辑零残留扫描与 `barenas_0.1.0-alpha.1_amd64.deb` 构建（含自更新 SemVer 比较、稳定/预览通道过滤、24 小时冷却缓存、URL 白名单、SHA-256 与 `dpkg-deb` 校验失败拒绝及 APT 互斥锁单测）。
2. **F1–F5 浏览器与功能回归（375 / 1280 px、中英文、键鼠）**：
   - 宽屏（1280 px）物理磁盘 0 盘模拟态下「未发现物理磁盘」整行居中；
   - 单盘「休眠设置」选自定义并清空数值后关闭「自动休眠」，禁用输入框不再显示红字报错；
   - 「定时开关机 → 自动关机」连续空闲/检查间隔与「合并存储」最小剩余空间均正常展示预设下拉与按需自定义输入框，回读非预设原生值正确显示自定义原值，且「检查间隔 ≤ 连续空闲」校验生效；
   - 「定时唤醒（RTC）」单列堆叠，7 个星期 Chip 在宽屏排成一行，无孤立掉字与中段空洞；
   - 「系统设置 → 常规设置」左列「常规设置 + 关于」与右列「系统组件」顶部对齐、自然高度，展开「查看软件包」不拉伸左列；关于卡片正确显示当前版本、`Leovikii` 署名与 GitHub 外链，检查更新、切换「包含预览版」、单层确认弹窗及受限助手校验路径均按预期工作。
3. **整机与实机验收**：按 [ledger.md](ledger.md#首个-alpha-版验收记录) 逐项完成 A1–A11 验收并回填证据，按 [hardware.md](hardware.md) 覆盖 Debian 13 全新安装、原生配置接管、实体盘/UPS 联调、卸载后原生服务独立重启及性能基线复测；R01 自动发布与 V04 验收结果分别记录。

## 本地验收记录

2026-12-29，Codex。代码基线 `265272e`，Alpha 功能见 `2665b03`。Debian 13.7 amd64 WSL，Go 1.27.5、Node 24.22.3、Prettier 3.10.3、Playwright Chromium 161.0.8219.4。QEMU 使用 Debian 13 nocloud 快照、虚拟磁盘和隔离网络。CLI 与 WebUI 版本为 `0.1.0-alpha.1`。

重发前的首轮本地包共 11,753,180 字节，SHA-256 为 `f4bd429703eb8e10ab43c009405d05b13687761a1d5dc91c2a844359c57bb246`。以下隔离验证均使用该包及其构建产物。初装与重装用同一包，不引入旧版分支。

| 范围 | 结果与依据 |
| --- | --- |
| 构建 | `npm --prefix web ci`、Prettier、gofmt、go vet、`go test -race ./...`、`sh packaging/debian/build.sh`（含类型检查和生产构建）、dpkg-deb 元数据检查及 sha256sum 通过。扫描源码、测试、模拟与打包脚本无禁用标记。复核 fallback 等命中用于界面、路径默认值及测试路由，未发现旧版本迁移逻辑。 |
| A1–A7 | `tests/smoke.sh` 通过 375/1280 px、中英文、键鼠、双浏览器、固定端口、管理员建号与撤销、SSE、冲突、草稿和重启。检查空态不在双列网格内、禁用态错误消失、时间联动校验、RTC 宽屏单行、展开组件时左列高度不变、更新开关及弹窗。模拟版本和校验失败，核对仅提交版本号。 |
| A7 性能 | 正常与减少动效 P95 为 17.3/17.2 ms，均无长任务和超过 25 ms 的帧。双客户端 CPU 0 tick、RSS 37003 页、回环 2444 字节。dev.36 对照 17.3/17.2 ms、0 tick、36528 页、2779 字节。单次采样，仅作参考。新增登录后检查，成功后 24 小时内复用内存结果，无定时轮询。 |
| A8 | `tests/storage.sh` 通过 NVMe 正常及告警、SATA SMART、模拟待机缓存、XFS/ext4 格式化及重建、挂载失败回滚、合池增删改、缺盘恢复与卸载后文件校验。VM_FAULTS 复测并发令牌隔离、分区与格式化中断、不自动重试、fstab 引用保护及断开请求后的恢复均通过。 |
| A9 | `tests/debian.py` 配合 Samba 本地仓库通过原生用户发现、访客权限、缺盘保护、独立运行与重装。`tests/docker.sh` 通过端口与挂载冲突、拉取失败、socket 隔离、原生容器重发现及重装后 Compose 文件校验。VM_SSH 验证控制器卸载后可用 SSH 拉取和重建 Compose，重装后自动发现。四个缓存镜像均部署成功，qBittorrent 完成跨盘分类下载并校验摘要。`tests/qbit-local.sh` 使用自建数据验证重启续传、16 KiB 做种回读、磁盘满后保留缓存与恢复到空目录。首次运行 PeerBanHelper 重启计数异常。合池与独立盘模式复测均通过。Dockge 检查隔离标准输入并逐项等待串口回执后，独立盘全自动复测四个容器重启计数均为零，卸载后原生服务检查通过。首次重启原因未确认。 |
| A10 | `tests/auto-policy.sh`、`tests/ups-policy.sh` 和 `tests/nut.sh` 通过模拟断电、恢复、阈值、跨日、维护保护与 RTC 冲突。`tests/ups.sh` 通过双会话策略冲突、过期 WWN、APT 失败、日志脱敏与并发限制、重启及卸载后模拟 FSD。WOL 仅验证不支持状态。 |
| A11 与自更新 | `tests/debian.py` 通过初装、CLI 未授权拒绝、端口冲突恢复、卸载重装与状态校验。占用安装锁时助手拒绝启动任务，断网时独立任务拒绝更新，原二进制摘要不变。单测覆盖通道、排序、冷却、域名、摘要、错误包及锁互斥。在无外网的 QEMU 快照内，`sh tests/update.sh <镜像> <本地包>` 用同源临时构建和来宾机内 HTTPS 测试源验证升级至 99.0.0-alpha.1。检查通道切换、助手独立查询、摘要、APT 安装、服务重启、已登录页面自动重载和版本回读均通过。未使用线上 Release。 |

首次复测发现 RTC 星期布局、Mantine 选择器和开关命中问题，分别调整排列、按 combobox 定位和使用空格键。早期离线仓库缺少依赖，已改用测试镜像解析出的软件包重新执行。测试时使用的本地包、SHA256SUMS 和脱敏摘要保存在 `build/`，摘要文件名为 `alpha.1-verify.log`。未调整生产 APT 策略。

### A6 双会话复测

首轮包在共享配置读取期间收到变更事件时会复用旧请求，另一会话未能提示冲突。现在收到存储事件或重新连接时替换在途读取，让正在等待保存结果的操作继续等待新快照。SMART 查询仍排除在刷新范围外。

修复后本地包共 11,752,916 字节，SHA-256 为 `d0f9b8e367b6a83432da4ed3958b15f67fb19295b6e9a0fdce60727925531de8`。首轮记录仅对应上表所列构建。新包复测范围如下。

- 首次加载和已有缓存均收到新快照。QEMU 中用两个独立浏览器会话延迟一次 Samba 读取，验证另一会话保存后提示冲突、草稿保留、旧响应不覆盖新数据及连续创建用户。原生用户发现、权限、卸载重装和服务状态保留复测通过。
- Prettier、类型检查、生产构建和双语浏览器回归通过。正常和减少动效 P95 为 17.8/17.7 ms，均无长任务或超过 25 ms 的帧。双客户端 CPU 1 tick、RSS 36994 页、回环 2334 字节。
- 隔离网络中 `tests/lan.py` 通过 IPv4/IPv6 防火墙、会话撤销和审计检查。5000 次 SSE 重连，每千次采样均为 9 个文件描述符，总览 P95 为 0.41 ms。隔离升级测试通过，核对 APT 安装、页面重载和更新通道持久化。

### 同包补测

在 `9431a9b` 对应的本地包上继续验证，摘要仍为 `d0f9b8e3…25531de8`。以下仅调整测试和取证，未重建安装包。脱敏结果保存在本地 `build/alpha.1-retest.log`。

- 初装、端口冲突恢复、卸载重装和状态保留通过。早期缓存仓库安装失败，改用仓库脚本按来宾镜像解析依赖。多台虚拟机并发曾使 WSL 内存接近上限，多组测试超时。降低并发后按原超时和断言复测。
- 存储常规流程与故障注入通过，覆盖 SMART、待机缓存、格式化中断与断线恢复、并发令牌、合池变更、缺盘保护及重启后文件摘要。Docker 通过 SSH 接管、端口过滤、卸载后独立运行与重装发现。
- 电源测试此前在控制器尚未完成刷新时发送空格键。改为核对临时保持开机状态并等待开关可用后，第二会话过期修改、定时策略、日志限制和卸载后的模拟 UPS 保护通过。
- 独立盘及合池在并行测试时均观察到 PeerBanHelper 重启一次。独立盘日志有离线域名解析错误，合池日志有 Java 运行时致命错误，原因未确认。增加退出码和内存不足事件采集。将临时磁盘放到 WSL 文件系统，错开两组预设测试后，独立盘和合池均通过四个预设部署、下载目录与分类、原生服务运行检查，每组四个重启计数均为零。保留间歇性重启风险，候选包须复核。
- 断网演练 CD 发布脚本，模拟 GitHub CLI 并核对预览标签、参数和安装说明。主分支前移、清单或包损坏、包内版本不符均阻止发布，已有标签跳过。未调用实际发布接口。

### Alpha.1 同版本重发

首发资产名中的波浪号被 GitHub 替换为点号，导致文件名与清单、更新器不一致。构建、发布和更新器现统一使用 `barenas_0.1.0-alpha.1_amd64.deb`，不匹配其他文件名。CI 同时检查外部文件名与包内版本，CD 发布后回读资产名。

本地重发测试包 SHA-256 为 `6b3df0942e64dc97a3c0c8dcd4dc0e134d87981939a73bb701aa49d03a0272b1`。Go 格式、vet、竞态测试、Prettier、生产构建、actionlint、包内版本和 Debian 版本排序检查通过。Debian 13 隔离升级测试从 HTTPS 测试源下载 `barenas_99.0.0-alpha.1_amd64.deb`，确认校验、APT 安装、页面重载与通道持久化。已安装首发包的用户请按[同版本重装说明](release.md#安装与升级)操作。

### 发布条件与未验项

- 远端仅启用 `Protect main`（`30754956`）。main 仅通过同步的 PR 和 GitHub Actions 的 `checks` 合并，零人工批准，Squash 合并。release 环境无人工审批。工作流通过 actionlint 1.7.12。[PR #1 首轮 CI](https://github.com/Leovikii/barenas/actions/runs/52432069601) 的 go、package 和 checks 均通过。托管运行器未通过用户命名空间探测，跳过浏览器步骤，浏览器回归在本地隔离环境完成。首轮 CD 已执行。
- 现场核查稳定版并固定 Actions 提交。checkout 7.0.1、setup-go 7.1.0、setup-node 7.2.0、cache 6.1.0、upload-artifact 7.0.2、download-artifact 8.0.2。CI 使用 Go 1.27.5、Node 26.15.1。
- [OpenList 原图](https://github.com/OpenListTeam/Logo)按确认继续使用。README 和包内 copyright 单列作者及 CC BY-NC-SA 4.0 非商业限制，未取得额外商业授权。
- main 构建后须按 V04 对原包重新验收。物理盘功耗与停转、实体 UPS、RTC 与 WOL、可信局域网多设备和完整硬件性能证据仍缺，见 [实机清单](hardware.md)。自动发布不代表 V04 通过。
