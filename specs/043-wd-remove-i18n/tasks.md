# Tasks: 043 — WorkDaddy 全项目删除 i18n

**Input**: `specs/043-wd-remove-i18n/`（`spec.md` 无 P1/P2 用户故事，本清单按 spec 的 FR 聚类成 4 组，等价替换 US1~US4，映射见下文）

**Prerequisites**: `plan.md`、`spec.md`、`research.md`、`quickstart.md`

**Tests**: 本次不新增测试；仅删除/改写既有测试（spec FR-007、澄清 Q5）

**Story 映射**:
- US1 = spec FR-001~004（面板单语化：字典 / 翻译链 / 分支 / 语言入口 / 英文 CSS）
- US2 = spec FR-009~010（daemon 与自动化示例的英文并列内容）
- US3 = spec FR-005、FR-007（双语字段取值 + 测试收口）
- US4 = spec FR-008（版本递增与部署验收）

## Format: `[ID] [P?] [Story] 描述 + 文件路径`

---

## Phase 1: Setup

- [x] T001 记录改动前测试基线：在 `demo/wwork-daddy/` 跑 `node --test test/*.test.js 2>&1 | grep -E "^not ok"`，把失败用例名单落到临时文件（不进仓库），作为后续"未新增红"的对照

---

## Phase 2: Foundational（阻塞全部 story：先把调用点去函数化，再删实现）

- [x] T002 把 `demo/wwork-daddy/scripts/inject.js` 中 47 处 `t('中文')` 改为中文字面量 `'中文'`（`t` 定义在 2092 行；逐处改，不做正则批替换）
- [x] T003 把 `demo/wwork-daddy/scripts/inject.js` 中 66 处 `WBS_LANGUAGE` 分支统一取中文分支：`WBS_LANGUAGE === 'en' ? A : B` → `B`；`toLocaleString(WBS_LANGUAGE === 'en' ? 'en-US' : 'zh-CN')` → `zh-CN`；`fmtCreditExpiry`/旅行倒计时/自动化日志时间同理
- [x] T004 把 `demo/wwork-daddy/scripts/inject.js` 中剩余 `wbsTranslateString(x, WBS_LANGUAGE)` 调用（约 4238、4474、4479、8213、8214、8280、8299、10885、12262、15710~15718、18312 行）改为直接使用 `x`，保持变量直传语义
- [x] T005 把 `demo/wwork-daddy/scripts/inject.js` 的 `wbsAutomationText` / `wbsBuiltinAutomationText` / `wbsAutomationEditedText`（3300~3342 行）退化为直接取 `task[field]`（保留函数名与签名，调用点不改）
- [x] T006 复查 `demo/wwork-daddy/scripts/*.js`（含 `automation.js`、`session-*.js`、`toast-runtime.js`）是否另有一份 `wbsTranslateString`/`language === 'en'` 实现，把命中位置追加到任务清单（research.md 的未决项）

---

## Phase 3: US1 — 面板单语化

**独立验收**：`grep -n "WBS_I18N_EN\|wbsTranslateString\|WBS_LANGUAGE\|data-wbs-language" demo/wwork-daddy/scripts/inject.js` 无命中，且面板中文界面与改动前一致

- [x] T007 [US1] 删除 `demo/wwork-daddy/scripts/inject.js` 的 DOM 翻译机制：`applyI18n`、`applyInjectedI18n`、`i18nObserver`、`i18nApplying`、`isSkipped`，以及 `registerDisposer` 中对应的 `i18nObserver.disconnect()` 项（4729~4900 区）
- [x] T008 [P] [US1] 删除语言设置入口与持久化：`WBS_LANGUAGE_KEY`（2383 行）、`wbsSystemLanguage`（3199 行）、`wbsNormalizeLanguage`（3203 行）、`setLanguage`（4776 行起）、`.wbs-lang-seg` 状态同步、`data-wbs-language` 与 `documentElement.lang` 写入（4881 行）以及设置页语言卡模板块（13483 行 `wbs-language-card`）
- [x] T009 [P] [US1] 删除 `demo/wwork-daddy/scripts/inject.js` 中 4 条英文专用 CSS（20907 `panel{width:880px}`、20909、20910、20911）与语言卡 CSS（20913、20914）
- [x] T010 [P] [US1] 删除 `data-wbs-i18n-skip` 属性及其分支（8216、8374、10157、10160、10437 行），纯为跳过翻译而存在的包装 `<span data-wbs-i18n-skip>` 展平
- [x] T011 [US1] 删除 `demo/wwork-daddy/scripts/inject.js` 的字典与翻译链：`WBS_I18N_EN`（2392 行起 807 行）、`wbsI18nMatchers`、`escapeRegExp`、`wbsI18nBuildMatchers`、`wbsTranslateString`（3203~3299 区）、`t()` 定义（2092 行）
- [x] T012 [P] [US1] 删除/改写双语取值点：10178 `example.titleEn`、10573 `result.protocolEn`、10596 `example.promptEn` 统一取 `Zh` 字段（字段由接口提供，本任务只改取值为恒定中文）

