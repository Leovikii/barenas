# BareNAS 开发指南

[0.1.1 开发计划](0.1.1/plan.md) · [问题台账](0.1.1/ledger.md) · [实机记录](0.1.1/hardware.md)

[0.1.0 安装与使用](0.1.0/release.md) · [技术基线](0.1.0/plan.md) · [发布台账与历史记录](0.1.0/ledger.md)

## 构建与验证

在 Debian 13 仓库根目录执行。版本见[构建依赖](0.1.0/plan.md#开发构建与打包)。生成的 `.deb` 位于 `build/`，包含 WebUI，运行时无需 Node.js。

```sh
npm --prefix web ci
sh packaging/debian/build.sh
go test -race ./cmd/... ./internal/... ./web
go vet ./cmd/... ./internal/... ./web
```

浏览器测试需要 Playwright、Chromium、iproute2 和可用的非特权用户命名空间。用普通用户运行，测试只在独立网络命名空间开放 80 端口。

```sh
npm install --prefix "$HOME/.cache/barenas-test" playwright@1.66.1
"$HOME/.cache/barenas-test/node_modules/.bin/playwright" install chromium
NODE_PATH="$HOME/.cache/barenas-test/node_modules" sh tests/smoke.sh
```

Ubuntu 基础回归需要 QEMU、qemu-img 和 genisoimage。对已校验的 Ubuntu Server 24.04、26.04 官方 amd64 云镜像分别执行，测试在临时虚拟盘验证安装、建号、时区与日志、查询、卸载和重装。

```sh
sh tests/ubuntu.sh noble-server-cloudimg-amd64.img build/barenas_0.1.1_amd64.deb
sh tests/ubuntu.sh resolute-server-cloudimg-amd64.img build/barenas_0.1.1_amd64.deb
```

## 开发文档

[全局规范](../AGENTS.md) · [设计规范](design.md) · [术语表](glossary.md) · [实机验收清单](0.1.0/hardware.md#实机验收清单)
