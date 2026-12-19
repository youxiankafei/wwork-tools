# Implementation Plan: 043 — WorkDaddy 全项目删除 i18n

**Branch**: `043-wd-remove-i18n` | **Date**: 2026-12-13 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/043-wd-remove-i18n/spec.md`

## Summary

把 `demo/wwork-daddy` 从「中英双语运行时翻译」改为单语中文：删字典 1876 条、`wbsTranslateString` 及 DOM 翻译观察器、`WBS_LANGUAGE` 全部分支、语言设置卡与持久化偏好、`[data-wbs-language="en"]` 专用样式；`t()`/`wbsTranslateString()` 调用点改回中文字面量；删除 2 个 i18n 测试文件、改 9 个残留断言的测试。不改 daemon 路由、账号文件格式、面板尺寸。

## Technical Context

**Language/Version**: Node.js 22（纯 CJS，无构建链）+ 浏览器 JS（注入到 Electron renderer）

**Primary Dependencies**: 无。`scripts/inject.js` 单文件闭包，`scripts/daemon.js` 本地 HTTP 服务

**Storage**: 仅 `localStorage` 的 `workdaddy.ui.language`（本次删除）；账号备份 JSON 与前缀无关，不改

**Testing**: `node --test test/*.test.js`（node:test + assert，源码切片 + vm 断言）

**Target Platform**: Windows / macOS 桌面端 WorkDaddy 注入层

**Project Type**: 桌面应用增强层（单脚本注入 + 本地守护进程）

**Performance Goals**: 删除 DOM MutationObserver 的翻译遍历，注入后首次渲染路径变短（不设指标，方向为正）

**Constraints**: 不许改 `daemon.js` 路由与账号文件格式；`inject.js` 必须 `node --check` 通过；面板 460px 宽度不变

**Scale/Scope**: `scripts/inject.js` 21929 行（字典 807 行、66 处 `WBS_LANGUAGE`、47 处 `t()`、84 处 i18n 符号）+ 11 个测试文件

## Constitution Check

*GATE: 本仓库宪法面向 Java/Maven，WorkDaddy 为 JS 子项目；逐条判定适用性。*

| 原则 | 适用性 | 结论 |
|---|---|---|
| 1.1 禁止行内导包 | Java 专用 | N/A |
| 1.2 命名规范 | JS 不适用 Java 命名 | N/A |
| 1.3 Hutool 优先 | Java 专用 | N/A |
| 2.x 架构 / DI / Starter | Java 专用 | N/A |
| 3.1 HTTP 全路径日志 | daemon 不改 | PASS（无新增 HTTP 调用） |
| 4.1 单测可独立运行 | 适用 | PASS（`node --test <单文件>` 可独跑） |
| 4.3 调研结果落 Markdown | 适用 | PASS（本 spec 目录产出 `research.md`/`quickstart.md`） |
| 5.1 Feature 先行 | 适用 | PASS（`specs/043-wd-remove-i18n/`） |
| 5.4 新建文档优先中文 | 适用 | PASS（plan/research/quickstart 全中文） |

无违规项，`Complexity Tracking` 留空。

## Project Structure

### Documentation (this feature)

```text
specs/043-wd-remove-i18n/
├── spec.md        # 需求与澄清（已完成）
├── plan.md        # 本文件
├── research.md    # Phase 0：删除顺序与风险判定
├── quickstart.md  # Phase 1：验收步骤
└── tasks.md       # Phase 2：/speckit-tasks 产出
```

`data-model.md` 与 `contracts/` 不产出：本次无实体、无对外接口变更（唯一"数据"是删除一个 localStorage key，已在 research.md 记录）。

### Source Code (repository root)

```text
demo/wwork-daddy/
├── scripts/
│   ├── inject.js                     # 主改动：字典 / 翻译链 / 语言开关 / 分支还原
│   ├── daemon.js                     # 仅 1 行注释 + DAEMON_VERSION 递增
│   └── builtin/automations/*.json    # 核对有无英文字段（当前未发现）
└── test/
    ├── i18n.test.js                  # 删除
    ├── i18n-coverage.test.js         # 删除
    └── 其余 9 个                      # 断言改中文期望
```

**Structure Decision**: 单目录子项目，无分包；改动集中在 `scripts/inject.js` 单文件，符合仓库「inject.js 即注入 UI 与内联 CSS」的既有分工。

## 实施顺序（供 tasks 拆解）

1. **先断依赖，再删实现**：先把 `t()` / `wbsTranslateString()` 调用点改回中文，函数保留；再把 `WBS_LANGUAGE === 'en' ? A : B` 统一取 `A`。
2. 删 DOM 翻译机制（`applyI18n` / `applyInjectedI18n` / `i18nObserver` / `i18nApplying` / `isSkipped` / `data-wbs-i18n-skip` 标记）。
3. 删语言设置卡与持久化（`WBS_LANGUAGE_KEY`、`wbsSystemLanguage`、`wbsNormalizeLanguage`、`setLanguage`、`wbs-lang-seg` 同步、`data-wbs-language` / `lang` 写入、4 条英文 CSS）。
4. 删字典与翻译链（`WBS_I18N_EN` 807 行、`wbsI18nBuildMatchers`、`wbsTranslateString`、`escapeRegExp`、`wbsI18nMatchers`）。
5. `wbsAutomationText` / `wbsBuiltinAutomationText` / `wbsAutomationEditedText` 退化为直取字段（保留函数名，调用点不改）。
6. 删英文并列字段（`titleEn`/`promptEn`/`protocolEn` 与 `automation-prompt` 双语样例）。
7. 测试：删 2 个文件、改 9 个。
8. 版本号 + 注释同步（`daemon.js:540` 提到 `WBS_I18N_EN`）。
9. **daemon 侧双语内容**（spec FR-009/010）：`scripts/automation.js` 去 `titleEn`/`promptEn`、
   `PROTOCOL.en.txt` 生成与 `language === 'en'` 分支；`daemon.js` 的 examples/capabilities 响应去掉 `*En` 字段，
   `language` 入参保留但忽略。

## 关键取舍

- **`wbsTranslateString` 调用的重载语义**：部分调用点是「运行时文本翻译」（如 toast、会话用量），删函数后必须显式给中文，不能靠默认参数——逐个改，不批量正则替换。
- **`data-wbs-language="en"` 下 `panel{width:880px}`**：删样式即可，中文一直是 460px，无布局回归。
- **`data-wbs-i18n-skip`**：翻译机制消失后失去意义，按其语义删除属性与其分支；`<span data-wbs-i18n-skip>` 包装层若只是为跳过翻译，一并展平。
- **`localStorage` 旧值**：不主动清理用户已有的 `workdaddy.ui.language`，只是不再读取（避免额外迁移代码）。

## 风险与兜底

| 风险 | 兜底 |
|---|---|
| 66 处三元取错分支（漏改不漏 grep） | 逐文件 `git diff` review + 中文界面抽样比对（账号卡片 / 积分 / 自动化 / 设置） |
| `wbsTranslateString` 还兼作 toast 内容处理 | 逐个调用点确认参数，保留纯字符串直传 |
| 删观察器后 `registerDisposer` 少一个清理项 | 同步删对应 disposer 注册，避免 `destroy` 时空引用 |
| 存量测试红（update-layout 6 条、builtin 任务名 1 条）与本改动无关 | 以改动前后同口径对比失败集合，不新增红即通过 |
