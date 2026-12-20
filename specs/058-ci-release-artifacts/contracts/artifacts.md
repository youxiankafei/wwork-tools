# Artifact Contract: CI 发布产物

## Windows 工作流（`.github/workflows/windows-package.yml`）

- Artifact 名称：`WorkDaddy-Windows-<VERSION>`
- 文件列表（恰好 1 个）：
  - `WorkDaddy-Setup-<VERSION>.exe`
- 构建调用：`scripts/build-win-release.ps1 -Version <VERSION> -Profiles workbuddy-cn -SetupOnly ...`
- 失败条件：目标 Setup 缺失或为空；`release/windows/` 出现任何其他文件。

## macOS 工作流（`.github/workflows/macos-package.yml`）

- Artifact 名称：`WorkDaddy-macOS-<VERSION>`
- 文件列表（恰好 2 个）：
  - `WorkDaddy-<VERSION>-arm64.dmg`
  - `WorkDaddy-<VERSION>-x64.dmg`
- 构建调用（每个架构一次）：
  `WORKDADDY_BUILD_VERSION=<VERSION> WORKDADDY_BUILD_PROFILE=workbuddy-cn WORKDADDY_BUILD_ARCH=<arch> WORKDADDY_SKIP_FINDER=1 bash scripts/build-mac-dmg.sh`
- 失败条件：`scripts/prepare-mac-app.sh` 生成 app 壳失败；任一 dmg 缺失或为空；`release/macos/` 出现其他文件。

## 本地脚本兼容契约

- 不传 `-Profiles` / `-SetupOnly` 调 `scripts/build-win-release.ps1`：仍构建四 profile，产出各自 Setup + Portable。
- 不设 `WORKDADDY_BUILD_PROFILE` / `WORKDADDY_BUILD_ARCH` 调 `scripts/build-mac-dmg.sh`：仍循环四 profile，输出 `WorkDaddy-<VERSION>.dmg` 等原文件名。
