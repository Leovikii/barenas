# BareNAS 中英术语表

简体中文与英语共用页面层级、操作语义和风险提示。英文使用句首大写，产品名和缩写保留原样。页面标题用名词，按钮直接写动作。相邻控件能表达的信息不再写成副标题。

## 导航

侧栏无分组标题，平铺六个一级页面：

| 页面 | English | 顶部标签 |
| --- | --- | --- |
| 总览 | Overview | — |
| 存储管理 | Storage | 物理磁盘 Physical disks / 合并存储 Merged storage |
| 文件管理 | Files | 文件浏览 Browse / 文件共享 Sharing |
| Docker | Docker | — |
| 电源管理 | Power | UPS UPS / 定时开关机 Auto power / 网络唤醒 Wake-on-LAN |
| 系统设置 | Settings | 常规设置 General / 系统维护 Maintenance / 系统日志 System logs |

## 控件与状态

| 简体中文 | English | 用法 |
| --- | --- | --- |
| 语言 / 跟随系统 | Language / System default | 语言名称固定为 简体中文 和 English |
| 创建管理员 / 登录 / 退出登录 | Create admin / Sign in / Sign out | WebUI 唯一管理员与会话 |
| 确认密码 | Confirm password | 首次建号密码二次校验 |
| 唤醒重复星期 | Wake on | RTC 唤醒日期 |
| 已启用 / 未启用 / 已占用 | Enabled / Disabled / Occupied | 定时唤醒 RTC 状态（常态三态加外部闹钟冲突态） |
| 统一权限 / 正在统一权限 | Align permissions / Aligning permissions | 将已挂载数据卷下目录和文件的属组统一为 users 并设为组可读写 |
| 放弃修改并离开 | Discard changes and leave | 放弃敏感草稿并继续导航 |
| 筛选日志 / 清空视图 | Filter logs / Clear view | 仅影响当前视图 |
| 查看日志 | View logs | 顶栏活跃任务失败浮层中的日志跳转按钮 |
| 初始化清单 / 重新显示引导 | Setup checklist / Show setup checklist | 总览顶部可关闭的新手引导清单与设置页重开入口 |
| 修改密码 / 退出所有设备 | Change password / Sign out all devices | 账号菜单 |
| 电源操作 / 睡眠 / 重启 / 关机 | Power actions / Sleep / Reboot / Shut down | 顶栏全局主机电源菜单（区分服务重启 Restart） |
| 已连接 / 连接中 / 未连接 | Connected / Connecting / Disconnected | 区分重连和离线 |
| 新建 / 编辑 / 保存 / 应用 | New / Edit / Save / Apply | 保存配置，应用变更 |
| 预览 / 确认 / 取消 | Preview / Confirm / Cancel | 高风险操作保留目标和后果 |
| 继续编辑 / 放弃修改 | Keep editing / Discard changes | 仅在覆盖已有编辑内容时就地显示 |
| 启动 / 停止 / 重启 | Start / Stop / Restart | 改变当前运行状态 |
| 运行中 / 已停止 | Running / Stopped | Docker 和 Samba 服务开关联动开机启动 |
| 独立 / 合并 / 合并成员 | Independent / Merged / Merged members | 已挂载文件系统、mergerfs 入口及底层成员 |
| 新建合并 | New merged storage | 仅选择已挂载的独立卷创建 mergerfs 合并池 |
| 休眠日志 | Standby logs | 从物理磁盘快捷跳转至系统日志并筛选 hd-idle |
| 休眠设置 | Standby settings | 物理磁盘卡片打开单盘休眠配置弹窗的按钮与弹窗标题 |
| 休眠中 | In standby | 物理磁盘测得已停转待机时的独立状态徽章（运转中省略） |
| 空闲 {minutes} 分钟休眠 | Standby after {minutes} min | 物理磁盘已启用休眠规则时的策略徽章（未启用省略） |
| 开始自检 | Start self-test | UPS 电池短测确认弹窗的确认按钮动词 |
| 前往创建用户 | Go to create user | 文件共享缺少共享用户时的直达引导按钮 |
| 尚未创建共享用户 | No share users yet | 共享权限引导 |
| 尚未挂载数据盘 | No mounted data disks | qBittorrent 下载目录引导 |
| 前往物理磁盘 | Go to physical disks | 缺少已挂载数据卷时的直达引导按钮 |
| 阈值 | Threshold | UPS 提前关机条件的触发值 |
| 自定义 | Custom | 预设数值下拉中原地切换为自定义整数输入的选项 |
| 选择预设 | Choose preset | 自定义数值框右侧一键切回并展开预设下拉的无障碍名称 |
| 关于 | About | 系统设置中的版本、自更新与项目署名卡片 |
| 软件更新 / 检查更新 / 更新 | Software update / Check for updates / Update | 按需检查与执行原生 .deb 自更新 |
| 包含预览版 | Include prereleases | 检查更新时是否包含 Alpha / Beta 等预发布版本 |
| 当前已是最新版本 / 发现新版本 | Up to date / Update available | 自更新检查结果状态 |
| 确认更新 | Confirm update | 自更新单层确认弹窗的确认动作 |
| 重映射扇区 / 待处理扇区 / 不可校正扇区 | Reallocated sectors / Pending sectors / Uncorrectable sectors | SATA SMART 05、C5、C6 |
| 挂载点 / 挂载 / 卸载 | Mount point / Mount / Unmount | 卸载卷不删除文件 |
| 已挂载 / 未挂载 | Mounted / Unmounted | 按实际挂载显示 |
| Windows 网络发现 | Windows network discovery | 随 Samba 启停 |
| 子目录（选填） | Subfolder (optional) | 留空时共享所选挂载根目录 |
| 解除共享 | Stop sharing | 仅移除共享定义，保留目录和文件 |
| 存储空间 / 新建文件夹 | Storage spaces / New folder | 文件浏览根视图（磁盘卡片）与目录创建 |
| 移动 / 复制 / 移动到此处 / 复制到此处 | Move / Copy / Move here / Copy here | 文件浏览吸底浮动栏后台迁移操作 |
| 覆盖同名文件 | Overwrite existing files | 默认关闭。同名目录始终合并，开关只影响同名普通文件 |
| 共享用户 | Share users | 文件共享页下方的用户分区 |
| 合并池重叠 | Pool overlap | 合并池与其自身成员盘间禁止互迁的状态标记 |
| 解除合并 | Unmerge | 保留各成员挂载和原有文件 |
| UPS 低电量告警 | UPS low battery alert | 默认项，仅使用 NUT 原生保护 |
| 断电时长 / 剩余电量 / 剩余续航 | Time on battery / Battery charge / Remaining runtime | 单选附加条件 |
| 关机条件 | Shutdown trigger | 仅选一项，保留 NUT 原生保护 |
| 低电量告警始终触发关机 | A low battery alert always triggers shutdown | 仅在监控就绪时显示 |
| 监控未就绪 | Monitoring not ready | 不宣称保护已生效 |
| 配置不受支持，请重新选择 | Unsupported configuration. Select a new trigger. | 不自动转换 |
| 格式化 | Format | 清除整盘分区并重建 GPT 单分区，展示 WWN 和数据丢失风险，无需手输 |
| 分区受限 | Unsupported layout | 不满足单一 Linux 数据分区条件 |
| 休眠 / 短测 / 长测 | Standby / Short test / Extended test | 机械盘状态与原生 SMART 历史记录 |
| 禁止 / 只读 / 读写 | No access / Read only / Read/write | 文件共享权限 |
| Compose 项目 / 镜像 / 容器 | Compose projects / Image / Container | 按项目部署，拉取镜像，运行容器 |
| 下载缓存 / 下载目录 | Download cache / Download folder | 未完成文件与完成文件分开 |
| 应用 / 内置应用 / 其他容器 | Apps / Built-in apps / Other containers | 总览与 Docker 分区，提交变更的「应用」仍为 Apply |
| 打开 / 重新部署 | Open / Redeploy | 打开内置应用 WebUI，或按修改后的存储参数重新部署 |
| 发布端口 | Published ports | 区分宿主端口、容器端口及协议 |
| 网络接口 / 连接状态 / 协商速率 | Network interfaces / Link status / Link speed | 区别于实时收发速率 |
| 复制 IP 地址 | Copy IP address | 复制单个地址 |
| 部署 / 已部署 | Deploy / Deployed | 新建标准 Compose 项目 |
| 网络唤醒 / 断电保护 | Wake-on-LAN / Outage protection | 区分 WOL、RTC 计划与 UPS 保护 |
| 市电供电 / 电池供电 | On mains / On battery | UPS 电源来源 |
| 不可用 / 未知 | Unavailable / Unknown | 缺失数值用 —，不填零 |

