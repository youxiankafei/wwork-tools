# Phase 0 研究：自动化任务「清理久期历史会话」

**Feature**: 032-automation-session-cleanup | **Date**: 2026-12-12

## 决策 1：清理能力必须在 daemon 进程内实现

**Decision**: 新增原生自动化能力 `session.cleanup`，由 `runDeps.sessionCleanup` 注入，不在任务 JSON 里用 `http.request` 调本机 API。

**Rationale**:
- `handleApi` 对非白名单路径强制 `hasApiToken(req)`（`daemon.js:12258`、`isApiRequestAuthorized`），任务需要 `X-WorkDaddy-Token` 才能调通。
- `automationHttpRequest` 会剥掉 `authorization` / `cookie`（`daemon.js:4229`），本机 token 只能放在自定义头里；而任务 JSON 是明文可导出、可分享、可上传公开仓库的，把本地 API token 写进任务等于交出本机删除权限。
- 能力放在进程内还能直接复用 `assertAccountSwitchIdle` 与删除守卫，不需要跨进程重试。

**Alternatives considered**:
- 用 `http.request` 调 `127.0.0.1:<port>/api/sessions/delete` —— 否决，凭据泄漏面太大。
- 复用面板 `inject.js` 走 CDP 点击删除按钮 —— 否决，依赖 UI 结构，账号切换后页面未必稳定，且无法精确表达「5 天前」筛选。

## 决策 2：抽出 `deleteSessionsInternal`，路由与清理共用

**Decision**: 把 `/api/sessions/delete` 路由体内联逻辑抽成 `async function deleteSessionsInternal(body)`，返回 `{ status, body }`；路由只做 `readBody` + `json`，清理能力直接调用它。

**Rationale**:
- 现有删除逻辑约 100 行，包含 lineage 收集、账号归属校验、文件清理、规则记录、DB 删除的顺序约定（「先文件后 DB，失败保留可重试锚点」）。
- 复制一份必然漂移：两处不可逆删除实现，后续任何修复只改一处就是数据风险。
- 抽出后路由行为、返回码、previewToken 语义完全不变，风险局限在「函数签名搬运」。

**Alternatives considered**:
- 在清理函数里重写一遍删除 —— 否决，双份实现。
- 让清理能力直接发内部 HTTP —— 否决，同决策 1。

## 决策 3：运行中会话用「二分拆批」兜底，而不是只信任库里 status

**Decision**: 先用 SQL 按 `status IN ('Working','Planning')` 剔除；删除若仍因「当前账号有会话仍在运行」失败，则把本批对半拆分重试，直到单个会话；单个仍失败则计入 `failed` 并继续。

**Rationale**:
- `sessions.status` 来自 CodeBuddy ItemTable，可能滞后于真实忙闲；`assertSessionSyncIdle`（`daemon.js:5432`）是权威判定，且一失败就整批拒绝，不告诉你是哪一个。
- 不分批的话，只要有 1 个卡死会话，整轮清理全挂（spec FR-006 要求不得中断）。
- 二分只在失败路径触发，正常路径零额外开销；最坏情况 200 个候选也只多出对数级调用。

**Alternatives considered**:
- 逐条删 —— 否决，200 次串行，正常路径也慢 200 倍。
- 用 `window.__wbsSessionsBusy(ids)` 预判 —— 只返回聚合布尔值，定位不到具体是哪个会话忙。

## 决策 4：提示只在有动作时弹

**Decision**: `deleted + skipped + failed` 全为 0 时只写运行日志，不弹 toast；否则弹一行「已清理 N / 跳过 M / 失败 K」。

**Rationale**: 该任务每次切号都触发（范围取全部账号），无一删时每次弹「已清理 0 个」属纯噪音，且切号本身就是高频动作。spec FR-009 据此调整为「存在删除或跳过时汇报」。

## 决策 5：`lineage` 必须预览后再删，同一轮内两步走

**Decision**: 清理函数先 `{ ids, scope:'lineage', preview:true }` 取 `previewToken`，再带 token 提交；两次调用之间候选集变化导致 409 时丢弃本轮，不重试。

**Rationale**: `scope=lineage` 要求 token 与当前匹配行一致（`daemon.js:14873`），这是防「删除范围被并发改动」的唯一保护。自动任务无人值守，靠丢弃本轮保证不会删到未经确认的集合。

## 决策 6：内置任务默认停用，加示例卡片

**Decision**: 新增 `scripts/builtin/automations/cleanup-old-sessions.json`（`enabled:false`、`revision:4`、`schedule daily 00:00`），并加入 `daemon.js` 预设安装清单；同时在 `AGENT_EXAMPLES` 加一条示例。

**Rationale**:
- `installBuiltinTask` 通过 `automation-builtins.json` 标记管理升级：首次安装写入，用户删除后不再重建（无标记则跳过），符合「内置但不强推」。
- 任务带跨账号不可逆删除，默认启用等于替用户做不可逆决策；默认停用 + 说明文字是唯一护栏。
- 示例卡片覆盖「内置任务被删掉」的恢复路径。

**Alternatives considered**: 默认启用 —— 否决，见上。只做示例卡片 —— 否决，用户明确要「自动化菜单下增加任务」。

## 未解决项

无。spec 中 `NEEDS CLARIFICATION` 为 0，Constitution Check 无违规。
