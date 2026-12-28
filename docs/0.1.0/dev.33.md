# BareNAS 0.1.0-dev.33 信息架构收束、存储卡片与弹窗统一、SMB 原生升级及表单对齐修复

W18 · 已完成开发版隔离验收。基线为 [dev.32](dev.32.md)。本文档记录已定稿的 **6 页无分组导航收束**、**「存储管理」统一三段式卡片与单层弹窗重构**、**SMB 去除 `bnsfiles` 回归 Debian 原生 `users` 组**，以及 **`.settings-grid` 表单错位修复**方案。

---

## 一、信息架构与导航收束（N1–N3）

### N1. 取消侧栏分组，收敛为 6 个一级页面
- 取消原 4 组 9 页结构与不可点击分组标题，宽窄屏侧栏平铺 **6 个一级入口**（总览置顶，下方留适度间距后依次排列其余 5 项）：

| 路由 Hash | 一级页面 | English | 顶部子标签 |
| --- | --- | --- | --- |
| `#overview` | 总览 | Overview | — |
| `#storage/disks`、`#storage/merged` | 存储管理 | Storage | 物理磁盘（`Physical disks`）\| 合并存储（`Merged storage`） |
| `#shares/dirs`、`#shares/users` | 文件共享 | File sharing | 共享目录（`Shares`）\| 用户（`Users`） |
| `#docker` | Docker | Docker | — |
| `#power/ups`、`#power/auto`、`#power/wol` | 电源管理 | Power | UPS（`UPS`）\| 定时开关机（`Auto power`）\| 网络唤醒（`Wake-on-LAN`） |
| `#settings/general`、`#settings/maintenance`、`#settings/logs` | 系统设置 | Settings | 常规设置（`General`）\| 系统维护（`Maintenance`）\| 系统日志（`System logs`） |

- 首次进入含子标签的页面默认打开首个标签；移除旧 `#spaces`、`#ups`、`#logs` 一级路由（首个 Alpha 前不保留旧路由兼容别名）。
- 同步更新总览的「初始化清单」（系统组件 → 存储管理 → 文件共享 → Docker → 电源管理）以及所有跨页跳转目标（总览挂载卷 → `#storage/disks` 或 `#storage/merged`；UPS 异常 → `#power/ups`；服务/休眠日志 → `#settings/logs` 并预选对应 `source`；卸载受阻跳转 → `#storage/merged`、`#shares/dirs`、`#docker`）。

### N2. 电源管理合并 UPS、系统设置合并系统日志
- **电源管理**：将原独立 `UPS` 页合并为「电源管理」首个子标签（`UPS` \| `定时开关机` \| `网络唤醒`）；原「硬盘休眠」子标签迁入「存储管理 → 物理磁盘」单盘弹窗，电源管理仅保留宿主机级策略。
- **系统设置**：将原独立 `系统日志` 页合并为第三个子标签（`常规设置` \| `系统维护` \| `系统日志`），日志查看器的来源筛选、实时跟随、关键字过滤、复制与清空行为不变。

### N3. 系统组件分组与 4 个业务模块 100% 对齐
- 将 `hd-idle` 从 `power` 分组迁移至 `storage` 分组（[internal/native/install.go](../../internal/native/install.go) 与 [web/src/Components.tsx](../../web/src/Components.tsx)）：
  - **基础组件（必需）**：`barenas`、`systemd`、`init-system-helpers`、`util-linux`
  - **存储管理**：`smartmontools`、`fdisk`、`xfsprogs`、`e2fsprogs`、`mergerfs`、`hd-idle`
  - **文件共享**：`samba`、`wsdd2`
  - **Docker**：`docker-ce`、`docker-ce-cli`、`containerd.io`、`docker-compose-plugin`
  - **电源管理**：`nut-server`、`nut-client`、`ethtool`、`iputils-ping`

---

## 二、「存储管理」统一三段式卡片与单层弹窗重构（D1–D3）

### D1. 「物理磁盘」与「合并存储」统一三段式 `Paper` 卡片规范
两子标签均使用同一套三段式卡片骨架（复用 Mantine `Paper`、`Badge` 与共用 `Capacity` 进度条，禁止在文案中使用中点连接）：

