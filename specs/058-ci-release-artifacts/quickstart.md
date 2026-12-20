# Quickstart: CI 发布产物精简验证

## 前置

- 分支已同步 `origin/master`（`scripts/daemon.js` 的 `DAEMON_VERSION = '1.2.273'`）。
- 仓库 Settings → Variables 配置 `WORKDADDY_APP_SHELL_URL`，指向含 `WorkDaddy.app` 的 zip（含 arm64 与 x86_64 两种 Mach-O 架构）。本地若已有 `WorkDaddy.app` 可跳过。

## 本地静态检查

```bash
cd D:/project/wwork-tools
node test/run-tests.js
bash -n scripts/build-mac-dmg.sh
git diff --check
```

期望：全量测试通过；`ci-release-artifacts.test.js` 与更新后的 `windows-release-script.test.js`、`macos-launch-services.test.js` 通过。

## 本地脚本回归（可选，需 Windows 工具链）

```powershell
# 只构建 workbuddy-cn Setup，不产出其他文件
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-win-release.ps1 `
  -Version 1.2.273 -Profiles workbuddy-cn -SetupOnly
Get-ChildItem release/windows
```

期望：`release/windows` 只有 `WorkDaddy-Setup-1.2.273.exe`。

## CI 验证

1. 触发 `Windows Package`（`workflow_dispatch`，版本留空或填 `1.2.273`）。
2. 下载 `WorkDaddy-Windows-1.2.273`，文件列表恰好 `WorkDaddy-Setup-1.2.273.exe`。
3. 触发 `macos-package`（`workflow_dispatch`，版本留空或填 `1.2.273`）。
4. 下载 `WorkDaddy-macOS-1.2.273`，文件列表恰好 `WorkDaddy-1.2.273-arm64.dmg` 与 `WorkDaddy-1.2.273-x64.dmg`。
5. 失败路径抽查：临时清空 `WORKDADDY_APP_SHELL_URL` 并确保无 `WorkDaddy.app`，mac 流程应在构建前失败且无 artifact。

## 包内校验（下载后）

```bash
# macOS 挂载检查
hdiutil attach -nobrowse -readonly WorkDaddy-1.2.273-arm64.dmg
/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' /Volumes/WorkDaddy/WorkDaddy.app/Contents/Info.plist
lipo -archs /Volumes/WorkDaddy/WorkDaddy.app/Contents/MacOS/launcher
grep "const DAEMON_VERSION" /Volumes/WorkDaddy/WorkDaddy.app/Contents/Resources/scripts/daemon.js
hdiutil detach /Volumes/WorkDaddy
```

期望：版本 `1.2.273`；arm64 包含 `arm64`，x64 包含 `x86_64`。
