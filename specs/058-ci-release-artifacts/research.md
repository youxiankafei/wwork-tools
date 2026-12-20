# Research: CI 发布产物精简（Windows 单 Setup + macOS M1/Intel）

## R1 版本来源与 1.2.273

- **Decision**: 沿用 workflow 现有版本解析（`workflow_dispatch` 输入 → tag → `scripts/daemon.js`），不硬编码 `1.2.273`；实施前把本地分支同步到 `origin/master`，其 `DAEMON_VERSION` 已是 `1.2.273`。
- **Rationale**: `origin/master`（`02c1d81`）的 `scripts/daemon.js` 已为 `1.2.273`；本地 `9764a7a` 的 `1.2.271` 只是未同步。输入留空时默认版本就会得到 `WorkDaddy-Setup-1.2.273.exe`。
- **Alternatives considered**: 在 workflow 硬编码 `1.2.273`（下个版本还要改，弃）；把本地 `daemon.js` 再改一次（会与 `origin/master` 冲突，弃）。

## R2 Windows 跳过构建而非只裁剪上传

- **Decision**: 给 `scripts/build-win-release.ps1` 加 `-Profiles`（默认四 profile）与 `-SetupOnly`，给 `scripts/build-win-installer.ps1` 加 `-SetupOnly`；CI 传 `-Profiles workbuddy-cn -SetupOnly`。
- **Rationale**: `build-win-installer.ps1` 默认会把 staging ZIP 改名为 Portable；不关掉就会产出 FR-006 要求跳过的 Portable。默认参数保留原来的 4 profile 全量输出，满足 FR-008，现有本地 Windows runbook 不受影响。
- **Alternatives considered**: 新建 CI 专用脚本（重复 `build-win-zip.sh`/ISCC 调用，弃）；只改 workflow 的 `upload-artifact` path（仍构建 Portable，不满足「构建也跳过」，弃）。

## R3 Windows 产物只留单文件的校验

- **Decision**: workflow 在上传前增加 PowerShell 校验：`release/windows` 恰好有且仅有目标 Setup 且大小 > 0，否则失败；`upload-artifact` 的 `path` 用单文件精确路径。
- **Rationale**: runner 是干净环境，但 `build-win-release.ps1` 或未来改动可能重新写出其他文件；上传前失败可保证不存在部分产物。
- **Alternatives considered**: 只依赖 `upload-artifact` glob（多余文件不会报错，弃）。

## R4 macOS 命名与架构参数

- **Decision**: `build-mac-dmg.sh` 新增 `WORKDADDY_BUILD_ARCH`（`arm64`｜`x64`），未设时保持现状；设置时 `workbuddy-cn` 输出 `release/macos/WorkDaddy-${VERSION}-${ARCH}.dmg`，`LSArchitecturePriority` 映射 `arm64→arm64`、`x64→x86_64`。
- **Rationale**: 行业常见命名是 `<App>-<Version>-<arch>.dmg`；只在设置该环境变量时追加后缀，可满足 FR-005 的 CI 命名同时不改变本地默认产物名，符合 FR-008。
- **Alternatives considered**: 默认就加 `-arm64` 后缀（改本地输出，违背 FR-008，弃）；在 workflow 里 `mv` 改名（产物内 `LSArchitecturePriority` 仍是 arm64，x64 包元数据错误，弃）。

## R5 macOS 单 job 顺序构建与壳架构校验

- **Decision**: 新增单个 macOS job，顺序调用两次 `build-mac-dmg.sh`（arm64、x64），打包前用 `lipo -archs` 校验 `WorkDaddy.app/Contents/MacOS/launcher` 与内置 Node 可执行文件包含目标架构，校验通过后才上传一个含两个 dmg 的 artifact。
- **Rationale**: 打包脚本只复制现成 app 壳并改写元数据/脚本，不做编译；两架构合在一个 job 才能在任一架构失败时保证「不上传部分产物」（FR-007）。
- **Alternatives considered**: matrix 两 job 各自上传（一个架构失败时另一个产物已上传，违背 FR-007，弃）；在 runner 上按 runner 架构构建（需要 shell 本身分架构，且无法保证一次运行两包都有，弃）。

## R6 `WorkDaddy.app` 壳的来源

- **Decision**: 新增 `scripts/macos-app/launcher` + `scripts/macos-app/Info.plist` 模板与 `scripts/prepare-mac-app.sh`，macOS CI 每次运行现场生成 `WorkDaddy.app`；`build-mac-dmg.sh` 对没有 Mach-O 文件的纯脚本壳按架构无关处理。
- **Rationale**: `WorkDaddy.app` 是纯脚本 app 壳（launcher 为 bash 脚本、`CFBundleExecutable=launcher`、本机 Node 运行 daemon），仓库存放源码模板即可由 CI 自包含打包，不依赖外部预构建二进制或仓库变量。
- **Alternatives considered**: 把 app 壳提交进仓库（二进制体积大，弃）；从仓库 Variable `WORKDADDY_APP_SHELL_URL` 下载 zip（需要额外人工配置，弃）；从上游仓库获取（`babygoton/WorkDaddy` 已 404，弃）。

## R7 测试接缝

- **Decision**: 继续用 `node:test` 静态读脚本与 workflow 源文本做契约断言；更新 `test/windows-release-script.test.js` 与 `test/macos-launch-services.test.js`，新增 `test/ci-release-artifacts.test.js`。
- **Rationale**: 本机无 macOS 工具链与 Inno Setup，真实构建只能在 CI 验证；静态断言能锁住参数、路径、命名与上传前校验，且符合仓库既有测试风格（`test/macos-launch-services.test.js` 即读 `build-mac-dmg.sh`）。
- **Alternatives considered**: 只靠 CI 实测（回归无测试保护，弃）。
