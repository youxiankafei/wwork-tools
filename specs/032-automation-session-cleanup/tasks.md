# Tasks: 自动化任务「清理久期历史会话」

**Input**: Design documents from `/specs/032-automation-session-cleanup/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/session-cleanup-op.md

**Tests**: 包含单测任务。本 feature 的删除不可逆，plan 明确要求三层验证，测试属交付的一部分而非可选。

**Organization**: 按用户故事分阶段，每个故事可独立验证。

## Format: `[ID] [P?] [Story] Description`

- **[P]**: 可并行（不同文件，无未完成依赖）
- **[Story]**: US1 / US2 / US3
- 路径均相对仓库根 `demo/wwork-daddy/`（除特殊标注）

## Path Conventions

- 脚本层：`demo/wwork-daddy/scripts/`
- 内置任务：`demo/wwork-daddy/scripts/builtin/automations/`
- 测试：`demo/wwork-daddy/test/`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: 无新项目结构、无新依赖，只确认既有入口

- [X] T001 确认改动落点与现有测试基线：`demo/wwork-daddy/scripts/daemon.js`（删除路由 14837 行起、runDeps 4737 行、预设清单 16119 行）、`demo/wwork-daddy/scripts/automation.js`（CAPABILITIES 30 行、validateSteps 382 行、executeTask 848 行、capabilityText 565 行）；跑 `node --test test/automation.test.js test/automation-v3.test.js` 记录改动前基线

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: 删除逻辑抽函数 + op 能力骨架。US1 依赖本阶段全部完成

**⚠️ CRITICAL**: 本阶段不完成，任何用户故事都无法实施

- [X] T002 在 `demo/wwork-daddy/scripts/daemon.js` 抽取 `async function deleteSessionsInternal(body)`：把 `/api/sessions/delete` 路由体内联逻辑（daemon.js 14837 行起至路由块结束）原样搬入，返回 `{ status, body }`；路由改为 `readBody(req)` → `deleteSessionsInternal` → `json(res, status, body)`，行为与返回码不得变化
- [X] T003 在 `demo/wwork-daddy/scripts/daemon.js` 新增 `async function cleanupSessionsByAge({ olderThanDays, limit, isCancelled })`：按 `data-model.md` §1 的候选查询取 `id/user_id/status`，`sessions.status` 为 `Working`/`Planning` 的剔除并计数；只取前 `limit` 个；先 `{ ids, scope:'lineage', preview:true }` 取 `previewToken` 再提交；预览 409 或状态未知时返回 `ok:false` 且不删；删批失败且错误含「有会话仍在运行」时对半拆批重试，单条仍失败计入 `failed`。返回结构按 `data-model.md` §2
- [X] T004 在 `demo/wwork-daddy/scripts/automation.js` 的 `CAPABILITIES` 增加 `session.cleanup` 条目（zh/en 名称、`descriptionZh`/`descriptionEn`、`example`），说明「全部账号 + lineage 级联 + 运行中跳过 + 不可恢复」
- [X] T005 在 `demo/wwork-daddy/scripts/automation.js` 的 `validateSteps` 增加 `session.cleanup` 校验：`olderThanDays` 必须整数 1–3650、`limit` 可选整数 1–500（见 `data-model.md` §5），并拒绝 `scope`/`ids`/`accountUid` 等未声明字段
- [X] T006 在 `demo/wwork-daddy/scripts/automation.js` 的 `executeTask` 增加 `session.cleanup` 分支：取 `interpolate`/`resolveValue` 后的参数调 `options.sessionCleanup`，`saveAs` 写入 `ctx.vars`；`options.sessionCleanup` 不存在时抛「清理能力不可用」
- [X] T007 在 `demo/wwork-daddy/scripts/daemon.js` 的 `runDeps`（4737 行对象）注入 `sessionCleanup: ({ olderThanDays, limit, isCancelled }) => cleanupSessionsByAge({ olderThanDays, limit, isCancelled })`，并 `appendRunLog` 记录 `cleaned/skipped/failed`
- [X] T008 在 `demo/wwork-daddy/scripts/automation.js` 的 `capabilityText` 中英文各补一段 `session.cleanup` 说明（入参、范围、返回值、不可恢复）

**Checkpoint**: `node -e "require('./scripts/automation').SUPPORTED_OPS.has('session.cleanup')"` 输出 true

---

## Phase 3: User Story 1 - 每天 00:00 自动清理过期会话 (Priority: P1) 🎯 MVP

**Goal**: 启用后，每天 00:00 删除所有账号中最近活动早于保留期的会话（Phase 7 起为 10 天）

**Independent Test**: 把 2 条会话 `last_activity_at` 改成 12 天前，手动运行任务后查 `sessions` 表：这 2 条与其同源副本、消息文件全部消失，今天的会话保留（quickstart 第 3 层）

### Tests for User Story 1

- [X] T009 [P] [US1] 新建 `demo/wwork-daddy/test/automation-session-cleanup.test.js`：`validateTask` 对缺 `olderThanDays`、`olderThanDays=0`、`limit=501`、带 `scope` 的任务抛错；合法任务通过
- [X] T010 [P] [US1] 在同文件补 `executeTask` 用例：注入 `sessionCleanup` 桩函数，断言被调用一次、参数为 `olderThanDays:10,limit:200`、返回值写入 `{{vars.<name>}}`；未注入时抛「清理能力不可用」
- [X] T011 [P] [US1] 在同文件补内置任务 JSON 用例：读取 `scripts/builtin/automations/cleanup-old-sessions.json` 过 `validateTask`；断言 `schedule` 为 `daily 00:00`、步骤里 `session.cleanup.olderThanDays` 为 5、提示步骤包在 `logic.if` 的 `deleted > 0` 条件下

### Implementation for User Story 1

- [X] T012 [US1] 新建 `demo/wwork-daddy/scripts/builtin/automations/cleanup-old-sessions.json`：内容按 `contracts/session-cleanup-op.md` §4 契约逐字段落地（`schemaVersion:3`、`enabled:false`、`logic.catch` 包 `session.cleanup` + 条件提示 + 失败日志）
- [X] T013 [US1] 在 `demo/wwork-daddy/scripts/daemon.js` 预设安装循环（16119 行）加入 `'cleanup-old-sessions.json'`，放在 `close-buddy-popups.json` 之后、与账号能力无关（不依赖 `capabilities.accounts`）
- [X] T014 [US1] 跑 quickstart 第 1、2 层：`node --test test/automation-session-cleanup.test.js test/automation.test.js test/automation-v3.test.js` 全绿，`node -e` 自检打印 `enabled:false` 与 `capability ok:true`
- [ ] T015 [US1] 跑 quickstart 第 3 层（真实 daemon）：造 2 条过期会话 + 1 条当天会话，启用任务、点「立即运行」，确认提示数量与实际删除一致，并对 SQL 三处查空（DB 记录 / 同源副本 / 软删标记）与消息文件目录已删

**Checkpoint**: US1 单独可交付——启用任务后每天 00:00 生效

---

## Phase 4: User Story 2 - 默认停用，由用户手动启用 (Priority: P2)

**Goal**: 任务随客户端安装出现在列表但默认停用；用户改过的启停与触发不被升级覆盖

**Independent Test**: 全新数据目录启动 daemon 后 `automations.json` 含该任务且 `enabled:false`，00:00 不触发；手工启用后再升级内置版本，`enabled` 仍为 true

- [X] T016 [P] [US2] 在 `demo/wwork-daddy/test/automation-session-cleanup.test.js` 补 `installBuiltinTask` 用例：临时 dataDir 首次安装后任务存在且 `enabled:false`；用户改 `enabled:true` 且 `revision` 递增后再次安装，`enabled` 保持 true、`trigger` 保持 `data-model.md` §3 契约以外用户改动
- [X] T017 [US2] 在 `demo/wwork-daddy/test/automation-session-cleanup.test.js` 补事件匹配用例：`enabled:false` 时 `taskMatchesEvent(task,'pageReady',{source:'account-switch'})` 为 false，`enabled:true` 时为 true
- [ ] T018 [US2] 按 quickstart 边界表验证「默认停用」与「用户删除后不重建」两条：删任务后重启 daemon，任务不再出现

---

## Phase 5: User Story 3 - 从示例卡片一键创建 (Priority: P3)

**Goal**: 自动化面板「示例」区出现该任务，可一键交给 WorkBuddy 生成

**Independent Test**: 面板示例列表出现「清理久期历史会话」，点击后生成创建请求

- [X] T019 [P] [US3] 在 `demo/wwork-daddy/scripts/automation.js` 的 `AGENT_EXAMPLES` 增加条目：`id:'cleanup-old-sessions'`、中英 `title`/`description`/`prompt`，`promptZh` 写明「每天 00:00、5 天、全部账号、删除不可恢复、默认停用」，长度不超 6000 字
- [X] T020 [P] [US3] 在 `demo/wwork-daddy/test/automation-session-cleanup.test.js` 补用例：`AGENT_EXAMPLES` 存在该 id、`promptZh`/`promptEn` 非空且长度在 1–6000
- [ ] T021 [US3] 面板实测：打开自动化面板，示例区出现该项，点击「交给 WorkBuddy 创建」能生成创建请求（不实际导入）

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T022 复核 `capabilityText` 中英段落与 `contracts/session-cleanup-op.md`、`data-model.md` 三方一致（字段名、取值范围、返回字段）
- [X] T023 跑相关全套：`node --test test/automation.test.js test/automation-v2.test.js test/automation-v3.test.js test/automation-contract.test.js test/automation-preset-distribution.test.js test/automation-session-cleanup.test.js`
- [X] T024 换行符与暂存检查：用 `python -c "print(open('<file>','rb').read().count(b'\r'))"` 确认改动文件与仓库既有风格一致，`git status --short` 只列出预期文件、不做 commit
- [ ] T025 按宪法 5.5 走 `zbm_dev_rule` 通用项自查（导出报告不自动改代码），并在报告里标注 zbm 微服务专用规则不适用

---

## Phase 7: 修订 - 保留期 5 天 → 10 天

口径覆盖：本节取代 T011、T019 中「5 天」的默认值描述；`session.cleanup` op 本身未变（`olderThanDays` 仍 1–3650，`limit` 仍 1–500）。

- [X] T026 改 `demo/wwork-daddy/scripts/builtin/automations/cleanup-old-sessions.json`：`olderThanDays` 5→10、`description` 改「最近 10 天」、`revision` 4→5、`upgradeFromContentHashes` 追加 rev4 内容哈希 `03ce95467ce3211f7b261982a82b02ee3f65d47af20cb26480e905492cf39dbd`
- [X] T027 改 `demo/wwork-daddy/scripts/automation.js` 的 `AGENT_EXAMPLES.cleanup-old-sessions`：`descriptionZh/En`、`promptZh/En` 的 5 天口径改 10 天
- [X] T028 [P] 改 `demo/wwork-daddy/test/automation-session-cleanup.test.js`：`revision` 4→5、`olderThanDays` 5→10、`promptZh` 断言 `/5 天/`→`/10 天/`、升级用例新 revision 5→6
- [X] T029 验证升级路径：临时 dataDir 装 HEAD 版 rev4 任务后用新预设再装一次 → `installed 4 → upgraded 5`，`olderThanDays=10`，`enabled` 保持 `false`；用户把步骤改成 30 天后重装 → `skipped`，天数保持 30（未被覆盖）
- [X] T030 回归：`node --test test/automation-session-cleanup.test.js` 6/6 通过；`node --test test/automation*.test.js` 205 例 202 通过，2 个失败为既有问题（`automation-packages` 示例包 index sha256 与文件不符、`automation-safety-review` 的 `/\/tmp\//` 断言在 Windows 路径不匹配），与本次改动无关
- [ ] T031 真实客户端实测：启用任务后确认运行日志里的 `cutoff` 为 10 天前（只在测试会话上验证，禁止用真实历史会话）

