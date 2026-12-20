# Data Model: CI 发布产物精简

本 feature 不涉及数据库；以下为构建产物与构建参数的约定实体。

## Release Version

- 格式：`x.y.z`，当前 `1.2.273`
- 来源优先级：`workflow_dispatch` 的 `inputs.version` → tag 名去 `v` → `scripts/daemon.js` 的 `DAEMON_VERSION`
- 约束：文件名、macOS `Info.plist`（`CFBundleShortVersionString` / `CFBundleVersion`）、包内 `scripts/daemon.js` 的 `DAEMON_VERSION` 必须一致（既有脚本校验）

## Windows 构建输入

| 字段 | 取值 | 默认 | 说明 |
|---|---|---|---|
| `-Profiles` | `workbuddy-cn` 等 profile 数组 | 四 profile 全量 | CI 只传 `workbuddy-cn` |
| `-SetupOnly` | switch | 关 | 开时跳过 Portable 改名与校验；CI 开启 |

## Windows CI 产物

| 文件名 | 数量 | 必需 |
|---|---|---|
| `release/windows/WorkDaddy-Setup-<VERSION>.exe` | 1 | 是 |

禁止出现在 `release/windows/` 及上传列表：`WorkDaddy-AI-Setup-*`、`WorkDaddy-Portable-*`、`WorkDaddy-AI-Portable-*`、`CodeDaddy-*`、`*-win64.zip`、日志、旧版本文件。

## macOS 构建输入

| 环境变量 | 取值 | 默认 | 说明 |
|---|---|---|---|
| `WORKDADDY_BUILD_VERSION` | `x.y.z` | daemon.js | 版本 |
| `WORKDADDY_BUILD_PROFILE` | `workbuddy-cn` 等 | 未设时循环四 profile | CI 只传 `workbuddy-cn` |
| `WORKDADDY_BUILD_ARCH` | `arm64` / `x64` | 未设（保持旧行为） | 设置时校验壳架构并给输出加 `-<arch>` 后缀 |
| `WORKDADDY_SKIP_FINDER` | `1` | 未设 | CI 无 GUI 会话，跳过 Finder 布局 |

## macOS CI 产物

| 文件名 | 目标架构 | `LSArchitecturePriority` |
|---|---|---|
| `release/macos/WorkDaddy-<VERSION>-arm64.dmg` | arm64（M1） | `arm64` |
| `release/macos/WorkDaddy-<VERSION>-x64.dmg` | x86_64（Intel） | `x86_64` |

工作流产物（artifact）：单个，包含上面两个 dmg；缺少任一或存在多余文件时不上传。

## 状态规则

- 构建阶段产物目录不满足「精确集合」→ 校验步骤失败 → 无 artifact 上传。
- `WorkDaddy.app` 壳缺少目标架构 → `build-mac-dmg.sh` 非零退出 → job 失败 → 无 artifact 上传。
