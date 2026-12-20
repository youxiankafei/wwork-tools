# Tasks: CI 发布产物精简（Windows 单 Setup + macOS M1/Intel）

**Feature**: `058-ci-release-artifacts` | **Spec**: `specs/058-ci-release-artifacts/spec.md` | **Plan**: `specs/058-ci-release-artifacts/plan.md`

## Phase 1: Setup

- [X] T001 Sync working branch onto `origin/master` so `scripts/daemon.js` has `DAEMON_VERSION = '1.2.273'`, and confirm remote `specs/057-wd-checkin-daytime-random` does not collide with `specs/058-ci-release-artifacts`.
- [X] T002 Confirm macOS CI prerequisite is enforced by workflow: workspace has `WorkDaddy.app` or repository Variable `WORKDADDY_APP_SHELL_URL` provides a zip with `WorkDaddy.app`; otherwise `.github/workflows/macos-package.yml` fails before build (local host has no `WorkDaddy.app`/`gh`, repo variable must be configured before first mac run).

## Phase 2: Foundational

无。两个用户故事分别改 Windows / macOS 脚本与 workflow，互不阻塞。

## Phase 3: User Story 1 - Windows CI 只交付一个安装包 (P1)

**Goal**: Windows CI 只构建 `workbuddy-cn` 的 Setup，跳过其余 profile 与 Portable，上传前校验目录恰好只有 `WorkDaddy-Setup-<version>.exe`。

**Independent Test**: `windows-package.yml` 的 Build 步骤传 `-Profiles workbuddy-cn -SetupOnly`，上传路径为单文件精确路径；静态测试断言通过。

- [X] T003 [P] [US1] Add optional `-Profiles` (default four-profile array) and `-SetupOnly` parameters to `scripts/build-win-release.ps1`; loop `$Profiles`, pass `-SetupOnly` through to `build-win-installer.ps1`, and require only Setup when `-SetupOnly` is set (default behavior unchanged).
- [X] T004 [P] [US1] Add `[switch]$SetupOnly` to `scripts/build-win-installer.ps1`; when set, skip `Move-Item $zipPath $portable` and skip Portable existence/result; default path still produces Portable.
- [X] T005 [US1] Update `.github/workflows/windows-package.yml`: pass `-Profiles workbuddy-cn -SetupOnly`; add pre-upload PowerShell step asserting `release/windows` contains exactly `WorkDaddy-Setup-<version>.exe` (non-empty) and no other file; set `upload-artifact` `path` to `release/windows/WorkDaddy-Setup-${{ steps.version.outputs.version }}.exe`.
- [X] T006 [US1] Update `test/windows-release-script.test.js` for new default profile array and `-SetupOnly`; create `test/ci-release-artifacts.test.js` asserting Windows workflow builds only `workbuddy-cn` Setup, uploads no AI/Portable/win64 path, and has the exact-set verification step.

## Phase 4: User Story 2 - macOS 同时交付 M1 与 Intel 包 (P1)

**Goal**: 新增 macOS CI，用 `workbuddy-cn` 产出 `WorkDaddy-<version>-arm64.dmg` 与 `WorkDaddy-<version>-x64.dmg`，两个齐全且校验后合并成一个 artifact 上传。

**Independent Test**: 静态测试断言 mac workflow 顺序构建 arm64/x64、`WORKDADDY_BUILD_ARCH` 生效、命名带架构后缀、缺失任一不上传。

- [X] T007 [US2] Update `scripts/build-mac-dmg.sh`: read `WORKDADDY_BUILD_ARCH` (`arm64`|`x64`, unset keeps legacy behavior); map `LS_ARCH_PRIORITY` (`arm64`→`arm64`, `x64`→`x86_64`); append `-${ARCH}` to `workbuddy-cn` output when set; verify with `lipo -archs` that `WorkDaddy.app/Contents/MacOS/launcher` and bundled Node contain the target arch, else exit non-zero.
- [X] T008 [US2] Create `.github/workflows/macos-package.yml`: triggers mirror Windows (`workflow_dispatch` with version input, `push` master and `v*` tags); `runs-on: macos-15-intel`; resolve version; ensure `WorkDaddy.app` (workspace or download+extract `WORKDADDY_APP_SHELL_URL`, fail if neither); build `arm64` then `x64` with `WORKDADDY_BUILD_PROFILE=workbuddy-cn WORKDADDY_SKIP_FINDER=1`; verify `release/macos` contains exactly the two dmgs; upload one artifact with both files and `if-no-files-found: error`.
- [X] T009 [US2] Update `test/macos-launch-services.test.js` to assert the `WORKDADDY_BUILD_ARCH` default (`arm64`) and `x64`→`x86_64` mapping instead of the hardcoded `LS_ARCH_PRIORITY="arm64"` line.
- [X] T010 [US2] Extend `test/ci-release-artifacts.test.js` with macOS workflow assertions: both arch builds, `WorkDaddy-<ver>-arm64.dmg` / `-x64.dmg` naming, `WORKDADDY_APP_SHELL_URL` shell check, exactly-two-files verification before upload, no per-arch partial upload.

## Phase 5: Polish

- [X] T011 Run `node test/run-tests.js`, `bash -n scripts/build-mac-dmg.sh`, and `git diff --check` from repo root; fix any regressions. (Result: targeted 3 test files 14/14 pass; bash -n clean; full suite 1820 pass / 5 fail in pre-existing platform/env tests `daemon-status-nonblocking`, `update-layout`, `win-launcher-process`, `windows-native-flow`, `windows-startup-recovery`.)

## Dependencies

- T001 → T003/T004/T007 (需要同步后的 `1.2.273` 版本基线)
- T002 → T008 (mac CI 壳前置)
- T003, T004 → T005 → T006
- T007 → T008 → T009, T010
- T011 after all

## Parallel Execution Examples

- US1: T003 and T004 touch different scripts, can run in parallel.
- US2: T009 and T010 touch different test files, can run in parallel after T007/T008.

## Implementation Strategy

MVP = US1（Windows 产物收敛）可独立上线；US2（macOS CI）依赖 `WorkDaddy.app` 壳可用后启用。先做 T001，再按 US1 → US2 → T011 顺序实施。
