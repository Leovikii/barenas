# BareNAS 0.1.0-dev.30 界面反馈、布局文案精简与全栈收口

W15 · Codex · 设计已确认，已完成开发版隔离验收。基线为 [dev.29](dev.29.md)。本轮汇总 dev.30 原定 UI 改进、全栈代码审计发现、Alpha 阻断项清零以及全站文案与布局精简方案，按本页最终决策实施。

## 审核补充

允许初始化空白盘，或重新格式化已卸载、无引用且身份可核验的整盘 XFS / ext4 和 GPT 单一 Linux 数据分区上的 XFS / ext4。已有卷保留布局，仅重建文件系统。空白盘创建 GPT 单分区。保留同窗点击确认和单次令牌，绑定原卷 UUID、设备序号、容量与布局，变更即失效。系统盘、只读、在用、交换、多分区、未知签名和复杂存储拒绝。隔离盘验证重新格式化、未挂载、旧 UUID 失效与保护路径。WebUI 只展示后端判定和结构化结果，提交目标与令牌。原生 lsblk、blkid、wipefs、内核独占打开和 mkfs 检查盘面及占用，助手补充用户确认目标、系统盘及配置引用保护。物理磁盘删除旧五列表头和样式，核查其他分栏标题与实际行的对应关系。

---

## 1. 全局轻提示

