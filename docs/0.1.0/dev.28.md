# 0.1.0-dev.28 架构简化、依赖安装加固与全栈审计修复

W13 · Codex · 已完成 · 本文档汇总针对 dev.27 基线的全面代码审计结论与已确认的功能简化决策，作为下一阶段 AI Agent 落地代码与验收的直接依据。

## 裁定边界与保留项

- **原生优先、管理解耦**：继续禁止干预 APT 默认策略（不加 `--no-install-recommends`、`--no-upgrade`、不写 `policy-rc.d`、不 `mask` 或安装后强停第三方服务、不代写业务配置）。
- **明确保留 qBittorrent 深度初始化**：完整保留 [plan.md](plan.md#qbittorrent-预设) 中定义的 `qBittorrent.conf`、`categories.json`（含刻意保留的 `Movie` → `/storage/Moive` 目录映射）以及缓存盘/数据盘分流初始化逻辑，不做删减。
- **双语与规范**：同步维护简体中文与 [web/src/en.ts](../../web/src/en.ts)（新增或删减文案后核对无废弃键），保持单层弹窗原则与卸载 BareNAS 后原生服务独立运行原则。

---

## 第一批：已确认的功能与逻辑简化（S1–S6）

### S1. 移除自动关机与 qBittorrent / 容器镜像的联动
- **范围**：[internal/power/auto.sh](../../internal/power/auto.sh)、[internal/power/auto.go](../../internal/power/auto.go)、[web/src/Power.tsx](../../web/src/Power.tsx)、[web/src/en.ts](../../web/src/en.ts)
- **改造要求**：
  - 删除 `auto.sh` 中的 `qbit()` 内嵌 Python、容器 API 探测、`downloads()` 镜像名猜测及 `KEEP_SEEDING` 做种逻辑。
  - 自动关机仅保留原生脚本的简单规则：关机时段窗口、临时保持开机、UPS 市电状态、SSH/SMB 活动连接、维护/传输进程（`xfs_scrub*`、`fstrim`、`apt*`、`dpkg*`、`mkfs*`、`sfdisk`、`docker-compose`、`smartctl`、`rsync`、`mv`）、指定在线设备 `ping`、磁盘 SMART 自检与 RTC 闹钟保护。
  - 同步移除 `auto.go` 请求/状态中的做种开关字段与前端「定时开关机」页的做种选项及相关双语词条。

### S2. 保留 qBittorrent 预设深度初始化（仅标明不改）
- **范围**：[templates/docker/qbittorrent/](../../templates/docker/qbittorrent/compose.yml)、[internal/docker/compose.go](../../internal/docker/compose.go)
- **要求**：保留全部现有路径初始化、自动种子管理、`categories.json`（保留 `Movie` → `/storage/Moive`）与缓存盘选择逻辑；仅配合下方 B5 修复 `docker compose up` 的 `-f` 参数。

### S3. 受管脚本与纯配置文件分离
- **范围**：[internal/power/auto.go](../../internal/power/auto.go)、[internal/ups/ups.go](../../internal/ups/ups.go)、[packaging/debian/build.sh](../../packaging/debian/build.sh)
- **问题**：当前将 `auto.sh`、`wake.sh`、`protect.sh` 与 systemd unit 嵌在 Go 二进制中写盘到 `/etc/`，并在每次 `list`/`apply` 做逐字节全等校验。一旦 BareNAS 升级修改了内置脚本，老用户升级后连 `GET /power` 都会报错锁死整个电源页（含休眠和 WOL）。
- **改造要求**：
  - 区分“BareNAS 受管执行脚本”与“用户参数配置文件”：`/etc/` 下仅保存纯键值参数配置（如定时参数、阈值配置）。
  - 受管脚本不参与 `list` 阶段的阻断性字节全等校验；升级或用户保存配置时允许更新受管脚本，不再因脚本版本漂移导致页面瘫痪。
  - 保持卸载保留原则：`prerm`/`postrm` 不删除已启用的定时关机或 UPS 保护脚本与单元，确保卸载 BareNAS 后原有策略继续独立运行。

### S4. 简化 UPS 断电保护，优先复用 NUT 原生能力
- **范围**：[internal/ups/ups.go](../../internal/ups/ups.go)、[internal/ups/setup.go](../../internal/ups/setup.go)、[internal/ups/protect.sh](../../internal/ups/protect.sh)
- **改造要求**：
  - 评估并优先复用 NUT 原生能力：低电量/低续航阈值优先通过 `ups.conf` 原生驱动参数（`ignorelb`、`override.battery.charge.low`、`override.battery.runtime.low`）交由 `upsmon` 触发原生 `LB` 关机；延时关机可复用 `upssched` 或保留极简延时脚本，减少自维护的轮询守护与状态文件。
  - 若在 Debian 13 实机/模拟驱动下仍需保留 `protect.sh` 实现组合阈值，必须按 S3 解耦脚本与配置，并同步修复 B1（浮点电量/续航与 `OL CHRG` 兼容）。

### S5. 彻底取消 `POST /preview/{module}` 文件 Diff 二次预览，收口为三档交互
- **范围**：[internal/api/server.go](../../internal/api/server.go)、[cmd/barenas-helper/main.go](../../cmd/barenas-helper/main.go)、[internal/native/changes.go](../../internal/native/changes.go)（删除）、[internal/samba/](../../internal/samba/service.go)、[internal/docker/](../../internal/docker/service.go)、[internal/power/](../../internal/power/idle.go)、[internal/ups/](../../internal/ups/ups.go)、[web/src/Components.tsx](../../web/src/Components.tsx) 及各业务页、`tests/`
- **改造要求**：
  - **后端删除整层 Diff 预览机制**：移除 `POST /api/v1/preview/{module}` 路由、删除 `internal/native/changes.go`、移除 `cmd/barenas-helper/main.go` 中的 `request.Preview` 分发以及 `samba`、`docker`、`power`、`ups` 四个模块内全部 `if r.Preview != nil` 分支。后端真实写入时继续保留加锁、版本冲突检测、原生校验与失败回滚。
  - **前端统一为三档交互**（移除两步 Diff 切换状态机）：
    1. **直接生效（无二次确认）**：全局策略（硬盘休眠、定时开关机、网络唤醒、UPS 阈值）、新建/编辑共享、新增/改密共享用户、修改管理员密码、新建独立挂载/编辑合并空间、NUT USB 初始化——点击页底「应用」或弹窗「保存」一步落盘。
    2. **单步防误触确认（不调后端算 Diff）**：停止 Samba/Docker 服务、卸载数据卷、删除合并空间、删除共享/移除用户、触发 SMART 自检、安装组件、部署 Docker 预设——在当前表单或确认弹窗内直接列出关键影响（如缺失包清单、Docker 源、Dockge 宿主 root 风险、断连/唤醒提示），用户点一次主按钮即执行。
    3. **强确认（唯一保留计划令牌）**：磁盘格式化（GPT + XFS/ext4）继续保留 `storage/preview` → `storage/apply` 单次计划令牌与输入完整 WWN 确认。
  - 同步清理 `tests/` 中调用 `/preview/*` 的旧测试断言。

### S6. 简化组件安装白名单校验
- **范围**：[internal/native/install.go](../../internal/native/install.go)、[cmd/barenas-helper/main.go](../../cmd/barenas-helper/main.go)、[web/src/Components.tsx](../../web/src/Components.tsx)
- **改造要求**：
  - 后端移除 `groups` + `Features` 双套强顺序反向核对逻辑（`Status.Matches`），改为单一允许安装的包白名单。
  - `POST /components` 直接接收用户确认的待安装软件包列表（及 `DockerSource` 标记）：校验所有包均在白名单内且当前未安装；若包含 `docker-ce` 系列且本机尚未配置 Docker 源，则先配置官方源。

---

## 第二批：依赖安装加固与后端 Bug / 可靠性修复

### 1. 依赖安装可靠性（D1–D4）

| 编号 | 位置 | 现状问题 | 修复要求 |
| --- | --- | --- | --- |
| D1 | [cmd/barenas-helper/main.go](../../cmd/barenas-helper/main.go#L20)、[internal/native/install.go](../../internal/native/install.go#L103-L107)、[packaging/debian/barenas-helper@.service](../../packaging/debian/barenas-helper@.service#L8) | 恢复 Recommends 后多组包公网安装极易超过 200s；且 `systemd-run --wait` 超时仅杀客户端进程，后台 `apt-get` 临时单元仍占 dpkg 锁 | 为组件安装提供独立更宽裕超时（如 600s，并相应调整 `RuntimeMaxSec` 与前端超时），给 transient unit 指定可控名称并在 `ctx` 取消时尝试停止或检测占锁，避免重试撞锁 |
| D2 | [internal/native/install.go](../../internal/native/install.go#L99-L109)、[cmd/barenas-helper/main.go](../../cmd/barenas-helper/main.go#L65-L67) | `Install()` 返回 `bool` 吞掉全部退出码与 stderr，所有失败均报同一句提示 | 改为返回结构化/分阶段错误（区分：组件状态已变化、Docker 源写入失败、`apt-get update` 失败、`apt-get install` 失败或被 `--no-remove` 拦截），日志记录关键输出 |
| D3 | [internal/docker/service.go](../../internal/docker/service.go#L59-L84) | `PrepareSource()` 未先 `os.MkdirAll("/etc/apt/keyrings", 0755)`；遍历 `map` 乱序写入，若 `.sources` 成功而 `.asc` 失败会残留破坏 `apt update` 的孤立源文件 | 先创建 `/etc/apt/keyrings`（0755），按固定顺序先写 `.asc` 再写 `.sources`，失败时清理本次新建文件 |
| D4 | [internal/monitor/services.go](../../internal/monitor/services.go#L49-L57)、[internal/docker/service.go](../../internal/docker/service.go#L98)、[internal/ups/ups.go](../../internal/ups/ups.go#L112) | `hd-idle` 初装 `START_HD_IDLE=false` 随包自启退出会在总览误报异常服务；业务模块仅 `os.Stat` 单个二进制，未核对 `docker-compose-plugin` / `nut-server` | 总览过滤“未启用（`START_HD_IDLE=false`）导致的 `hd-idle.service` 初始退出”；Docker/UPS 安装状态补齐对 `docker-compose-plugin`、`nut-server` 的检查 |

### 2. 后端核心与原生服务 Bug 修复（B1–B12）

| 编号 | 位置 | 现状问题 | 修复要求 |
| --- | --- | --- | --- |
| B1 | [internal/ups/protect.sh](../../internal/ups/protect.sh#L8-L9)、[internal/ups/ups.go](../../internal/ups/ups.go#L130)（L175、L183）、[internal/power/auto.sh](../../internal/power/auto.sh#L21) | `protect.sh` 正则只匹配纯整数，驱动上报小数（如 `45.0`）时阈值静默失效；`ups.go` 与 `auto.sh` 硬判 `ups.status == "OL"`，充电（`OL CHRG`）或稳压（`OL BOOST`/`OL TRIM`）时功能不可用 | `ups.status` 统一按空格分词判断包含 `OL` 且不含 `OB`；若保留 `protect.sh`，正则改为 `[0-9]+(\.[0-9]+)?` 并取整 |
| B2 | [internal/storage/inventory.go](../../internal/storage/inventory.go#L40-L48) | `lsblk --json` 对未挂载设备输出 `"mountpoints": [null]` 时反序列化为 `[]string{""}`，导致新盘无法格式化和挂载 | 反序列化后用 `slices.DeleteFunc` 过滤空字符串 |
| B3 | [internal/storage/mount.go](../../internal/storage/mount.go#L33)、[internal/storage/pool.go](../../internal/storage/pool.go#L108) | `strings.Contains(fields[0], target)` 子串匹配导致 `/srv/data` 与 `/srv/data2` 冲突 | 按 `:` 拆分 `fields[0]`，逐段做 `filepath.Clean(part) == target` 或带 `/` 后缀前缀匹配 |
| B4 | [internal/storage/pool.go](../../internal/storage/pool.go#L102-L104) | `/etc/fstab` 末行缺少 `\n` 时，`strings.Replace(before, prev+"\n", "", 1)` 失效导致合池无法编辑或删除 | 替换前规范补齐末尾换行或按行精确移除 |
| B5 | [internal/docker/compose.go](../../internal/docker/compose.go#L61)、[internal/docker/files.go](../../internal/docker/files.go#L84) | `docker compose up -d --wait` 传 `-f -`，导致容器标签 `config_files=-`，破坏 `docker compose ls` 与 Dockge 识别 | 仅 `validate` 使用 `-f -`，`up` 传入落盘后的 `-f /opt/docker/<name>/compose.yml` |
| B6 | [packaging/debian/barenas-helper.socket](../../packaging/debian/barenas-helper.socket#L9)、[internal/api/maintenance.go](../../internal/api/maintenance.go#L19-L66)、[packaging/debian/postinst](../../packaging/debian/postinst#L7-L10) | `MaxConnections=4` 下打开 4 个 `logs?follow=1` 标签页即占满全部助手连接，全站管理功能 503；升级不重启 socket | 在 `Server` 限制并发 `follow=1` 流最多 2 条；将 `MaxConnections` 调高至 16；`postinst` 升级时 `try-restart barenas-helper.socket` |
| B7 | [internal/maintenance/logs.go](../../internal/maintenance/logs.go#L71-L97) | `bufio.Scanner` 遇 >64 KiB 日志行报 `ErrTooLong` 退出读循环，`Stream` 内部 `cancel()` 杀不掉绑定外层 `ctx` 的 `journalctl`，`cmd.Wait()` 死锁 200s | 改用 `bufio.Reader` 逐行读取并截断超长行；在 `Stream` 内部 `ctx` 取消时主动 `cmd.Process.Kill()` |
| B8 | [internal/power/auto.sh](../../internal/power/auto.sh#L19-L21)（L124–137） | 装了 `nut-client` 未配 `nut-server`、插入 USB 盘（`TRAN=usb`）、或硬盘带历史 SMART 告警位时均误拦截自动关机 | `upsc` 仅在 `nut-server.service` / `nut-monitor.service` 运行时查询；跳过非 SATA 的 USB `sd*` 设备；`smartctl` 仅检查低 3 位错误掩码 `(rc & 7) != 0`（保留 `90` 待机跳过） |
| B9 | [internal/power/idle.go](../../internal/power/idle.go#L173) | 物理拔出曾配置过休眠的硬盘后，失效 WWN 残留在 `timers` 中使 `len(timers) != 0` 恒成立，WebUI 永久无法保存休眠设置 | 允许保存时清理当前已不存在的失效 WWN（仍拒绝无法识别的外部 `HD_IDLE_OPTS` 语法） |
| B10 | [internal/native/](../../internal/native/service.go)、[internal/power/idle.go](../../internal/power/idle.go#L215-L225)、[internal/ups/ups.go](../../internal/ups/ups.go#L263-L273)、[internal/ups/setup.go](../../internal/ups/setup.go#L108-L147)、[internal/storage/mount.go](../../internal/storage/mount.go#L70-L83)、[internal/api/shares.go](../../internal/api/shares.go)、[internal/api/ups.go](../../internal/api/ups.go#L11-L40) | 5 处原子写实现不一致（power/ups 缺 `f.Sync()` 且留 `0600` 权限）；回滚复用已取消的 `ctx`；`setup.go` 失败遗留 `.barenas.bak` 阻塞重试；7 处重复 `systemctl` 布尔封装；`shares.go` 与 `s.manage` 重复且 `POST /ups`、`/power` 空体 `{}` 误走 `"list"` 返回 204 | 收拢统一 `native.WriteFile`（含 `Chmod` + `Sync` + `Close` + `Rename`）与 `native` 命令封装；回滚均改用独立超时上下文；修复 `setup.go` 与 `mount.go` 备份文件清理；合并 `shares.go` 进 `s.manage` 并仅在 `GET` 时设 `Action: "list"` |
| B11 | [internal/native/service.go](../../internal/native/service.go#L9-L18) | `ServiceState` 把 `activating`、`reloading`、`deactivating` 均归入 `default` 误报 `failed=true` | 仅对明确 `failed`（或异常未知值）返回 `failed=true`，过渡态不标失败 |
| B12 | [internal/api/auth.go](../../internal/api/auth.go#L110-L226)、[internal/api/server.go](../../internal/api/server.go#L93-L119)、[internal/monitor/services.go](../../internal/monitor/services.go#L25-L30)、[internal/api/volume.go](../../internal/api/volume.go#L17-L29) | 登录/改密持有全局 `s.mu` 跑 Argon2id 阻塞全站 SSE；每次 `X-BareNAS-Active: 1` 请求均 `fsync` 账号文件；`SIGTERM` 直接 `Close()` 打断在途请求；`Capacity` 缺无符号下溢防护；只读 `exchange` 忽略客户端断开 | Argon2id 移出 `s.mu`；90 天会话续期改为距离过期不足 89 天才落盘；退出时带超时调用 `Shutdown`；`Capacity` 校验 `fs.Bsize > 0 && fs.Bfree <= fs.Blocks`；只读 `exchange` 绑定 `r.Context()` 关闭连接 |

---

## 第三批：前端性能优化与交互 Bug 修复（F1–F6）

| 编号 | 位置 | 现状问题 | 修复要求 |
| --- | --- | --- | --- |
| F1 | [web/src/main.tsx](../../web/src/main.tsx#L531-L534) | `Dashboard` 订阅完整 `["overview"]` 快照，每 2 秒 SSE 推送触发全应用与活动页面/弹窗全量重渲染 | `Dashboard` 改用 `select: (s) => s.version` 只订阅静态版本号，将完整 `overview` 订阅下沉至 `Overview` 组件内部 |
| F2 | [web/src/main.tsx](../../web/src/main.tsx#L848)、[web/src/Shares.tsx](../../web/src/Shares.tsx#L86) | `<Shares key={tab} tab={tab!} />` 中 `tab` 未使用，导致每次切换共享页签卸载重挂并重复拉起特权助手 | 移除 `key={tab}` 与无用 `tab` prop |
| F3 | [web/src/api.ts](../../web/src/api.ts#L63-L71) | `path === "docker"` 漏掉 `docker?presets` 导致预设页仅 15s 超时；非 JSON 响应抛裸 `SyntaxError` 绕过 401 处理；缺 `error` 字段时错误提示回退为 `"设置已更新"` | 改为 `path.startsWith("docker")`（并匹配 D1 组件安装超时）；安全解析 JSON 并使用真实错误兜底文案 |
| F4 | [web/src/Logs.tsx](../../web/src/Logs.tsx#L35-L112)、[web/src/main.tsx](../../web/src/main.tsx#L654)、[internal/api/maintenance.go](../../internal/api/maintenance.go#L34-L55) | 从 `#logs/idle` 点侧栏无法切回默认日志；卸载中断时 `logsLoading` 泄漏；跟随模式 195s 重连会清屏；安静日志源因后端未先 `Flush()` 一直卡在 Loading | 修正侧栏切换判断并同步 `initialSource`；cleanup 中重置 `loading(false)`；重连不清空已有日志；后端 `Follow` 模式先 `rc.Flush()` 响应头 |
| F5 | [web/src/Storage.tsx](../../web/src/Storage.tsx#L746)、[web/src/Power.tsx](../../web/src/Power.tsx#L480-L552)、[web/src/UPS.tsx](../../web/src/UPS.tsx#L247-L255) | `NumberInput` 未设 `allowNegative={false}`，输入 `"-"` 生成 `NaN` 绕过前端校验并提交 `null` | 补充 `allowNegative={false}` 并在状态更新/校验处检查 `Number.isFinite` |
| F6 | [web/src/main.tsx](../../web/src/main.tsx#L585)（L637–641、L890）、[web/src/style.css](../../web/src/style.css#L446-L451)、[web/src/en.ts](../../web/src/en.ts#L206-L207)、[web/src/Storage.tsx](../../web/src/Storage.tsx#L388) | `expire()` 退出未清 `["components"]`/`["maintenance"]` 缓存；`popstate` 多余依赖 `t`；重复 `prefers-reduced-motion` 规则；`en.ts` 两处尾部空格；冗余 `<Modal centered>` | `expire()` 改用 `queries.clear()`；清理多余依赖、重复 CSS、尾部空格及冗余 `centered` |

---

## 第四批：自动化测试补齐与验收清单

### 新增单元测试要求
1. **脚本与保护逻辑**：为简化后的 `auto.sh`（时段窗口、在线设备、`OL CHRG`、未启用 NUT/USB 盘/SMART 掩码）与 UPS 保护逻辑（含浮点电量/续航或 NUT 原生阈值生成）补充自动化测试。
2. **存储边界**：为 `inventory.go`（`"mountpoints": [null]`）、`mount.go` / `pool.go`（`/srv/data` vs `/srv/data2` 前缀、无尾换行 `fstab`）补充单元测试。
3. **鉴权与控制接口**：为 `auth.go` 补充 `PUT /password`（错误旧密码、限速、改密撤销会话）、`DELETE /sessions` 及本机 CLI 重置测试。
4. **日志与服务状态**：为 `logs.go` 补充 >64 KiB 单行与写入中断清理测试；为 `native/service.go` 补充 `activating`/`reloading`/`failed` 测试；为简化后的 `native/install.go` 白名单校验与 `docker.PrepareSource` 补充测试。

### 验收标准
- 通过 `gofmt`、`go vet`、`go test -race ./...`、`tsc --noEmit`、`vite build`、Prettier 及 `.deb` 打包与 systemd 单元校验。
- 在 Debian 13 虚拟机复测：
  - 组件安装（白名单校验、Docker 源创建、错误提示、总览不因初始 `hd-idle` 误报异常）；
  - 电源策略与交互简化（全局策略与常规表单一步落盘，不再存在 `POST /preview/{module}` 路由；拔盘后可编辑休眠、无 qBittorrent 联动、从 dev.27 升级后不锁死电源页）；
  - UPS（`OL CHRG` 状态与断电保护触发、卸载后独立运行）；
  - 存储与 Docker（空白新盘格式化、`/srv/data` 与 `/srv/data2` 并存、`docker compose ls` 正确显示 `compose.yml` 路径、qBittorrent 深度初始化保持不变）；
  - 前端性能复测（静置非总览页 2s SSE 推送不再触发页面重渲染，切共享标签不重复调后端，开多日志标签不阻塞管理接口）。

## 实施与隔离验收记录

Debian 13 amd64 开发包 `barenas_0.1.0~dev.28_amd64.deb` 的 SHA-256 为 `66e009f4803c0cbe2dc8f64a6db28471c122546077f228877d8038c6a75d0c94`。复测使用 WSL 内的隔离网络、临时状态目录和 QEMU 临时磁盘。常驻服务仍为 dev.27。

### 决策与操作边界

- 按用户确认的三档方案实施。普通挂载与合并空间使用 `POST /storage`，后端在锁内复核设备、占用、原生配置及版本。仅格式化生成计划。已验证通用预览路由返回 404，直提交格式化、空策略请求和跨会话令牌均被拒绝。
- `/etc/default/barenas-auto` 和 `/etc/nut/barenas-limits` 保存用户参数。systemd 使用本机单元，执行脚本由安装包在配置阶段独立更新到 `/var/lib/barenas-policy`。升级切换 dev.27 单元的执行路径，旧脚本留存但不再被这些单元调用。此升级分支已在台账登记。
- 继续使用 NUT 的设备低电量信号和 upsmon。启用 ignorelb 会忽略设备自身 LB，驱动阈值无法同时表达断电延时和可独立停用的附加策略。定时脚本对附加条件复查两次，再交给 upsmon。未增加常驻进程。
- 自动关机不再读取容器或下载状态。需要保持开机时按[升级说明](release.md#旧版升级)处理。qBittorrent 模板与目录映射未改。

### 自动检查

- gofmt、go vet、go test -race ./...、Prettier、tsc --noEmit、Vite、Debian 打包、包内二进制比对和 systemd-analyze verify 通过。策略脚本测试覆盖跨午夜、在线设备、临近 RTC 闹钟、失效本地时间、USB 跳过、SMART 返回位、复电与浮点阈值。
- Chromium 覆盖中英文、375 与 1280 像素、鼠标和键盘、草稿与复位、改密退出、撤销会话、CLI 重置、非 JSON 401 和无错误字段的响应。修复了清缓存后登录页没有更新，以及多网卡部分成功提示被最后一项错误覆盖的问题。
- 4.2 秒静置窗口内，打开的共享编辑器收到两次总览推送，React 未提交新渲染。独立 UPS 页面测得两次推送共 800 字节、零额外请求、零 React 提交。共享标签切换未重新请求共享接口。
- 常规与减少动效切页的 P95 帧间隔分别为 17.6 和 17.3 ms，dev.27 为 17.6 和 17.2 ms。两种模式均无长任务。无、单、双客户端各静置 4.2 秒，后端 CPU 节拍增量分别为 0、0、0，RSS 分别为 1881、19697、36212 页。短时测量未统计真实磁盘唤醒。

### Debian 13 虚拟机

- 存储覆盖空白盘 XFS 和 ext4、独立挂载、合并增删改、成员保护、相似路径并存、格式化故障与断线、并发令牌、部分挂载失败回滚、SATA 自检与 NVMe 告警。单元测试另覆盖空挂载点与无尾换行的 fstab。
- Samba 覆盖用户新建与改密、共享新建与编辑、访客只读、删除与移除用户、停服确认和重装发现。Docker 覆盖白名单、密钥与源文件、端口及目录冲突、原生项目发现。开发过程中另用离线镜像部署四个预设，逐项核对 compose ls 的绝对文件路径。自制任务验证缓存盘、五个分类及未分类路径，包括 Movie → /storage/Moive。隔离 qBittorrent 还验证了重启续传、满盘恢复和移动后上传。
- 分批验证各模块。最后一次重打包修复 hd-idle 初装后可能触发的 systemd 启动次数限制，复测首次应用、静态检查和浏览器流程。失效 WWN、APT 更新与安装分阶段故障注入均通过。并发打开三个日志流依次返回 200、200、429，管理请求仍返回 200。
- dev.27 升级后可继续修改策略。模拟 UPS 从电池供电恢复至 OL CHRG 后清除断电计时。卸载 BareNAS 并重启后，hd-idle、UPS 定时器与 nut-monitor 仍运行。模拟电池供电且电量为 9.5% 时观测到 FSD OB，虚拟机内关机命令替换为 /usr/bin/true。

公网慢速安装及 600 秒超时、真实 USB UPS、固件唤醒、支持 WOL 的网卡和物理盘休眠仍需[实机验收](hardware.md)。未发布 Alpha。