## 维护

- 新文案同步更新 [WebUI 词表](../web/src/en.ts)。固定文本使用 `t`，已知接口提示与状态在显示时使用 `msg`。动态内容使用完整句子和具名占位符。新增后端提示同时检查英文路径。
- 保持用户名、磁盘标识、路径、命令、配置、日志正文和原生工具输出原样。翻译不得改变请求值、权限、计划时间或确认口令。
- 错误先说问题，再写可执行的下一步。例如「配置已变化，请刷新」与 “Configuration changed. Refresh.”。危险提示明确影响对象，如「格式化将清除盘上数据，无法撤销」与 “Formatting permanently erases all data on this disk.”。

## 系统组件

| 简体中文 | English |
| --- | --- |
| 系统组件 | System components |
| 基础组件 | Core components |
| 存储管理 | Storage management |
| 电源管理 | Power management |
| 确认安装 | Confirm installation |
| 复位 | Reset |
| 查看软件包 / 查看差异 | View packages / View changes |
| 自动休眠 / 空闲时间 | Automatic standby / Idle time |
| 启动服务 / 停止服务 | Start service / Stop service |
| 收起 | Collapse |
| 确认应用 | Confirm changes |
| 安装组件 | Install components |
| 有未应用的修改 | Unapplied changes |
| 保存 / 继续 | Save / Continue |
| 确认部署 | Confirm deployment |
