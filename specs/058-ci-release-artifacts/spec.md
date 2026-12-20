# Feature Specification: CI 发布产物精简（Windows 单 Setup + macOS M1/Intel）

**Feature Branch**: `058-ci-release-artifacts`

**Created**: 2026-12-20

**Status**: Draft

**Input**: User description: "ci 产物 win只留 WorkDaddy-Setup-1.2.273.exe，mac m1 和 mac intl 得"

## Clarifications

### Session 2026-12-20

- Q: "mac intl" 指 Intel x64 架构，还是 `codebuddy-intl` profile？ → A: Intel x64 架构。
- Q: mac 两个包的 profile 与命名？ → A: 按行业规范。
- Q: Windows 其余 3 个包是仍构建但不上传，还是连构建也跳过？ → A: 构建也跳过。

## User Scenarios & Testing

### User Story 1 - Windows CI 只交付一个安装包 (Priority: P1)

流水线完成后，取包人下载 Windows 产物时只看到 `WorkDaddy-Setup-1.2.273.exe`。AI 版 Setup、Portable ZIP、CodeDaddy 包与 `*-win64.zip` 暂存包均不出现在产物列表里。

**Why this priority**: 产物混杂会让人下错包，也把 4 个包变成 1 个，是本次需求的核心。

**Independent Test**: 触发一次 Windows 打包流程，列出该次运行的产物文件清单。

**Acceptance Scenarios**:

1. **Given** 版本为 `1.2.273`，**When** Windows 流程成功结束，**Then** 产物列表恰好只有 `WorkDaddy-Setup-1.2.273.exe` 一项。
2. **Given** 版本为 `1.2.273`，**When** 检查产物列表，**Then** 不含 `WorkDaddy-AI-Setup-*`、`*-Portable-*.zip`、`*-win64.zip`、CodeDaddy 安装包。
3. **Given** 构建产物中没有 `WorkDaddy-Setup-1.2.273.exe`，**When** 流程继续执行，**Then** 流程失败且不上传任何产物。

---

### User Story 2 - macOS 同时交付 M1 与 Intel 包 (Priority: P1)

取包人能从同一次运行（或同一版本）的 macOS 产物中拿到 M1（arm64）和 Intel（x64）两个安装包，文件名能看出架构与版本。

**Why this priority**: 当前仓库存量只有 Windows CI，缺 macOS 产物就无法覆盖 Apple Silicon 与 Intel 两类机器。

**Independent Test**: 触发 macOS 打包流程，核对产物数量、架构与文件名。

**Acceptance Scenarios**:

1. **Given** 版本为 `1.2.273`，**When** macOS 流程成功结束，**Then** 产物包含一个 M1（arm64）安装包和一个 Intel（x64）安装包。
2. **Given** 两个 macOS 安装包，**When** 检查文件名，**Then** 两者都带 `1.2.273` 且可区分架构。
3. **Given** 缺少任一架构的安装包，**When** 流程继续执行，**Then** 流程失败且不上传部分产物。

---

### Edge Cases

- 预期产物缺失：流程失败，不上传其他文件。
- 出现多余文件（AI 版、Portable、win64 暂存包、构建日志、旧版本文件）：不得进入产物列表。
- 文件名版本与包内客户端/守护进程版本不一致：流程失败。
- 两个 macOS 产物实际为同一架构（例如都打包成 arm64）：流程失败。
- 手动指定版本与默认版本不一致：以本次运行指定的版本为准；未指定时取版本源（见 Assumptions）。

## Requirements

### Functional Requirements

- **FR-001**: Windows CI 成功后发布的产物集合 MUST 恰好包含 1 个文件：`WorkDaddy-Setup-1.2.273.exe`。
- **FR-002**: Windows CI MUST NOT 发布 `WorkDaddy-AI-Setup-*`、`WorkDaddy-Portable-*`、`WorkDaddy-AI-Portable-*`、`CodeDaddy-*`、`*-win64.zip`、构建日志或旧版本产物。
- **FR-003**: 版本 `1.2.273` MUST 同时出现在 Windows 安装包文件名和包内版本信息中；版本来源与校验方式沿用仓库现有版本一致性规则。
- **FR-004**: macOS CI 产物 MUST 包含 M1（arm64）与 Intel（x64）两种架构各 1 个安装包，均取 `workbuddy-cn`（WorkDaddy）profile。
- **FR-005**: macOS 两个安装包 MUST 在文件名中带版本号并区分架构，按行业规范命名为 `WorkDaddy-1.2.273-arm64.dmg` 和 `WorkDaddy-1.2.273-x64.dmg`。
- **FR-006**: Windows CI MUST 只构建 `workbuddy-cn`（WorkDaddy）profile 的 Setup，跳过 AI 版 Setup、两个 Portable.zip、CodeDaddy 与 `*-win64.zip` 暂存包的构建。
- **FR-007**: CI MUST 在预期产物缺失、出现未授权文件、或包内版本与文件名不一致时判定失败，且不发布部分产物。
- **FR-008**: 本需求只约束 CI 产物；本地打包脚本的现有产物集合 MUST 保持不变。

### Key Entities

- **发布版本**: `x.y.z`，当前目标 `1.2.273`，用于文件名与包内版本，必须一致。
- **CI 产物**: 一次流水线运行对外保留的文件集合；Windows 1 个 exe，macOS 2 个安装包（架构不同）。
- **包内版本**: 安装包内守护进程与应用元数据声明的版本，必须等于发布版本。

## Success Criteria

### Measurable Outcomes

- **SC-001**: Windows 流水线每次运行的产物数量恒为 1，且文件名精确为 `WorkDaddy-Setup-<发布版本>.exe`。
- **SC-002**: Windows 产物中多余文件数为 0。
- **SC-003**: macOS 流水线每次运行产出 2 个不同架构的安装包，文件名均含发布版本。
- **SC-004**: 预期缺失或版本不一致时，流水线 100% 失败且发布 0 个产物。
- **SC-005**: 检查包内版本与文件名一致后，报告版本均为 `1.2.273`。

## Assumptions

- 目标版本 `1.2.273` 由本次运行指定（workflow 输入或 tag）；`origin/master` 的 `DAEMON_VERSION` 已是 `1.2.273`。本地工作树停在 `9764a7a` 时仍是 `1.2.271`，实施前需同步到 `origin/master`。
- "mac intl" 已澄清为 Intel x64 架构，不是 `codebuddy-intl` profile。
- macOS 的 arm64 与 x64 包均取 `workbuddy-cn`（WorkDaddy）profile；命名按行业规范采用架构后缀 `-arm64.dmg` / `-x64.dmg`。
- Windows CI 只构建 `workbuddy-cn` 的 Setup，其余 profile 与 Portable 产物连构建一起跳过。
- macOS 产物形态沿用仓库现有 `.dmg`。
- 只调整 CI 构建与产物集合，不改变本地 `scripts/build-win-release.ps1` / `scripts/build-mac-dmg.sh` 的默认全量产出行为。