---

## Phase 8: 修复 - 陈旧标记哈希阻断升级

- [X] T032 改 `demo/wwork-daddy/scripts/automation.js` 的 `installBuiltinTask` 未改动判定：`installedHash === expectedHash || knownHistoricalHashes.includes(installedHash)`（原实现只在标记 `contentHash` 为空时才查历史清单）
- [X] T033 [P] 补用例 `a stale marker hash does not block an upgrade, an edited task still does`：陈旧哈希 + 内容为历史版本 → `upgraded` 且标记哈希被刷新；用户把天数改成 30 → `skipped`、天数保持 30、标记 `managed:false`
- [X] T034 回归：`node --test test/automation-session-cleanup.test.js` 7/7；`node --test test/automation*.test.js` 206 例 203 通过，2 个失败为既有问题（示例包 index sha256 不符、`/\/tmp\//` 断言在 Windows 不匹配）
- [X] T035 本机恢复：`install-win.ps1` 升级被拒后 `automation-builtins.json` 留下 `{"managed":false}`，已用 `writeAutomations` 写回 preset rev5 并重建 `{managed:true,revision:5,contentHash:05e9a4ca…}`；`GET /api/automations` 复核 `days 10 / rev 5 / enabled true / builtinManaged true`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: 无依赖
- **Foundational (Phase 2)**: 依赖 Setup；**阻塞 US1**
- **US1 (Phase 3)**: 依赖 Foundational
- **US2 (Phase 4)**: 依赖 US1 的任务 JSON（T012）
- **US3 (Phase 5)**: 仅依赖 Foundational（`AGENT_EXAMPLES` 在 `automation.js`，与 T004–T008 同文件但不同区域，需串行）
- **Polish (Phase 6)**: 依赖 US1–US3