---

## Phase 4: US2 — daemon 与自动化示例去英文

**独立验收**：`grep -rn "titleEn\|promptEn\|protocolEn\|PROTOCOL.en" demo/wwork-daddy/scripts/` 无命中

- [x] T013 [US2] 删除 `demo/wwork-daddy/scripts/automation.js` 中示例的 `titleEn`/`promptEn`（21、24、25、30、33、34 行附近）
- [x] T014 [P] [US2] 删除 `demo/wwork-daddy/scripts/automation.js` 的英文协议文件与语言分支：`protocolEn`（662、690、708 行）、`language` 归一化（723 行）、`protocolPath` 三元（729 行）、`taskPrompt` 三元（730）、`instructions` 英文数组（731 起）、任务标题三元（751）
- [x] T015 [P] [US2] 修改 `demo/wwork-daddy/scripts/daemon.js`：`/api/automations/examples` 与 `/api/automations/capabilities` 响应去掉 `protocolEn`/`titleEn`/`promptEn`（12418、12481、12485、12487 行）；`language` 入参保留但不再参与分支（12497 行）
- [x] T016 [US2] 修改 `demo/wwork-daddy/scripts/daemon.js` 第 540 行注释（不再提 `WBS_I18N_EN`），并把 `DAEMON_VERSION` 递增到 `1.2.253`、`DAEMON_BUILD_ID` 同步

---

## Phase 5: US3 — 测试收口

**独立验收**：`node --test test/*.test.js` 的失败集合不超出 T001 基线

- [x] T017 [US3] 删除 `demo/wwork-daddy/test/i18n.test.js` 与 `demo/wwork-daddy/test/i18n-coverage.test.js`
- [x] T018 [P] [US3] 改写引用 `WBS_LANGUAGE`/字典 key 的断言为中文期望：`test/automation.test.js`、`test/automation-cards-streak.test.js`、`test/automation-session-cleanup.test.js`、`test/codebuddy-ide-credits.test.js`、`test/growth-rings-ui.test.js`、`test/model-rate-limit.test.js`、`test/panel-version.test.js`、`test/renderer-escaping.test.js`、`test/session-export-ui.test.js`、`test/update-block.test.js`（逐个跑单文件确认）

---

## Phase 6: Polish & 验收

- [x] T019 静态验收：`node --check` 三个脚本；`grep -rn "WBS_I18N_EN\|wbsTranslateString\|WBS_LANGUAGE\|data-wbs-language\|titleEn\|promptEn\|protocolEn" demo/wwork-daddy/scripts demo/wwork-daddy/test` 全空
- [x] T020 测试对照：跑全量测试，与 T001 基线比对失败集合，确认无新增红；把结果写进当日 `.workbuddy/memory/` 日志
- [x] T021 部署与界面核对：按 `specs/043-wd-remove-i18n/quickstart.md` §3、§4 同步到 `%LOCALAPPDATA%\Programs\WorkDaddy\scripts\`、重启 daemon、`POST /api/inject`，用 CDP 9225 断言无 `data-wbs-language`、无 `.wbs-language-card`，并目视账号卡片/设置页/自动化页
- [x] T022 收尾：`git status --short` 列出改动交给用户检查（不 commit）；确认 `scripts/lib.js`、`scripts/session-*.js`、账号文件格式未被改动

---

## Dependencies

- Phase 2（T002~T006）阻塞 Phase 3/4/5：先让所有调用点不再依赖 `t()`/`wbsTranslateString`/`WBS_LANGUAGE`，删实现才不会大面积报错。
- T007 依赖 T011 之前的调用点改造；T011（删字典）必须在 T002~T005 之后。
- Phase 4 与 Phase 3 互不依赖（不同文件），可并行；T015/T016 同文件需串行。
- Phase 5 依赖 Phase 3 与 4：测试断言改的是最终文案。
- T021 依赖 T016 的版本号（daemon 需重启生效）。

## Parallel 示例

```
# inject.js 内任务全部串行（同一文件，避免行冲突）
T002 → T003 → T004 → T005 → T007 → T008 → T009 → T010 → T011 → T012

# 跨文件可并行
T013 (automation.js) ∥ T015 (daemon.js) ∥ T017+T018 (test/)
```

## MVP 范围

T002~T005 + T007 + T011 + T017 完成即可让面板变单语且测试不新增红（US1 最小闭环）；US2/US3 补完才是"全项目"。
