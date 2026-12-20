# Implementation Plan: CI 发布产物精简（Windows 单 Setup + macOS M1/Intel）

**Branch**: `058-ci-release-artifacts` | **Date**: 2026-12-20 | **Spec**: `specs/058-ci-release-artifacts/spec.md`

**Input**: Feature specification from `specs/058-ci-release-artifacts/spec.md`

## Summary

把 Windows CI 收敛为只构建并上传 `workbuddy-cn` 的 `WorkDaddy-Setup-<ver>.exe`，其余 profile 与 Portable 包**连构建一起跳过**；新增 macOS CI，用同一个 `workbuddy-cn` profile 产出 `WorkDaddy-<ver>-arm64.dmg` 与 `WorkDaddy-<ver>-x64.dmg`，校验后合并为一个工作流产物上传。本地打包脚本在未传新参数时输出集合与命名保持不变。版本取工作流输入/tag/`scripts/daemon.js`，`origin/master` 当前已是 `1.2.273`。

## Technical Context

**Language/Version**: GitHub Actions YAML；Windows PowerShell 5.1（`scripts/build-win-release.ps1`、`scripts/build-win-installer.ps1`）；Git Bash（`scripts/build-win-zip.sh`、`scripts/build-mac-dmg.sh`）；Node.js 22（测试）

**Primary Dependencies**: `actions/checkout@v4`、`actions/setup-go@v5`、`actions/setup-python@v5`、`actions/setup-node@v4`、`actions/upload-artifact@v4`、Inno Setup 6、`hdiutil` / `sips` / `PlistBuddy` / `lipo`（macOS runner）

**Storage**: 无新增持久化；产物落 `release/windows/`、`release/macos/`

**Testing**: `node:test`，入口 `node test/run-tests.js`；新增静态契约测试校验 workflow 与脚本

**Target Platform**: GitHub Actions（`windows-latest`、`macos-15-intel`）；macOS app 壳由 `scripts/prepare-mac-app.sh` 从 `scripts/macos-app/` 模板现场生成

**Project Type**: 桌面应用打包脚本 + CI 工作流

**Performance Goals**: Windows CI 只构建 1 个 profile 的 Setup，跳过 3 个 profile 的 zip/安装包与 Portable 重命名；macOS CI 单 job 串行构建 2 个 dmg

**Constraints**: 本地 `build-win-release.ps1` / `build-win-installer.ps1` / `build-mac-dmg.sh` 默认行为不变；CI 产物错、缺、多一个都判失败且不上传；不引入新第三方依赖

**Scale/Scope**: 改 3 个构建脚本 + 1 个现有 workflow，新增 1 个 workflow + 1 个测试文件，更新 1 个既有测试断言

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- 原则 4.1 单测可独立运行：新增 CI 契约测试只读脚本/workflow 文本，不依赖网络或真实安装器；通过。
- 原则 5.1 Feature 先行：spec 058 已建并经 clarify 确认；通过。
- 原则 5.4 文档中文优先：本 feature 文档中文；通过。
- 原则 3.1 外部 HTTP 日志：不新增外部 HTTP 调用；通过。
- Java 专用条款（导包/Hutool/`@Autowired`）不适用于 `wwork-tools` 的 JS/PowerShell/Bash；不视为违规。
- `wwork-tools/AGENTS.md` Release Version Consistency：文件名、`Info.plist`、包内 `daemon.js` 版本必须一致；既有脚本已校验，CI 验证步骤复用；通过。
- `wwork-tools/AGENTS.md` Change Workflow 7：完成后跑 `node test/run-tests.js`、`git diff --check`；纳入任务。

## Project Structure

### Documentation (this feature)

```text
specs/058-ci-release-artifacts/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── artifacts.md
├── checklists/
│   └── requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
wwork-tools/
├── .github/workflows/
│   ├── windows-package.yml       # 只构建 workbuddy-cn Setup，仅上传 1 个 exe
│   └── macos-package.yml         # 新增：arm64 + x64 两个 dmg，校验后合并上传
├── scripts/
│   ├── build-win-release.ps1     # 新增 -Profiles / -SetupOnly，默认保持 4 profile 全量
│   ├── build-win-installer.ps1   # 新增 -SetupOnly：跳过 Portable 改名
│   └── build-mac-dmg.sh          # 新增 WORKDADDY_BUILD_ARCH=arm64|x64；set 时输出带架构后缀
└── test/
    ├── windows-release-script.test.js  # 更新默认全量断言，补 -Profiles/-SetupOnly 断言
    ├── macos-launch-services.test.js   # 更新架构优先级断言（默认 arm64，x64 映射 x86_64）
    └── ci-release-artifacts.test.js    # 新增：两个 workflow 的产物路径/构建参数/校验步骤
```