| 卡片分区 | 物理磁盘卡片 | 合并存储卡片 |
| --- | --- | --- |
| **顶行** | 左 `型号` + `/dev/sdX`（浅色）｜ 右 `物理容量`（加粗） | 左 `挂载点（/srv/...）` ｜ 右 `已挂载 / 未挂载` 徽章 |
| **中区** | 独立语义 `Badge`：文件系统（`XFS` / `ext4` / `空白` / `N 分区`）、挂载状态与路径（`已挂载 /srv/...` 或 `未挂载`）、休眠策略（仅机械盘显示，如 `休眠 30 分钟` / `不休眠` / `待机`）；**已挂载时展示共用 `Capacity` 容量条**（读 `/services` 已有缓存，不唤醒休眠盘） | 独立语义 `Badge`：写入策略、`保留 ≥ N GiB`；**已挂载时展示共用 `Capacity` 容量条** + 成员列表（路径、设备、文件系统） |
| **底栏** | 左 `WWN`（及不可格式化原因说明）｜ 右 `[挂载/卸载]` `[休眠]` `[SMART]` `[格式化]` | 左 `N 个成员` ｜ 右 `[编辑]` `[解除合并]` |

- 物理磁盘卡片**不常驻显示所属合并池徽章**（点击 `[卸载]` 若被合并池占用，由既有受阻弹窗列明合并池并提供跳转到 `#storage/merged` 的按钮）。
- 移除原物理磁盘卡片的「存储空间 →」按钮；「物理磁盘」子标签内容区顶部右侧在 `hd-idle` 已安装时放置轻量 `[休眠日志]` 按钮（直达 `#settings/logs` 并预选 `idle` 来源（hd-idle））。

### D2. 单盘操作全面复用单层弹窗（零嵌套）
1. **挂载 / 卸载弹窗**：
   - 仅当物理盘存在可用 `ext4`/`xfs` 卷（或已挂载 `/srv/*`）时在底栏显示 `[挂载]` 或 `[卸载]`；
   - 若极少数旧盘存在多个可挂载分区，挂载弹窗内提供分区下拉选择（单分区自动选中且不显示下拉），卡片底栏始终只占一个按钮；
   - 复用现有单层挂载/卸载与受阻拦截弹窗。
2. **休眠弹窗（`[休眠]`）**：
   - 仅对 `GET /api/v1/power` 返回的可休眠机械盘显示（NVMe/SSD/系统盘不显示）；
   - 点击打开单层弹窗，展示磁盘型号与路径、「自动休眠」开关与「空闲时间（分钟）」`NumberInput`（步进 10，关闭或 0 表示停用）；
   - 点击「应用」时，前端以当前 `power` 状态中其余盘的 `Timers` 合并本次单盘修改，提交 `POST /api/v1/power`（`Action: "idle"`，携带 `Revision` 防并发覆盖）；未安装 `hd-idle` 时在弹窗内走既有按需安装确认流程。
3. **SMART 详情弹窗（`[SMART]`，严守不唤醒休眠盘红线）**：
   - 仅直连 SATA/NVMe 显示 `[SMART]`；进入「物理磁盘」页面时**不主动调用 `GET /api/v1/health`**，严禁唤醒休眠盘；
   - **点击 `[SMART]` 打开单层弹窗时才按需请求**该盘 `GET /api/v1/health`（底层保持 `-n standby,3,5` 休眠保护，待机盘只显示上次采样缓存及采样时间）；
   - 弹窗内展示健康状态、温度（`°C`）、通电时间、SATA 05/C5/C6 与主轴启停/磁头加载（或 NVMe 已用寿命/介质错误）及最近原生自检记录，底部提供 `[刷新]` 手动重读；未安装 `smartmontools` 时在弹窗内直接提供安装入口。
4. **格式化弹窗（`[格式化]`）**：
   - 所有物理盘继续显示 `[格式化]`，不可用时禁用并就地说明原因；完全复用 dev.32 已加固的单层计划弹窗（选 XFS/ext4 → 同窗核对分区摘要与 WWN → 确认格式化）。

