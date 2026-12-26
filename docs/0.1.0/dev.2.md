# 0.1.0-dev.2 存储验证记录

2026-12-26，Codex，WSL Debian 13 amd64。开发工作树未提交。使用 QEMU TCG、1 GiB 内存、Debian 13 nocloud 官方镜像的临时写入层、两块 768 MiB 稀疏虚拟 SCSI 盘。无宿主机磁盘直通。网络命名空间仅有回环接口，Chromium 通过 80 端口访问虚拟机里的正式构建。

## 复现

按 [README](../../README.md#构建与验证)构建当前包并安装 Chromium 测试环境。主机需要 QEMU、Python 3、apt-get、iproute2、unshare 及非特权命名空间。使用已核对官方 SHA-512 的 Debian 13 nocloud amd64 镜像和先前开发包。测试脚本向临时虚拟机提供 Debian 仓库中的文件系统工具，测试后释放临时盘。

```sh
NODE_PATH="$HOME/.cache/barenas-test/node_modules" sh tests/storage.sh \
  "$HOME/.cache/barenas-test/debian-13-nocloud-amd64.qcow2" \
  build/barenas_0.1.0~dev.1_amd64.deb build/barenas_0.1.0~dev.2_amd64.deb
```

[虚拟机脚本](../../tests/debian.py) · [浏览器流程](../../tests/storage.cjs) · [设备与配置测试](../../internal/storage/volume_test.go) · [接口测试](../../internal/api/server_test.go)

## 开发版结果

首轮通过重启与卸载回归的包 SHA-256 为 `ea269f0157b2e035377782bf26487bd987074e20cedac869548c45f6af080723`。虚拟机使用 util-linux 2.41.5、xfsprogs 6.13.0、mergerfs 2.40.2。测试过程中修复了 sfdisk 分区脚本格式、挂载状态核验和服务启动就绪时序。

| 项目 | 证据 |
| --- | --- |
| 安装与权限 | 安装 dev.1 后升级至 dev.2。管理服务启动，未授权用户无法访问控制接口，硬件助手按请求启动 |
| 新盘 | 两块虚拟盘分别通过网页创建 GPT 单分区、格式化 XFS 和 ext4。输入错误 WWN 时确认按钮禁用 |
| 已有卷 | 分别卸载和重新挂载，核对 UUID 不变，实际文件系统与预期一致 |
| 存储池 | 网页创建双成员 mergerfs 池，尝试卸载成员被拒绝。移除一个成员后再删除池，两个原卷保持挂载 |
| 重启与卸载 | 向原卷写入测试文件，重启后核对挂载点、文件及 fstab 校验值。卸载管理包后两块卷仍保持挂载 |

## 故障注入与同步

加入存储事件同步后的测试包 SHA-256 为 `241c122dc473c62e70cbbff03c753b476e4439d9829d58faf0bb0e26b8095e1f`。通过 [WSL 入口脚本](../../tests/storage.sh) 在临时虚拟机中禁用 `srv-failure.mount`。将已有 XFS 卷挂载到该位置时返回 409 并报告配置已回滚。复用计划令牌再次提交返回 409，改为原路径后正常挂载。第二个同会话浏览器标签页通过 SSE 自动更新挂载状态。此包的 XFS、ext4、成员保护、存储池增改删、重启后校验以及卸载保留挂载均再次通过，脚本退出码为 0。

## 待验证

以上覆盖虚拟盘。真实 SMART、电源状态、自检与磁盘唤醒、拔盘更换及断电中断、跨重启的存储池与缺盘场景、已有用户文件跨合池与拆池校验、Samba 和容器的跨服务写入保护仍需验证。虚拟机内用 dpkg-deb 解包测试工具，不代表按需安装与完整依赖验收已通过。