现有短消息随文字收窄，2.8 秒后直接消失。保留右下角位置和单条消息，复用 [Notification](https://mantine.dev/llms/core-notification.md) 与 [Transition](https://mantine.dev/llms/core-transition.md)，本轮不新增图标。

- 宽屏初始宽度 320 px，距右、下边缘各 24 px。窄屏两侧各留 16 px，底部通过 `:has(#policy-actions:not(:empty))` 与 `env(safe-area-inset-bottom)` 避开安全区和浮动操作栏。最小高度 60 px，内边距 16 px，正文 15 px、中等字重，长文自然换行。用略亮的底色、`withBorder` 细边框、轻阴影和侧边色条区分层次。
- 成功、信息、注意分别用绿、蓝、黄，文字直接说明结果，如「已解除共享」「IP 已复制」「请手动复制」（[Interfaces.tsx](../../web/src/Interfaces.tsx#L59) 与 [Logs.tsx](../../web/src/Logs.tsx#L171) 复制失败统一改用黄色轻提示，关闭初始化清单的引导提示改为蓝色 5 秒）。失败原因与恢复操作留在原处。仅在请求成功后显示成功提示。
- 从下方 16 px 上移并淡入 200 ms，短消息停留 3 秒，长消息 5 秒，向下淡出 160 ms。退场结束后清除内容。连续反馈原位替换并重新计时，使用自增 ID 防止旧计时器或退场回调清空新消息。减少动效时即时切换。
- 无障碍修复：外层 `<div role="status">` 内嵌的 Mantine `<Notification>` 传入 `role="presentation"`，避免嵌套默认 `role="alert"` 引发读屏双重/抢占播报；不抢焦点、不拦截点击。

## 2. UPS 关机条件（同步清零 Alpha 兼容阻断项）

遵循[版本管理](../../AGENTS.md#版本管理)。使用一个不可取消选择的 [Select](https://mantine.dev/llms/core-select.md)，标题为「关机条件」。新配置默认使用第一项。默认项不代表当前监控已就绪。

| 选项 | 唯一显示的输入 | 电池供电时的触发方式 |
| --- | --- | --- |
| UPS 低电量告警 | 无 | 由 NUT 响应 UPS 低电量信号 |
| 断电时长 | 秒 | 连续断电达到设定时长 |
| 剩余电量 | % | 电量降至设定值或以下 |
| 剩余续航 | 秒 | 预计续航降至设定值或以下 |

- 监控正常时只说明「低电量告警始终触发关机」。监控未就绪（含 `s.Device` 非空但 `!s.Monitor` 的情形）时显示「监控未就绪」，并提供实际可用的设置/恢复入口，消除操作死胡同；市电异常禁用「应用」时就地说明原因。
- 后面三项各自只增加一个提前关机条件，原生低电量保护仍可先触发。复电取消尚未触发的附加条件，缺失读数不得视为零。
- 前端（[UPS.tsx](../../web/src/UPS.tsx)）、后端（[ups.go](../../internal/ups/ups.go)）、策略脚本（[protect.sh](../../internal/ups/protect.sh)）、测试与模拟数据统一单选。默认项只停用附加策略，不停用 NUT。移除「现有组合条件」「任一满足即关机」、组合摘要、专用替换确认和多阈值并行判断。多个正阈值按无效配置处理，只提示「配置不受支持，请重新选择」。不自动选中、改写或迁移，明确选择并应用后才写入。

## 3. 总览布局与性能

dev.29 将 CPU 温度单列大卡，网速与接口之间隔着应用区，窄屏要滚过多张卡才能打开应用。按以下顺序整理，沿用现有字段与入口。

| 区域 | 宽屏 | 窄屏 |
| --- | --- | --- |
| 主机与状态 | 主机名、系统、运行时间同一行，服务异常优先显示，UPS 状态并入主机状态区。初始化清单按原规则置顶 | 允许换行，异常不截断 |
| 核心指标 | CPU 与温度合并，和内存、系统盘组成三列。容量条与数值对齐 | CPU 与内存两列，系统盘通栏。空间不足时单列 |
| 应用 | 标题右侧保留 Docker 入口，最多四列（`md` 用两列避免四应用 3+1 孤立行）。每张卡名称在上，状态在下，状态换行不挤动名称 | 一至两列，优先保留完整名称与状态 |
| 网络与存储 | 两列并排。网络顶部显示实时收发，下方各网口显示地址和协商速率。存储列展示挂载卷及休眠摘要 | 依次纵排，长地址可换行，复制按钮跟随对应地址 |
| 采样时间 | 统一置底 | 同一阅读顺序，避免零散小卡 |

- 同步修正总览细节：
  - 翻译总览 UPS 裸 `"OL"` 为「市电供电」（[main.tsx](../../web/src/main.tsx#L392)）；
  - 补齐 CPU 与内存 `<Progress>` 的 `aria-label`（[main.tsx](../../web/src/main.tsx#L308)）；
  - [Interfaces.tsx](../../web/src/Interfaces.tsx#L101) 速率改为 `d.Speed > 0`，避免虚拟网卡显示 `"-1 Mbps"`；
  - 用 `React.memo` 隔离 `<Checklist>`、`<Apps>`、`<Interfaces>`，避免 2 秒一次的 `overview.updated` 推送连带重渲染非监控子区。
- 无内置应用时隐藏应用区，读取失败与确认为空分开处理。缺温度用「—」，容量避免重复计算合并成员。布局变化不得触发额外探测或唤醒磁盘。

## 4. 展开控件、动态弹窗稳定与全站文案精简

### 4.1 控件与动态弹窗位置稳定
- **系统组件复选框对齐**（[Components.tsx](../../web/src/Components.tsx#L297-L339)）：第一行放复选框、分类标题及安装状态（修复 L318 基础组件缺包时缺少空格导致的 `"请修复基础组件2 / 3"`），第二行起在标题列下放展开按钮和软件包列表；复选框中心对齐标题首行，展开不改变勾选，点击标签不切换详情；给 `More` 的 `IconChevronDown` 补平滑旋转过渡（减少动效即时切换）。
- **动态弹窗顶部稳定**（[theme.ts](../../web/src/theme.ts#L24)、[Storage.tsx](../../web/src/Storage.tsx#L1031)、[Docker.tsx](../../web/src/Docker.tsx#L378)、[Shares.tsx](../../web/src/Shares.tsx#L249)）：短且高度稳定的确认窗保持 `centered`；动态表单弹窗（`VolumeEditor`、`Shares` 编辑、`Docker` 部署/编辑）改用 `centered={false}` + 稳定 `yOffset`（如 `8vh`）+ 仅正文区滚动，避免切换模式、勾选未挂载成员或显示校验提示时整窗跳动或把标题/关闭按钮滚出视口。
- **弹窗焦点与禁用态修复**：
  - [Storage.tsx](../../web/src/Storage.tsx#L997) 与 [Docker.tsx](../../web/src/Docker.tsx#L496) 仅在危险确认步（格式化或删除/卸载确认）给「返回/取消」加 `data-autofocus`，非破坏性新建/部署表单不再默认聚焦「取消」；
  - [Docker.tsx](../../web/src/Docker.tsx#L439-L482) 部署/重部署进行中时禁用 `<Select>` 与「取消」按钮，并补充 `useLeavePrompt`；
  - [Components.tsx](../../web/src/Components.tsx#L218-L235) `useAction` 从确认面板返回表单时恢复焦点。

### 4.2 控件、布局与文案
- **消灭全站“隐形按钮”（禁止用无边框 `variant="subtle"` 做跳转/操作按钮）**：
  - 凡页面跳转或业务动作按钮，统一改用 **`variant="default"` 或 `variant="light"`**，跳转类按钮右侧统一加线性箭头图标 `IconArrowRight`（仅纯图标 `ActionIcon` 与带展开箭头的 `More` 保留轻量样式）；
  - 具体整改点：[Storage.tsx](../../web/src/Storage.tsx#L969)（L982 受阻红框内「文件共享」「Docker」改为 `<Group gap="xs" mt="sm">` 包裹的边框按钮）、[Storage.tsx](../../web/src/Storage.tsx#L278)（物理磁盘「存储空间」改为带边框按钮）、[main.tsx](../../web/src/main.tsx#L255)（L261、L268 初始化清单跳转、L391 总览状态摘要）及 [Docker.tsx](../../web/src/Docker.tsx#L147)（总览应用区 Docker 入口）。
- **磁盘管理 — 物理磁盘卡片拆分「属性标签区」与「底部操作区」**（[Storage.tsx](../../web/src/Storage.tsx#L28-L38)、[L220-L295](../../web/src/Storage.tsx#L220-L295)）：
  - **首行**：型号（粗体）+ `/dev/sda`（次要灰字），右侧容量；
  - **属性标签行**：用紧凑 `Badge` 横排展示文件系统（`xfs` / `ext4` / `空白`）、挂载路径（`/srv/disk1` 或 `未挂载`）及受限状态（2–4 字短标签：`系统盘`、`只读`、`分区受限`、`缺少标识`、`容量不足`、`不支持`，清除旧表头与失效的空白盘限制提示）；
  - **底部栏**：左对齐 `WWN`，右对齐清晰同高的按钮组——已挂载或已有文件系统时显示 **`[存储空间 →]`**（`variant="default" size="xs"`），旁边放 **`[格式化]`**，不再把长句、文字按钮与禁用按钮混挤在 `130px` 窄列里。
- **存储弹窗 — 重构「解除合并 / 卸载」受阻与成员展示**（[Storage.tsx](../../web/src/Storage.tsx#L950-L995)）：
  - 保留成员区顶部只写一次小标题「保留独立挂载」，下方用紧凑两列行展示路径与容量 `Badge`，不再每行重复前缀；
  - 受阻依赖红框按来源类型归组，用语义 `Badge` 替代重复前缀句（如 `Badge(共享)` `Media` `/srv/media/Media`、`Badge(容器)` `qbittorrent` `/srv/media`），顶部一句精简标题（`请先解除以下引用`），底部放清晰的带边框跳转按钮 **`[前往文件共享 →]` `[前往 Docker →]`**；存在受阻项时清晰区分「重试」与主确认按钮状态，避免红框报错同时底部亮着粉色「确认解除合并」。
- **存储空间 — 合并卡片与表单文案精简**（[Storage.tsx](../../web/src/Storage.tsx#L505-L535)、[L770](../../web/src/Storage.tsx#L770)、[L930](../../web/src/Storage.tsx#L930)）：
  - 删除合并空间卡片上连续重复的两句“卸载成员前请先移出成员或解除合并”，策略与最小剩余空间改用紧凑 `Badge`（如 `优先保留目录`、`保留 ≥ 10 GiB`）；
  - 挂载目录提示收短为 `"/srv/ 后接字母、数字或下划线"`（仅格式非法时提示长度与开头规则）。
- **文件共享 — 删除 Windows 网络发现常驻说明 & 权限标签化**（[Shares.tsx](../../web/src/Shares.tsx#L358-L396)）：
  - 移除「Windows 网络发现」底下的常驻说明文本 `"让 Windows 在网络中发现此设备，通过 IP 访问无需开启"`，仅在 `!s.discoveryInstalled` 时显示「未安装」，与左侧「Samba 服务」对称；
  - 共享目录卡片的「只读」「读写」权限行改用 `Badge` 标签配用户名，替代扁平 `<small>` 文本；解除共享确认窗改用结构化 `<Stack>` 换行替代 `—` 长串拼接。
- **磁盘管理 — 取消 SMART 自检记录折叠控件并统一卡片排版**（[Storage.tsx](../../web/src/Storage.tsx#L131-L135)、[L330-L439](../../web/src/Storage.tsx#L330-L439)）：
  - 移除 SMART 页的 `<More label="自检记录">` 折叠控件，改为普通键值行 **`最近自检`**，直接展示最新 1 条结果 `h.Tests[0]`（无记录显示 `—`）；
  - 缺 `smartmontools` 时按钮文案从「读取健康信息」改为明确的「安装 smartmontools」；
  - 统一所有 SMART 指标共用同一网格，时间戳（`上次采样` / `采样于`）统一置于卡片底部；合并 N 块盘的 `services` 重复失效刷新（L311）。
- **密码规则调整与文案精简**（[main.tsx](../../web/src/main.tsx#L132)（L159、L933、L954）、[auth.go](../../internal/api/auth.go#L133-L134)（L210–211）、[Shares.tsx](../../web/src/Shares.tsx#L307)）：
  - **WebUI 管理员最短密码长度由 8 改为 4**（首次创建管理员与修改管理员密码的前端校验、提示文案、后端 `POST /setup` 与 `PUT /password` 校验及对应双语词条、测试同步调整为「至少 4 位」）；
  - Samba 共享用户密码保留 8 位下限，提示文案精简为「至少 8 位」（移除生硬的“字节”和单行输入框无意义的“不能包含换行”说明，后端校验不变）。
- **输入空值、禁用提示与报错补全**：
  - [Power.tsx](../../web/src/Power.tsx#L427)（L442）与 [UPS.tsx](../../web/src/UPS.tsx#L307-L308) 清空 `NumberInput` 时不再强写为 `0`（遵循 dev.29 §4）；[Storage.tsx](../../web/src/Storage.tsx#L853-L866) 最小剩余空间为空时就地报错；
  - [Power.tsx](../../web/src/Power.tsx#L281-L413) 补齐 `disabled` 传递；全取消重复星期（Power）或未勾选任何权限（Shares）导致按钮禁用时补一行就地说明；
  - [Maintenance.tsx](../../web/src/Maintenance.tsx#L33) 与 [UPS.tsx](../../web/src/UPS.tsx#L65) 有缓存时刷新失败仍展示错误；`Maintenance.tsx` 非成功结果补语义色；
  - [Docker.tsx](../../web/src/Docker.tsx#L91-L110)（L274–281、L468–479）：区分已部署但容器被外部删除与真正「名称冲突」；重部署变更提示仅列出实际变化的路径并标明字段名；修正 `link()` 的 IPv6 方括号比较与完整 IPv4 正则。
- **CSS、主题与无障碍收口**（[style.css](../../web/src/style.css)、[main.tsx](../../web/src/main.tsx#L591)、[en.ts](../../web/src/en.ts)）：
  - 移除 `style.css:232` 硬编码 `border-radius: 14px`，回归主题 `md`（8 px）；
  - `button:focus-visible` 补 `outline-offset: 2px`，避免粉色实底主按钮聚焦轮廓隐身；
  - `.content` 恒定保持 `display: flex; flex-direction: column` 并用 CSS 变量区分宽窄屏顶栏高度，消除底栏出现时的微小跳动；
  - `main.tsx:591` 改为 `aria-current={page === key ? "page" : undefined}`；
  - 合并 `style.css` 重复选择器与媒体查询；清理 `en.ts` 中废弃键（`附加保护`、`复用`、`已部署`、`删除`、`请先卸载`、已删提示及 UPS 组合键）。

## 5. 侧栏未应用圆点误报（已确认根因）

- **已确认修改后标记残留的原因**：[draft.tsx](../../web/src/draft.tsx#L56-L61)（L194–214）中 `useField` 将草稿存在 `memory.values`，却只在 `useMark` 的 `useLayoutEffect` 中依赖下一次渲染同步 `marks`。在 [Storage.tsx](../../web/src/Storage.tsx#L601-L616)（L652–656）中，`VolumeEditor` 取消和**每次成功保存/格式化后**都在同一事件批处理中调用 `reset(); close();`，父组件立刻卸载 `VolumeEditor`，导致 `useMark(id, false)` 从未执行，侧栏圆点与 `beforeunload` 提醒永久残留。
- **连带修复**：
  - 在 `useField` 的 `edit` 与 `reset` 内**同步**调用 `memory.mark(id, next !== undefined)`，保证草稿与标记原子一致；
  - [main.tsx](../../web/src/main.tsx#L839) 为 `<Storage>` 添加 `key={page}`，避免在「磁盘管理」与「存储空间」直接切换时 `useMemory` 串键；
  - [UPS.tsx](../../web/src/UPS.tsx#L76) 设备消失后清理失效草稿，防止残留空设备圆点。

| 回归场景 | 预期 |
| --- | --- |
| 从干净状态反复打开新建、编辑、格式化和部署弹窗，用取消、关闭按钮、Esc 或允许的遮罩关闭 | 无新增圆点、底栏、离开警告或写请求 |
| 修改后恢复原值、明确放弃或成功保存/格式化后立即关闭 | 对应标记立即清除，不等刷新或再次进入 |
| 保存失败、取消放弃、跨页保留非敏感草稿 | 实际修改仍在，所属页面与子标签标记一致 |
| 同页多份草稿或其他页已有修改，仅关闭其中一个弹窗 | 只清除已放弃的那一份，父级仍按剩余草稿汇总 |

## 6. 后端审计与修复范围

| 编号 | 位置 | 问题 | 修复要求 |
| --- | --- | --- | --- |
| K1 | [postinst](../../packaging/debian/postinst#L11-L26)、[build.sh](../../packaging/debian/build.sh#L8-L17) | `postinst` 含 dev.27 专用 `PRE_RELEASE_COMPAT` 迁移分支；`build.sh` 对含 `~` 的版本跳过检查导致 `0.1.0~alpha.1` 漏检 | 删除 `postinst` 迁移分支；`build.sh` 对所有版本（含开发版和 Alpha）无条件拦截 `PRE_RELEASE_COMPAT` |
| K2 | [redeploy.go](../../internal/docker/redeploy.go#L25)（L42–53、L167–170）、[files.go](../../internal/docker/files.go#L71-L74) | `published` 正则不支持 `/udp`、`/tcp` 后缀，SSH 改 qBittorrent UDP 端口误判 `conflict`；`checkUI` 共用 `up` 剩余超时，慢拉镜像后不足 65s 误报 VueTorrent 未就绪 | 正则兼容可选 `/(tcp\|udp)` 后缀；`up` 完成后为 `checkUI` 分配独立 65s 超时上下文 |
| K3 | [targets.go](../../internal/storage/targets.go#L97-L103) | `apt remove samba`（未 `--purge`）残留 `smb.conf` 但删掉 `testparm`，永久阻塞卸载卷与编辑合池 | 检查 `/usr/sbin/smbd`（或 `/usr/bin/testparm`）是否存在，未安装 Samba 时不因残留配置阻断 |
| K4 | [interfaces.go](../../internal/monitor/interfaces.go#L38-L45) | 未过滤 `!ip.IsLinkLocalUnicast()`，总览网口泄露不可直接复制使用的 `fe80::` 且绕过虚拟网卡过滤 | 增加 `!ip.IsLinkLocalUnicast()` 过滤 |
| K5 | [volume.go](../../internal/storage/volume.go#L54-L85) | `formatBlock()` 仅查直接子设备，LVM/LUKS 系统盘误报 `unknownfs` 而非 `system` | 递归遍历 `lsblk` 后代挂载，准确归类为 `system` |
| K6 | [auth.go](../../internal/api/auth.go#L133-L134)（L210–211） | WebUI 管理员密码下限为 8 字节，偏严 | 将 `POST /setup` 与 `PUT /password` 最短密码下限放宽为 4，并同步更新错误提示与前端/单测 |

---

## 实施与隔离验收记录

测试包为 `barenas_0.1.0~dev.30_amd64.deb`，程序版本为 `0.1.0-dev.30`。SHA256 为 `8a4f7e8d5b73a46c5dec3be3ea006edfb02a13eeb2a765f8613e28526e19ff0f`。安装与数据风险见[使用说明](release.md)。上文代码位置为审计时的基线位置。

### 格式化与原生工具分工

- 前端依据后端的 `canFormat`、`blocked` 与连接状态展示入口和原因。预览只发送卷参数，已有卷传原 UUID，执行只发送令牌。网页不执行命令，不推断设备是否安全。
- [受限助手](../../internal/storage/volume.go)用 lsblk 的设备树和 udev 元数据识别目标。对已有卷用 blkid 核对实际文件系统及 UUID，用 wipefs 只读核验签名，检查内核占用与 fstab 引用。对支持的原卷直接调用 mkfs，不重建分区。仅空白盘调用 sfdisk。写入后验明新 UUID 并保持未挂载。
- [存储交互](../../tests/storage.cjs)及[故障注入](../../tests/storage_errors.py)在一次性 Debian 13 虚拟盘验证 XFS、ext4 初始化和原位重建。原分区 UUID 保持，文件系统 UUID 更新。整盘和单分区从 ext4 改为 XFS 均通过。挂载中、旧 UUID、预览后新增 fstab 引用、跨会话及重复令牌被拒绝。并发只成功一次。模拟分区失败、格式化失败及执行中断线均未自动重试。
- 覆盖合并、混合挂载失败回滚、成员移除、解除合并、重启与缺盘恢复、文件校验、SMART 休眠缓存和恢复。保留硬盘休眠、容器表及维护任务的实际列头，移除物理磁盘旧表头与相关样式。
- 虚拟机验证了卸载 smbd 后残留的 Samba 配置不会阻断合并空间编辑。网卡同时配置普通 IPv4 和链路本地地址时，总览保留普通地址并过滤链路本地地址。

### 自动检查与界面

- gofmt、Prettier、TypeScript、Vite、Go race、vet、systemd 单元、四个 Compose 模板、关机与 UPS 策略脚本均通过。安装脚本不再提取旧策略。开发包、Alpha 与正式包均执行兼容标记检查。
- [浏览器回归](../../tests/smoke.cjs)覆盖 375 / 1280 px、中文和英文、九页导航、键鼠、减少动效、IP 复制提示、组件展开与存储表单切换（偏差不超过 1 CSS px）、草稿复位和取消。未修改时打开再关闭弹窗没有出现新圆点。原先偶发的纯打开关闭误报未单独复现。
- 同一浏览器测试下，dev.29 与 dev.30 的常规动效帧间隔 P95 分别为 17.6 / 18.2 ms，减少动效为 17.2 / 19.0 ms。两版均无长任务及超过 25 ms 的帧。双客户端采样的后端 CPU 时钟计数为 0 / 1，驻留页数 36303 / 36353，回环流量 2698 / 2644 字节。测试与虚拟机并行，单次观测不作为性能提升证据。
- 全新安装、同包重装、端口冲突恢复、dev.29 升级、CLI、本机会话、Samba 权限与缺盘、网络发现独立开关、Docker 原生维护和卸载后重新发现通过。

### UPS 与应用

- [UPS 交互](../../tests/ups.cjs)和[虚拟机验收](../../tests/debian.py)先应用电量，再切换为仅 NUT 保护、断电时长。模拟断电与恢复后明确改选剩余电量，确认另外两个阈值为零。卸载 BareNAS 并重启后，NUT 模拟设备报告电量低于阈值，状态进入 FSD。测试机将关机命令替换为无操作程序，未触发宿主机关机。多阈值输入拒绝，缺失读数不触发。
- [Docker 验收](../../tests/docker.cjs)在离线虚拟机部署 Dockge、qBittorrent、OpenList 和 PeerBanHelper，核对挂载、模板路径、原生 Compose、过期修订拒绝、重部署失败回滚、卸载保留。检查 VueTorrent 页面、静态资源和认证 API，覆盖 Mod 缓存命中与首次启动缺缓存。qBittorrent 本地文件移动、上传与恢复通过。未验证公网拉取最新镜像。

### 未验证范围

实体 NAS、物理磁盘断电、真实 UPS 断电关机、固件唤醒及 Windows 客户端发现待[实机验收](hardware.md)。未升级开发机常驻服务。开发包隔离验收不替代首个 Alpha 候选包验收。