**Structure Decision**: 不改构建产物内部结构，只给既有脚本加可选参数/环境变量；本地不传时行为与命名不变。macOS CI 放单个 job 顺序构建两种架构，便于「两包齐全才上传」。

## 设计要点

1. **Windows 跳过构建**：`build-win-release.ps1` 增加 `-Profiles`（默认四 profile 数组）与 `-SetupOnly`；循环改为遍历 `$Profiles`，调用 `build-win-installer.ps1` 时透传 `-SetupOnly`。默认值与现有测试断言保持一致（测试改为断言默认数组仍含四 profile）。`build-win-installer.ps1` 在 `-SetupOnly` 下不执行 `Move-Item $zipPath $portable`，暂存 ZIP 由既有 `finally` 清理；`build-win-release.ps1` 在 `-SetupOnly` 下只校验 Setup 存在，不校验 Portable。
2. **Windows workflow**：Build 步骤传 `-Profiles workbuddy-cn -SetupOnly`；上传前新增 PowerShell 校验步骤：`release/windows` 目录必须恰好只有 `WorkDaddy-Setup-<version>.exe` 且非空，多文件或少文件直接 `exit 1`；`upload-artifact` 的 `path` 改为单文件精确路径 `release/windows/WorkDaddy-Setup-${{ steps.version.outputs.version }}.exe`，保留 `if-no-files-found: error`。
3. **macOS 架构参数化**：`build-mac-dmg.sh` 读取 `WORKDADDY_BUILD_ARCH`，合法值 `arm64` / `x64`，未设时按现状不改变输出；设置时：`LS_ARCH_PRIORITY` 映射 `arm64→arm64`、`x64→x86_64`；`OUT` 在 `workbuddy-cn` 下变为 `release/macos/WorkDaddy-${VERSION}-${ARCH}.dmg`；打包前用 `lipo -archs` 校验壳 `Contents/MacOS/launcher` 与内置 Node 可执行文件包含目标架构，不包含则失败退出。未设 `WORKDADDY_BUILD_PROFILE` 的本地批量循环保持原样。
4. **macOS workflow**：新增 `.github/workflows/macos-package.yml`，触发同 Windows（`workflow_dispatch` + `push` master / `v*` tags），`runs-on: macos-15-intel`（`macos-14` 报 `macos-14-arm64-us-default` 不支持，`macos-13` 已下线、job 一直排队；打包只改壳元数据，不依赖 runner 架构）；Step 依次解析版本、运行 `bash scripts/prepare-mac-app.sh` 用仓库内 `scripts/macos-app/{Info.plist,launcher}` 模板生成纯脚本 `WorkDaddy.app`（不依赖外部预构建壳）、执行 `WORKDADDY_SKIP_FINDER=1 WORKDADDY_BUILD_PROFILE=workbuddy-cn WORKDADDY_BUILD_ARCH=<arch> bash scripts/build-mac-dmg.sh`（arm64、x64 各一次）、校验 `release/macos` 恰好两个目标 dmg 且非空、`upload-artifact` 上传两文件（`if-no-files-found: error`）。任一架构失败则 job 失败，不上传。
5. **版本**：workflow 版本解析保持「input → tag → `scripts/daemon.js`」；`origin/master` 的 `DAEMON_VERSION` 已是 `1.2.273`，无需为本次需求再改版本号。当前本地分支落后于 `origin/master`（`9764a7a`，`1.2.271`），实施前先同步。
6. **测试更新**：`test/windows-release-script.test.js` 的默认 profile 循环断言改为匹配默认参数数组 + `-SetupOnly`；`test/macos-launch-services.test.js` 匹配 `LS_ARCH_PRIORITY` 的新映射与默认值；新增 `test/ci-release-artifacts.test.js` 断言 Windows 上传路径只含 Setup、调用参数含 `-Profiles workbuddy-cn -SetupOnly`、无 Portable/AI 上传路径；断言 mac workflow 含 arm64/x64 两次构建、`WorkDaddy-$VERSION-$ARCH.dmg` 命名、壳预检与上传前校验。

## Complexity Tracking

无宪法违规项。macOS app 壳为纯脚本（launcher + Info.plist），由 CI 用仓库模板生成，不再依赖外部 `WorkDaddy.app` 或 `WORKDADDY_APP_SHELL_URL`。
