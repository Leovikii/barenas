# 0.1.0-dev.25 原生默认行为

W10 由 Codex 实施，目标为 0.1.0-alpha.1。安装包 `barenas_0.1.0~dev.25_amd64.deb`，SHA-256 为 `7eca654e63c89e44daf866b30e5f6b03a00645dfe1071b1bdafaccab0be963b2`。

## 变更

- [全局规范](../../AGENTS.md)明确上游默认行为优先。安装 Docker、Samba 等组件时由软件包和系统策略决定启动行为。保留 APT 补装边界、hd-idle 初装保护、NUT 写配置期间暂停驱动枚举，以及用户关闭 Docker 时停用 socket。
- 预设校验后执行 `docker compose up -d --wait`。删除应用侧镜像缓存查询、独立拉取和强制离线参数。预览显示实际命令，进度只显示「部署中」。是否联网由 Compose 和镜像引用决定。
- [受限助手](../../internal/docker/files.go)仍只执行内嵌模板。为失败核对预留时间，原有 200 秒助手时限内最多给 Compose 启动步骤 185 秒。若没有相关容器、项目目录身份和 compose.yml 内容未变，原子移至 `/opt/docker/.<应用名>-<随机后缀>`，返回备份路径并允许重新部署。外部挂载数据留在原处。无法确认时保留项目供 SSH 排查。备份不自动清理。
- 仅在[隔离虚拟机](../../tests/debian.py)的四镜像离线用例中，为 Compose 启动附加 `--pull never`。普通 Docker 用例使用原版 CLI 验证拉取失败。

## 验证

沿用 [dev.24 环境](dev.24.md#复现)，从 dev.24 升级到 dev.25。

- 通过 gofmt、Go 竞态测试、go vet、Prettier、TypeScript、Vite、四份 Compose 模板校验、打包后二进制比对与 systemd 校验。单元测试覆盖原目录被替换、外部改写及备份保留。
- [浏览器回归](../../tests/smoke.cjs)通过。模拟失败响应验证中文与英文的重试提示和备份路径，覆盖 375 和 1280 像素、键盘操作和离线禁用。常规与减少动效的帧间隔 P95 为 17.5 和 17.1 ms，无长任务。0、1、2 个客户端各采样 4.2 秒，服务进程 CPU 增量均低于一个时钟节拍。
- [普通 Docker 虚拟机](../../tests/docker_errors.py)通过。使用原版 Compose 连续两次断网部署 Dockge，确认保留两份备份、原路径空闲、可再次预览。验证同名目录和端口冲突、服务与 socket 联动、缺盘保护、卸载重装和发现原生容器。
- 四镜像离线虚拟机通过。网页部署四个预设，停止 BareNAS 后核对 mergerfs 上五个分类和未分类文件的 SHA-256、系统盘缓存及做种保护。卸载后保留原生配置。
- 未验证公网拉取成功、真实 NAS 和硬件保护。WSL 常驻服务未升级。
