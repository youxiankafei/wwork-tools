# Feature Specification: 默认 CDP 端口改为 9225

**Feature Branch**: `034-default-cdp-port-9225`

**Created**: 2026-12-12

**Status**: Implemented（代码已改，待本机重启验证）

**Input**: 更新 spec 修改该软件默认端口为 9225

## 背景

WorkDaddy 通过 CDP 注入 WorkBuddy 页面。当前 `workbuddy-cn` 的默认 CDP 端口是 9222，分配入口有两处独立常量表，实际取值还受环境变量与持久化文件影响。本 feature 只改默认值，不改端口协商机制。

## 现状（代码事实）

| 来源 | 位置 | 当前值 |
|---|---|---|
| daemon 常量表 `PROFILE_CDP_PORT` | `scripts/daemon.js:928` | `workbuddy-cn: 9222` |
| 启动器常量表 `PROFILE_CDP_PORTS` | `scripts/win-launcher.js:80-85` | `workbuddy-cn: [9222, 9226…9232]` |
| 环境变量 `WBSWITCH_CDP_PORT` | 最高优先 | 本机已设 `9222` |
| 持久化文件 `cdp-port.json` | `<DATA_DIR>` | 本机记录 `9222` |
| 候选序列 | `daemon.js:1062` | 首选 → 文件 → 9222–9232 → 9333 |
| 兜底硬编码 | `daemon.js:15128`、`16001` | `\|\| 9222` |

## 用户场景

### User Story 1 - 默认端口为 9225 (Priority: P1)

用户新装或清空端口记忆后启动 WorkDaddy，未设置任何环境变量，客户端被以 `--remote-debugging-port=9225` 拉起，面板正常注入。

**Independent Test**: 删除 `cdp-port.json`、不设 `WBSWITCH_CDP_PORT`，启动 daemon，确认注入成功且客户端启动参数含 `9225`。

**Acceptance Scenarios**:

1. **Given** 无环境变量、无 `cdp-port.json`，**When** 启动 WorkDaddy，**Then** 首选端口为 9225
2. **Given** `WBSWITCH_CDP_PORT=9300`，**When** 启动，**Then** 首选端口仍为 9300（环境变量优先，不被本改动影响）

### Edge Cases

- **9225 被占用**：回退到候选序列中下一个可用端口（9222–9232、9333），不得直接失败。
- **已存在 `cdp-port.json` 记录 9222**：升级后沿用 9222，不强制迁移到 9225（避免升级瞬间断连）。
- **与 `codebuddy-intl` 冲突**：已定为 `codebuddy-intl` 让到 9226，`workbuddy-cn` 的备用列表随即去掉 9226。

## Requirements

- **FR-001**: `workbuddy-cn` 的默认 CDP 端口 MUST 为 9225
- **FR-002**: `daemon.js` 的 `PROFILE_CDP_PORT` 与 `win-launcher.js` 的 `PROFILE_CDP_PORTS` MUST 同时改为 9225，两处不得漂移
- **FR-003**: 兜底硬编码 `|| 9222` 的四处 MUST 同步为 9225
- **FR-004**: `WBSWITCH_CDP_PORT` 与 `--cdp-port=` MUST 保持最高优先，能覆盖默认值
- **FR-005**: 端口被占用时 MUST 走既有候选序列回退，不得因默认值变更引入新的失败路径
- **FR-006**: 已存在 `cdp-port.json` 的用户 MUST NOT 被强制改端口
- **FR-007**: `codebuddy-intl` 的默认端口 MUST 同步从 9225 调整为 9226，两 profile 不得共用端口

## 波及面（改前需确认）

脚本：`scripts/daemon.js`、`scripts/win-launcher.js`、`scripts/cdp-targets.js`、`scripts/workbuddy-target.js`、`scripts/relaunch-with-cdp.sh`、`scripts/relaunch-with-cdp-linux.sh`、`scripts/install.sh`、`scripts/install-linux.sh`。

测试（断言 9222/9225 的位置）：`test/update-layout.test.js:403/411/436/498/1332/1333`、`test/macos-dock-identity.test.js:30-31`、`test/enterprise-target.test.js:142/167/252`、`test/workbuddy-compat.test.js:254`、`test/windows-startup-recovery.test.js:14/16`。

## Success Criteria

- **SC-001**: 无配置环境下 `cdp-port.json` 记录 `9225`
- **SC-002**: 上述测试全部更新并通过，无「默认端口」相关残留断言指向 9222
- **SC-003**: 设置 `WBSWITCH_CDP_PORT` 时其值仍生效（回归用例）

## Clarifications

### Session 2026-12-12

- Q: 9225 已被 `codebuddy-intl` 占用，如何处理？ → A: `codebuddy-intl` 改 9226（本机实测 9226 未被占用）
- Q: 本机已设 `WBSWITCH_CDP_PORT=9222`，改默认值后本机仍显示 9222，是否同时清除该环境变量？ → A: 未清除；环境变量优先级不变，需手工改或删才看到 9225

## Assumptions

- 仅改默认值，不改 CDP 协商、代理与注入逻辑
- 不迁移已持久化的 `cdp-port.json`