### D3. 「合并存储」职责纯粹化：仅选已挂载卷，移除 `pool.mounts`
- 「合并存储」子标签仅管理 mergerfs 合并池，不再展示独立挂载卷，也不再承担挂载未挂载磁盘的职责；子标签内容区顶部右侧放置 `[＋ 新建合并]` 按钮。
- 新建/编辑合并弹窗**仅列出已挂载的独立 `/srv/*` 卷**作为可选成员；若已挂载的独立卷不足 2 个，在空态或弹窗内明确提示「至少需要 2 个已挂载存储卷，请先在物理磁盘中挂载」。
- **前后端彻底删除 `pool.mounts` 复合挂载逻辑**（遵循 Alpha 前禁止残留兼容逻辑原则）：
  - 后端移除 [internal/storage/pool.go](../../internal/storage/pool.go) 及相关结构体、校验与助手中的 `Mounts` 字段、联合挂载与倒序卸载回滚分支；
  - 前端移除 `VolumeEditor` 中新建存储空间时的「独立 / 合并」模式切换和 `pending`/`updateMounts` 逻辑，拆清为独立的单盘挂载弹窗与合并存储弹窗。

---

## 三、SMB 共享用户与路径全面优化（S1–S3）

### S1. 彻底移除自造 `bnsfiles` 账号/组，允许复用已有 Debian 普通用户与新建纯共享用户
- **现状**：[internal/samba/service.go](../../internal/samba/service.go#L220-L265) 自造了专用系统用户/组 `bnsfiles`，`managedUsers()` 仅认可 `bnsfiles` 组下的 `nologin` 账号，导致无法复用 Debian 装机创建的普通用户（UID ≥ 1000），SSH 手动 `smbpasswd -a` 开通的用户在 WebUI 也不可见。
- **方案**：
  - **去掉 `bnsfiles` 抽象，改用 Debian 原生 `users` 组（GID 100）**：不再创建任何 BareNAS 私有系统账号或组，用户列表直接以原生 `pdbedit -L` 为准（排除 `root` 与 `nobody`）。
  - **两种用户来源统一支持**：
    1. **复用已有 Debian 普通用户**（`1000 ≤ UID < 65534`）：输入或点选本机已有普通用户名并设 SMB 密码，后端将其加入原生 `users` 组并执行 `smbpasswd -s -a`（不修改其 Linux 登录密码、shell 或家目录）；严格继续排除 `root` 及其他系统服务账号（`UID < 1000`）。
    2. **新建纯共享用户**：输入本机不存在的新用户名时，使用原生 `useradd --no-create-home --shell /usr/sbin/nologin -g users` 创建无登录权限账号，再执行 `smbpasswd -s -a`。
  - **安全移除与原生接管**：移除用户继续仅执行 `smbpasswd -x`（只删 SMB 凭据，绝不删 Debian 系统账号）；SSH 手动 `smbpasswd -a` 开通的用户刷新即可在 WebUI 正常显示和授权。

### S2. 共享名与目录路径解耦：默认共享根目录、自动预填共享名、回归原生权限
- **现状**：[internal/samba/config.go](../../internal/samba/config.go#L53) 硬编码 `path = <挂载点>/<共享名>` 与 `force user = bnsfiles`，且 [service.go:316](../../internal/samba/service.go#L316) 拒绝属主非 `bnsfiles` 的已有目录，导致无法直接共享 `/srv/media` 根目录或已有目录。
- **方案**：
  - **路径模型与默认名**：共享对象增加可选相对子目录字段（如 `subpath`，默认空字符串）：
    - 留空 → 共享存储空间根目录（`path = /srv/media`）；
    - 填写相对路径（如 `backup` 或 `photos/2026`）→ 共享 `/srv/media/backup`（严格校验纯相对路径、禁止 `..`、前导 `/`、空段与符号链接，保留 `follow symlinks = no` 与 `root preexec = findmnt -rn -M <挂载点> -S <来源>` 缺盘保护）；
    - 前端选定存储空间（或填入子目录）时，若共享名尚未手改，**自动预填目录名**（如 `/srv/media` → `media`），减少重复输入。
  - **原生权限模型**：
    - 移除 `smb.conf` 中的 `force user = bnsfiles`，改由登录用户以自身原生 Linux 身份读写，配合 `force group = +users`（仅已有组成员切换组，访客不额外取得组权限）、`create mask = 0664`、`directory mask = 0775`、`force create mode = 0060`、`force directory mode = 0070` 实现多共享用户同组互通（访客只读仍由 Samba 原生 `guest ok = yes` + `read only = yes` 处理）；
    - 取消已有目录属主硬拦截：仅校验路径在合法挂载点内且非符号链接；对**新建的空子目录**或**首次共享的空根目录**（默认 `root:root 0755`），执行 `chgrp users` + `chmod 2775` 使共享用户开箱可写；已有非空目录保持原状不递归改权。当 ext4 根目录为 `root:root 0755` 且仅含原生空目录 `lost+found` 时，也按空根处理，不更改 `lost+found`。强制组权限仅作用于新建项，本机同组成员在路径可访问时也能读写。

### S3. 拆分共享名与用户名校验正则，消除不合理拦截
- **共享名正则**：放宽为 `^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$`（支持数字开头、大小写、下划线、短横线；继续排除保留段名 `global`、`homes`、`printers`）；
- **用户名正则**：按 Debian 原生规则放宽为 `^[a-z_][a-z0-9_-]{0,31}$`（支持短横线；继续排除 `root`、`nobody`、`barenas`）；
- **前端反馈**：报错文案明确指出合法字符规则；路径预览仅展示合法的最终共享路径（根目录或子目录）；「请至少选择一项权限」改为仅在用户触碰表单或尝试提交后提示，避免刚打开空弹窗即亮黄字警告。

---

## 四、全站表单网格布局错位修复（L1–L2）

- **L1**：将 [web/src/style.css:351](../../web/src/style.css#L351) 的 `.settings-grid` 从 `align-items: end;` 改为 **`align-items: start;`**，根治「新建/编辑共享、新建/改密用户、定时开关机」等 5 处多列表单因 `error` 或 `description` 出现的邻列压低错位问题。
- **L2**：将「新建/编辑共享」中的「访客只读」开关移出 `.settings-grid` 独立成行，与存储空间/子目录及用户权限区层次清晰分隔。

---

## 验收清单

- **后端单测补齐**：
  - `internal/native/`：核对 `hd-idle` 已归属 `storage` 分组，`power` 分组不再包含 `hd-idle`；
  - `internal/storage/`：确认 `pool.mounts` 已彻底移除，合池仅接受已挂载独立卷；
  - `internal/samba/`：覆盖共享名（含 `8`、`Media`、`4T-Disk`）、用户名（含 `-`）、根目录共享与合法/非法相对子目录（拒 `..`、前导 `/`）的渲染解析与校验；覆盖复用 Debian 普通用户（`1000 ≤ UID < 65534`）、拒绝 `root`/系统账号、移除用户仅删 SMB 凭据不删系统账号。
- **构建与静态检查**：
  - 通过 `gofmt`、`go vet`、`go test -race ./...`、`Prettier`、`tsc --noEmit`、`vite build` 与 `.deb` 构建（含 `PRE_RELEASE_COMPAT` 零残留检查）。
- **隔离回归与浏览器验收（375 / 1280 px、中英文、键鼠）**：
  - 侧栏无分组平铺 6 页（总览、存储管理、文件共享、Docker、电源管理、系统设置），所有子标签切换、刷新、前进/后退与跨页跳转（含总览清单、受阻跳转、`hd-idle` 休眠日志跳转）路径正确；
  - 「存储管理 → 物理磁盘」卡片采用统一三段式布局，进入页面不调用 `/api/v1/health`、不唤醒休眠盘；点击 `[挂载/卸载]`、`[休眠]`、`[SMART]`、`[格式化]` 均以单层弹窗完成（零嵌套）；已挂载盘正确展示容量条；
  - 「存储管理 → 合并存储」卡片与物理磁盘统一三段式布局，仅选已挂载卷，新建/编辑/解除合并正常；
  - 「电源管理」三子标签（UPS \| 定时开关机 \| 网络唤醒）与「系统设置」三子标签（常规设置 \| 系统维护 \| 系统日志）功能完整，草稿圆点与页底浮动操作栏正常；
  - SMB 不再创建 `bnsfiles`，可直接复用 Debian 普通用户与新建无登录纯共享用户，验证 ext4 空根、两个读写用户互改新文件及访客无法读取仅组内可读的文件，通过原生 `users` 组读写根目录及子目录，共享名支持 `8`、`Media`、`4T-Disk`，卸载 BareNAS 后共享独立生效；
  - 多列表单出现报错或说明文案时左右列顶部严格对齐。
  - 同步更新 `tests/smoke.cjs`、`tests/storage.cjs`、`tests/storage.sh`、`tests/samba.cjs`、`tests/samba.sh`、`tests/ups.cjs` 等回归脚本。

## 实施与隔离验收记录

- Debian 13 amd64 测试包 `barenas_0.1.0~dev.33_amd64.deb`，SHA-256 为 `6dfb0c3493c5485d3a46e8ef95502303a560e4db1dc42b2cead12942441aa231`。安装前参见[使用说明](release.md)。没有自动迁移或改写不受支持的 Samba 配置。
- `gofmt`、`go vet ./...`、`go test -race ./...`、Prettier、TypeScript、Vite、Debian 打包、自动关机与 UPS 策略脚本通过。检查源码、模板、测试和打包脚本，无旧路由、复合挂载写入、私有共享账号逻辑或兼容标记残留。包内两个二进制与本次构建逐字节一致。
- [浏览器回归](../../tests/smoke.cjs)通过 Chromium 中英文界面、375/1280 px、键鼠、六页导航、清单和异常跳转、刷新及历史记录、草稿、会话与 CLI 恢复。验证进入物理磁盘时健康请求为零、多分区选择、按需 SMART、逐盘休眠提交和日志来源、目录名预填与手改保留、共享和用户表单报错后列顶及控件边框对齐。
- [存储](../../tests/storage.cjs)通过 SATA、NVMe、XFS、ext4、重复格式化、独立挂载、失败回滚、合并成员受阻跳转、合池增删改、重启后数据校验。QEMU 不能保持真实待机，测试注入 smartctl 待机响应，验证保留上次采样并在恢复后读取实时数据。[故障注入](../../tests/storage_errors.py)在本轮较早的同后端构建另验过期计划、并发、断连、残留签名、fstab 引用与已有数据保护。
- [共享](../../tests/samba.cjs)和[虚拟机客户端](../../tests/debian.py)验证普通用户复用、新建无登录用户、原生用户重新发现、拒绝系统账号和符号链接、嵌套路径、非空目录权限保留、两个读写用户协作、只读拒写、访客不能读组内私有文件及缺盘保护。助手以补充组 GID 100 保留 setgid，写后复核。实测 ext4 根为 `2775 root:users`，`lost+found` 为 `0700 root:root`。卸载并重启后 smbclient 仍可读文件，重装后移除 SMB 凭据保留系统账号，解除共享保留数据。
- [电源和维护](../../tests/ups.cjs)验证逐盘安装与应用、其他盘计时保留、日志筛选与实时跟随、自动开关机冲突、WOL 不支持路径及 NUT 模拟断电。卸载重启后复验保护策略。
- 与 dev.32 相比，常规动效帧间隔 P95 从 17.7 ms 到 17.6 ms，减少动效从 17.4 ms 到 17.6 ms。末轮无长任务及超过 25 ms 的帧。双客户端 CPU 时钟计数均为 0，驻留页数从 36364 到 36443，回环流量从 2644 到 2544 字节。仅供同环境回归参考。

### 未验证范围

未接入实体 NAS、磁盘、UPS 或支持唤醒的实机网卡。未验证 Windows 网络发现，也未重新部署四个 Docker 真实镜像。本轮 Docker 覆盖浏览器模拟与后端单测。实机与 Alpha 候选包仍按[实机清单](hardware.md)单独验收。