### Within Each Story

- 测试先写并确认失败（T009–T011 需在 T012 之前可跑通「红」）
- `automation.js` 的四处改动（T004/T005/T006/T008/T019）同文件，必须串行
- `daemon.js` 的三处改动（T002/T003/T007/T013）同文件，必须串行

### Parallel Opportunities

- T009 / T010 / T011 同文件不同用例，可一次写完（同文件不并行落盘，但可同一轮完成）
- T016 / T017 与 T019 / T020 不同故事，可在 US1 完成后并行
- T012（任务 JSON，独立文件）可与 `automation.js` 改动并行

---

## Implementation Strategy

### MVP First

1. Phase 1 → Phase 2 → US1
2. **STOP + VALIDATE**：quickstart 第 3 层对拍通过才算 MVP
3. 再补 US2（默认停用保护）、US3（示例卡片）

### Incremental Delivery

- US1 完成后功能已经可用，但缺默认停用保护，**不要**先发布
- US2 完成才是可发布状态（默认停用的护栏到位）
- US3 只是恢复入口，可随下个版本带上

---

## Notes

- 不可逆操作：T015 只允许拿造出来的测试会话验证，禁止用真实历史会话试
- 同一文件多任务不可并行（`daemon.js`、`automation.js`）
- 每个 checkpoint 停下来独立验证，不要攒到最后一起验
