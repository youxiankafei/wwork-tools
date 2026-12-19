# 043 — WorkDaddy：全项目删除 i18n（面板固定中文）

**Created**: 2026-12-13
**Status**: Draft

## 背景

面板维护着一整套中英双语：`WBS_I18N_EN` 字典 1876 条（807 行）、`wbsTranslateString`/`wbsBuiltinAutomationText`
翻译链、`WBS_LANGUAGE` 66 处分支、`t()` 47 处调用、语言设置卡与 `[data-wbs-language="en"]` CSS，另有 11 个测试文件挂在其上。
使用者只用中文，每次新增文案必须同步英文 key，否则 `i18n-coverage.test.js` 直接红；维护成本落在中文文案上，收益为零。
本次把 WorkDaddy 仓库改为单语（中文）。

## Clarifications

### Session 2026-12-13

- Q: 「去掉 i18n」要做到哪一步？ → A: 彻底删——字典、`wbsTranslateString`、语言开关 CSS、`data-wbs-language` 全删，文案直接写中文。
- Q: 内置自动化任务（`scripts/builtin/automations/*.json`）的英文名翻译去不去？ → A: 一起删，JSON 只留中文 name/description，去掉 inject 侧翻译与对应断言。
- Q: 面板里的语言选项怎么处理？ → A: 删掉语言切换入口与持久化的 language 偏好读取。
- Q: 英文系统 / 英文客户端用户看到全中文，接受吗？ → A: 接受，不做英文兜底。
- Q: `i18n.test.js` 与 `i18n-coverage.test.js` 怎么处置？ → A: 两个文件直接删除。

## 需求

- FR-001 删除 `WBS_I18N_EN`（1876 条）、`wbsI18nMatchers`、`wbsTranslateString`、`escapeRegExp` 等只服务翻译的辅助函数。
- FR-002 删除 `WBS_LANGUAGE` 及其 66 处分支：`t('x')` 47 处改回中文字面量；`WBS_LANGUAGE === 'en' ? A : B` 一律取中文分支；
  时间格式化 `toLocaleString(WBS_LANGUAGE === 'en' ? 'en-US' : 'zh-CN')` 固定 `zh-CN`。
- FR-003 删除语言设置卡（`wbs-language-card` / `wbs-settings-row`、`语言设置已更新` 提示）、语言偏好的读写与持久化字段。
- FR-004 停止写 `data-wbs-language` 与按语言改写 `documentElement.lang`；删除全部 `[data-wbs-language="en"]` 样式（含 `panel{width:880px}`、英文标签宽度覆盖）。
- FR-005 删除只服务英文的并列字段（`titleEn`/`promptEn`/`protocolEn` 一类），保留中文一份；内置 JSON 若无英文字段则不动结构。
- FR-006 `wbsAutomationText` / `wbsBuiltinAutomationText` / `wbsAutomationEditedText` 退化为直接返回原字段（保留函数名，调用点不改）。
- FR-007 删除 `test/i18n.test.js`、`test/i18n-coverage.test.js`；其余 9 个引用 `WBS_LANGUAGE`/字典的测试把断言改为中文期望。
- FR-008 `DAEMON_VERSION` 递增一个版本（纯 inject.js 改动，daemon 只递增版本号）。
- FR-009 自动化示例与 agent 协议的双语内容一并删除：`scripts/automation.js` 里的
  `titleEn`/`promptEn`、`PROTOCOL.en.txt` 生成与 `language === 'en'` 分支（`instructions`、任务标题、
  `protocolPath`）只保留中文；`/api/automations/examples` 与 `/api/automations/capabilities`
  响应里的 `*En` 字段去掉（路由与已有中文字段不变，面板侧对应取值改恒取中文）。
- FR-010 `language` 入参不再参与分支：`/api/automations/agent-bridge` 一类接口保留字段以兼容旧请求，
  但忽略其值。

## 非目标

- 不引入 locales 目录、不做运行时切换、不加第三语言。
- 不改 daemon 路由、账号文件格式、面板交互与布局尺寸（中文一直 460px）。
- 不删 `/api/automations/capabilities` 等接口本身，只去掉其中的英文并列字段（FR-009）。
- 不翻译既有英文专名：WorkBuddy、CodeBuddy、UIN、GitHub、Sentry。

## 波及面

| 文件 | 现状 | 处置 |
|---|---|---|
| `scripts/inject.js` | 84 处 i18n 符号 + 字典 807 行 | 主战场，按 FR-001~006 |
| `scripts/daemon.js` | 仅注释提到「文案已进 WBS_I18N_EN」+ 自动化接口回传 `protocolEn`/`titleEn` | 改注释、递增版本、去掉 `*En` 回传字段 |
| `scripts/automation.js` | 示例 `titleEn`/`promptEn`、`PROTOCOL.en.txt`、`language === 'en'` 分支 | 只留中文（FR-009/010） |
| `scripts/builtin/automations/*.json` | 现有中文 name/description，未见 `nameEn` | 核对后仅在有英文字段时删 |
| `test/i18n.test.js`、`test/i18n-coverage.test.js` | 专测翻译 | 删除 |
| 其余 9 个测试 | 断言含 `WBS_LANGUAGE`/字典 key | 改中文期望 |

## 验收

- `grep -rn "WBS_I18N_EN\|wbsTranslateString\|WBS_LANGUAGE\|data-wbs-language" scripts/ test/` 无命中。
- `node --check scripts/inject.js` 通过；`node --test test/*.test.js` 相对当前基线无新增红。
- 面板中文界面与当前中文模式逐字一致：抽样账号卡片、积分块、每日/成长页、自动化日志、设置页。
- `specs/043` 外的源码改动仅限上表文件。

## 风险

- 66 处三元分支靠人工取舍，漏改会被验收 grep 兜住，但「取错分支」grep 看不出来 → 逐条 `git diff` review + 抽样截图比对。
- 已分享的自动化包若带英文字段，删字段后导入方按可选字段处理；`schemas/automation-package.v1.schema.json` 无需改。
- 英文系统用户从此看到全中文（已确认接受），若日后要恢复需重做字典，不可逆成本已计入决策。
