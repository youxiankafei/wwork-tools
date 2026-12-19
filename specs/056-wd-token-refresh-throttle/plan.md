# Implementation Plan: WorkDaddy 打开面板续期 token 串行节流

**Branch**: `056-wd-token-refresh-throttle` | **Date**: 2026-12-19 | **Spec**: `specs/056-wd-token-refresh-throttle/spec.md`

**Input**: Feature specification from `specs/056-wd-token-refresh-throttle/spec.md`

## Summary

把 `scripts/daemon.js` 的 `refreshAllAccountTokensOnPanelOpen()` 从 3 worker 并发改为**单队列串行**：
首个账号立即续期，其余账号在上一个账号续期请求**结束后**随机等待 **15–60 秒**再发下一个；失败或跳过的账号
不中断队列。`POST /api/accounts/refresh-tokens` 只负责启动并**立即返回已受理结果**，进行中的队列复用，
不新建第二组请求。单账号惰性刷新、镜像跳过、每日保活判定与失败策略均不变。

## Technical Context

**Language/Version**: Node.js（WorkDaddy `scripts/daemon.js`，CommonJS）

**Primary Dependencies**: `scripts/token-refresh.js`（`refreshAuthToken` 不变）、Node 内置 `setTimeout`

**Storage**: `token-refresh-state.json`、账号备份 `accounts/<uid>.info`（均不改格式）

**Testing**: `node:test`，运行入口 `node test/run-tests.js`；

**Target Platform**: WorkDaddy daemon（Windows / macOS 桌面端）

**Project Type**: 桌面应用本地守护进程 + 注入面板脚本

**Performance Goals**: 队列串行；N 个账号的批量耗时约 `首账号耗时 + (N-1) × (15–60s) + 其余请求耗时`；HTTP 接口响应不等待队列

**Constraints**: 同一时刻最多 **1** 个批量续期请求在途；间隔 `[15000, 60000]` ms 均匀随机；不新增定时器与外部接口

**Scale/Scope**: 单机账号数（本机实测 14 个备份账号）；改动集中在 daemon 1 个函数 + 路由响应，inject 1 处调用兼容

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- 原则 4.1 单测可独立运行：新增行为测试走 `node:test`，不依赖真实凭证/账号目录；通过。
- 原则 5.1 Feature 先行：spec 056 已建并经 clarify 确认；通过。
- 原则 5.4 文档中文优先：本 feature 文档中文；通过。
- 原则 3.1 外部 HTTP 日志：不改 `refreshAuthToken`，沿用现有脱敏日志，不打印 token；通过。
- 项目宪法 Java 专用条款（导包/Hutool/`@Autowired`）不适用于 `demo/wwork-tools` JS；不视为违规。
- `demo/wwork-tools/AGENTS.md` 规则 6：daemon 行为改动需递增 `DAEMON_VERSION` / `DAEMON_BUILD_ID`；纳入计划。

## Project Structure

### Documentation (this feature)

```text
specs/056-wd-token-refresh-throttle/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── accounts-refresh-tokens.md
└── tasks.md
```

### Source Code (repository root)

```text
demo/wwork-tools/
├── scripts/
│   ├── daemon.js          # refreshAllAccountTokensOnPanelOpen 串行化、立即返回、版本常量
│   └── inject.js          # 面板调用处适配立即返回（去掉按 refreshed 触发的二次 refresh）
└── test/
    ├── token-refresh-panel.test.js   # 更新静态/契约断言
    └── token-refresh-throttle.test.js # 新增：串行、间隔、失败继续、in-flight 复用、立即返回
```

**Structure Decision**: 单项目内改动，不新增模块或文件到 `scripts/`；新增 1 个测试文件。
`token-refresh.js` 保持纯刷新逻辑不变。

## 设计要点

1. **队列状态**：`accountTokenRefreshInFlight` 保留为进行中的批次任务，批次携带 `total`（受理时账号数），
   结束（含异常）后清空；重复调用命中同一任务时返回 `alreadyRunning: true`。
2. **立即返回**：函数先登记批次任务再通过微任务启动执行，随后返回
   `{ok:true, accepted:true, alreadyRunning:false, total}`；路由直接回 200，不 `.then` 等待队列。
3. **串行与间隔**：`for` 循环按 `listAccounts(DATA_DIR)` 顺序执行；第 1 个账号直接
   `refreshAccountBackupToken(uid, {dailyKeepalive:true, force:true})`；之后每次 `await` 随机间隔
   （`15000 + floor(random() * 45001)` ms）再发起下一个；等待计时位于上一个账号请求 Promise 结束后。
4. **失败隔离**：每个账号的 `refreshAccountBackupToken` 包在 `try/catch` 中，统计 `refreshed/skipped/failed`
   并继续；批次结束输出一条脱敏汇总日志。
5. **可测性**：随机间隔与延时注入可用常量/辅助函数（如 `panelTokenRefreshGapMs`、`sleep`），
   测试通过 VM harness 替换 `setTimeout`/`refreshAccountBackupToken` 验证顺序与时长。
6. **inject 适配**：`setOpen` 中 `/api/accounts/refresh-tokens` 调用改为 fire-and-forget（仅 `.catch` 忽略），
   不再按 `result.refreshed` 二次 `refresh()`；既有 `panelRefresh` 即时 `refresh()` 保留。
7. **版本**：`DAEMON_VERSION` 递增 `1.2.270 → 1.2.271`，`DAEMON_BUILD_ID` 改为
   `release-1.2.271-20261219-token-refresh-throttle`。

## Complexity Tracking

无宪法违规项。
