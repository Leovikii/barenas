# 0.1.0-dev.13 验证记录

2026-12-26，WSL Debian 13 amd64。安装包 `barenas_0.1.0~dev.13_amd64.deb`，SHA256 为 `c581924ac6332dcd46bb179d11b59301a6b29c92828508a45433cf38bb11771b`。

## Docker 停机与缺盘恢复

[存储操作](../../internal/storage/targets.go)在卸载卷、修改或删除池前核对使用者。检测到本机 Docker Engine 或其 socket，但服务已停、socket 不可用或容器信息无法读取时中止操作。即使是无关卷，也需恢复引擎才能通过网页检查。程序不会自行启动 Docker，也不读取 Docker 私有数据库。

[项目操作](../../internal/docker/service.go)在停止、移除部署或查看日志时接受仍在 fstab 中的受管卷与池。仍检查受信项目文件、YAML、挂载路径、符号链接和 Compose 模型。其他操作继续使用实际挂载。配置已从 fstab 移除时需先核对并恢复原配置。

## 对照试验

在一次性 Debian 虚拟机部署绑定 `/srv/data1/Downloads` 的测试容器。dev.12 在 Docker 运行时拒绝卸载，停止引擎后却允许生成该卷的卸载预览。未执行该预览。对照试验随后因脚本把 socket 文件消失作为停机条件而中断，不能据此判断旧包重启后的行为。新脚本检查 systemd 中的服务与 socket 活动状态。

[dev.13 试验](../../tests/docker_errors.py)先核对运行中的容器会阻止卸载，再停止 Docker。卸载预览返回 409，提示先启动 Docker，服务和 socket 单元仍停止。仅在临时虚拟机用原生 systemd 停止挂载，模拟数据盘缺失。重新启动 Docker 后，设有 `restart: unless-stopped` 的容器为 `Exited (127)`，空挂载点下没有生成 Downloads。随后逐项核对。

- 启动、重启、更新、删除项目返回 409。项目日志接口返回有效结果，停止和移除部署成功。确认容器已移除，Compose 文件仍在，系统盘未出现回退目录。
- 恢复挂载后原标记文件内容一致，删除项目成功，卷可重新预览卸载。测试控制台曾停留在已删除项目目录，后续安装 SSH 时出现 getcwd 警告，未影响验收。测试脚本已改为删除前离开该目录。

## 开发包验证

- Go 竞态测试、vet、TypeScript、Vite、systemd 单元、安装脚本和包内二进制比对通过。受管挂载定义、路径、设备选择等相关测试在竞态检测下重复 25 次。自动关机与 UPS 策略、三款 Compose 模板检查通过。
- Chromium 九页宽窄屏、登录、断线恢复、双浏览器同步和撤销通过。双栈隔离网络执行 5000 次 SSE 重连，每 1000 次抽样为 9 个文件描述符，设置请求 P95 为 0.397 ms。日志未出现测试凭据。

- [Docker 与 SSH](../../tests/guest_ssh.py)验证导入双服务 YAML、端口冲突、权限、满盘、部署进度、日志和项目生命周期。卸载管理程序后可经 SSH 拉取与重建，重装后读取到修改及运行中的项目。再次验证 Docker 发布端口需要独立的转发限制。
- 未安装 Docker 的独立虚拟机完成 XFS 和 ext4 初始化、卸载、重新挂载、合池增改删、分区和格式化失败、断线与 UUID 恢复，重启和卸载后校验文件与 fstab 通过。虚拟 NVMe 告警、SATA 电源状态、模拟待机与自检通过。
- 预设回归先验证离线拉取失败，以及缓存盘缺失时不在系统盘回退写入。随后停止 BareNAS，用本地镜像归档和原生 Compose 启动三个预设。端口可达，重启计数为零。qBittorrent 5.3.2 五分类及未分类下载文件 SHA256 均正确，原有 `Movie → Moive` 目录映射保留。活动与做种策略检查通过。未测试公网镜像拉取。

## 复现

按 [dev.10](dev.10.md#复现) 准备 Debian 13 镜像、官方 Docker 组件、预设镜像和浏览器。在 WSL 以普通用户运行，只接入临时盘。

```sh
set -e
cache="$HOME/.cache/barenas-test"
export NODE_PATH="$cache/node_modules"
set -- "$cache/debian-13-nocloud-amd64.qcow2" \
  build/barenas_0.1.0~dev.12_amd64.deb build/barenas_0.1.0~dev.13_amd64.deb
sha256sum "$3"
sh tests/smoke.sh
unshare -Ur python3 tests/lan.py "$3"
VM_SSH=1 sh tests/docker.sh "$@" "$cache/docker-deps"
VM_PRESETS="$cache/presets" sh tests/docker.sh "$@" "$cache/docker-deps"
VM_SATA=1 VM_NVME=1 VM_FAULTS=1 sh tests/storage.sh "$@"
```
