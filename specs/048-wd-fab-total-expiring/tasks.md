# Tasks: 048 浮球全账号即将过期白色合计

**Input**: Design documents from `/specs/048-wd-fab-total-expiring/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md

**Tests**: spec SC-005 要求；测试任务按需纳入，先写后改。

**Organization**: 按 user story 分组。

## Format: `[ID] [P?] [Story] Description`

## Phase 1: Setup

- [X] T001 确认工作目录 `demo/wwork-daddy/`，`node --check scripts/inject.js` 当前通过、git 工作区无未提交的同文件改动

---

## Phase 2: Foundational (Blocking Prerequisites)

无。改动不引入新模块、不建表、不改接口契约；US1 可直接开始。

**Checkpoint**: 直接进入 US1。

---

## Phase 3: User Story 1 - 浮球一眼看到全局即将过期积分 (Priority: P1) MVP

**Goal**: 浮球下方白色第三段显示所有账户 24h 即将过期积分合计，随现有 60s 刷新。

**Independent Test**: 面板关闭下观察浮球三段；白色段等于账号页各账号「24小时即将过期」之和；等 60s 后随到期边界重算。

### Tests for User Story 1

- [X] T002 [P] [US1] 在 `demo/wwork-daddy/test/fab-usage-expiring.test.js` 增加 `totalExpiringSoon` 单测：多账号求和、空数组记 0、无效段跳过、两位小数（引用 data-model.md `Account.creditSegments` 与 `totalExpiringSoon` 约束）
- [X] T003 [P] [US1] 在同文件增加 `setFabUsageText` 三段输出断言：`<soon> / <used> / <total>`、白色段 `wbs-fab-usage-total`、无数据记 0、`node.hidden = false`

### Implementation for User Story 1

- [X] T004 [US1] 在 `demo/wwork-daddy/scripts/inject.js` 的 `expiringSoonCredits` 旁新增 `totalExpiringSoon(accounts)`：遍历账号调用 `expiringSoonCredits(account.creditSegments)` 求和，`Math.round(total * 100) / 100`，空数组返回 0，不修改入参（data-model.md `totalExpiringSoon(accounts)`）
- [X] T005 [US1] 改 `setFabUsageText(account, accounts)`：新增可选第二参 `accounts`，第三 span 用 `fmtCredits(totalExpiringSoon(accounts))`，无数据记 `0`，拼为 `soonText + ' / ' + usedText + ' / ' + totalText`，`node.hidden = false` 不变（data-model.md `.wbs-fab-usage` 三段格式）
- [X] T006 [US1] 改 `demo/wwork-daddy/scripts/inject.js` 调用点：`refreshFabUsage` 成功分支（约 6846 行）传 `accounts`，失败分支（约 6848 行）传 `null`；`syncFabUsage`（约 17204 行）传 `state.accounts`
- [X] T007 [US1] 在 `demo/wwork-daddy/scripts/inject.js` 的 CSS 数组新增 `.wbs-fab-usage-total{color:#fff}`，紧跟 `.wbs-fab-usage-used`

**Checkpoint**: US1 可独立验证。此时运行 `node test/run-tests.js test/fab-usage-expiring.test.js` 应全绿。

---

## Phase 4: User Story 2 - 三段数值可辨认 (Priority: P2)

**Goal**: 悬浮提示说明绿/黄/白三段含义。

**Independent Test**: 悬浮浮球，title 含「当前账号24小时即将过期」「今日已使用」「全部账号24小时即将过期」。

### Tests for User Story 2

- [X] T008 [P] [US2] 在 `demo/wwork-daddy/test/fab-usage-expiring.test.js` 断言 `fab.setAttribute('title', ...)` 处拼接了三段含义文案

### Implementation for User Story 2

- [X] T009 [US2] 在 `demo/wwork-daddy/scripts/inject.js` 约 17088 行把 `fab.setAttribute('title', WBS_BRAND)` 改为拼接三段含义的 title，保留 `WBS_BRAND` 前缀

**Checkpoint**: US1 + US2 均可独立验证。

---

## Phase 5: Polish & Cross-Cutting Concerns

- [X] T010 运行 `node --check scripts/inject.js`、`node test/run-tests.js test/fab-usage-expiring.test.js`、`git diff --check`，确认输出末尾「真实登录态未变化」。三个相关测试文件共 17/17 通过。
- [ ] T011 按 `quickstart.md` 手工验收 6 项（三段格式、账号卡求和一致、60s 重算、title、异常账号、静默模式）—— 需用户在客户端观察，未代办。
- [X] T012 `git status --short` 列出改动文件给用户体验证；不 commit

---

## Dependencies & Execution Order

### Phase Dependencies

- Setup (T001) → US1 → US2 → Polish
- 无 Foundational 阻塞项

### User Story Dependencies

- US1 (P1)：T002/T003 测试 → T004-T007 实现
- US2 (P2)：依赖 US1 已落地第三段；T008 测试 → T009 实现

### Within Each User Story

- 测试先写、先红，再实现
- T004 在 T005/T006 之前（函数先于调用）
- 同一文件 `inject.js` 的 T004-T007、T009 顺序执行，不并行

### Parallel Opportunities

- T002 与 T003 可并行（同文件不同测试块，单人顺序更稳）
- T008 与 US1 的实现可并行（测试文件不同段）

---

## Implementation Strategy

### MVP First (US1 only)

1. T001 → T002/T003 → T004-T007
2. 停，验证：白段 = 各账号「24小时即将过期」之和；60s 重算
3. 通过后再做 US2

### Incremental Delivery

1. US1 落地 → 独立验收 → 可演示
2. US2 落地 → 补可辨认性 → 全量验收

---

## Notes

- [P] = 不同文件、无依赖；同文件任务按 ID 顺序执行
- 不 commit（用户长期规则）；`git add` 允许
- 测试入口 `test/run-tests.js` 会隔离真实登录态，输出应含「真实登录态未变化」
