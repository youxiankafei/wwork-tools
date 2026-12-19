# Tasks: 056 WorkDaddy 打开面板续期 token 串行节流

**Input**: `specs/056-wd-token-refresh-throttle/`（plan.md / spec.md / research.md / data-model.md / contracts/accounts-refresh-tokens.md）

## Phase 1: Setup

- 无需初始化：改动限于 `demo/wwork-tools/` 现有脚本与测试。

## Phase 2: User Story 1 (P1) - 串行续期与随机间隔

**Goal**: 面板批量保活同一时刻最多 1 个续期请求，账号间 15–60 秒随机间隔，首个立即，失败继续。

- [X] T001 [US1] 在 `demo/wwork-tools/scripts/daemon.js` 的 `refreshAllAccountTokensOnPanelOpen()` 中把 3 worker 并发改为单队列 `for` 串行：按 `PanelTokenRefreshBatch.accounts`（`data-model.md`）原顺序，第 1 个账号直接 `refreshAccountBackupToken(uid,{dailyKeepalive:true,force:true})`，`index > 0` 时先 `await` `panelTokenRefreshGapMs()`（`15000 + floor(Math.random()*45001)` ms）再发请求；每账号 `try/catch`，失败/跳过继续并累计 `results`；结束输出脱敏汇总日志。
- [X] T002 [US1] 在 `demo/wwork-tools/scripts/daemon.js` 定义间隔常量/辅助函数并复用已有 `sleep(ms)`，确保间隔从上一个账号请求 Promise 结束后开始计时（`PanelTokenRefreshBatch.results` 仅用于汇总日志）。

## Phase 3: User Story 2 (P2) - 立即返回与批次复用

**Goal**: `POST /api/accounts/refresh-tokens` 立即返回受理结果，进行中批次复用不新建队列。

- [X] T003 [US2] 修改 `demo/wwork-tools/scripts/daemon.js` 的 `refreshAllAccountTokensOnPanelOpen()`：先登记批次（`PanelTokenRefreshBatch.running=true`、`.total`、`.accounts`）再启动后台任务，立即返回 `PanelTokenRefreshBatch.acceptedResponse`（`{ok:true,accepted:true,alreadyRunning:false,total}`）；已有批次时返回 `alreadyRunning:true` 且不新建队列；任务 `finally` 清空全局引用并置 `running=false`。契约见 `contracts/accounts-refresh-tokens.md`。
- [X] T004 [US2] 确认 `demo/wwork-tools/scripts/daemon.js` 的 `/api/accounts/refresh-tokens` 路由：保持 `.then((result) => json(res, 200, result))` 即立即返回受理对象，不等待后台队列；异常路径保持现有 500 响应与脱敏日志。

## Phase 4: User Story 3 (P3) - 面板兼容、版本与验证

**Goal**: 面板兼容立即返回，版本递增，测试与 quickstart 通过。

- [X] T005 [P] [US3] 更新 `demo/wwork-tools/scripts/inject.js` 的 `setOpen` 面板调用：`/api/accounts/refresh-tokens` 改为 fire-and-forget（去掉 `Number(result.refreshed) <= 0` 判断与二次 `refresh()`，保留 `.catch(function(){})` 与既有 `panelRefresh = refresh()`）。
- [X] T006 [P] [US3] 新增 `demo/wwork-tools/test/token-refresh-throttle.test.js`：用 VM harness/假 `setTimeout` 与假 `refreshAccountBackupToken` 断言 3 账号串行（最大在途 1）、首账号无等待、后续间隔落在 `[15000,60000]`、失败后继续、重复调用返回 `alreadyRunning:true` 且不增加刷新次数、0/1 账号边界。
- [X] T007 [P] [US3] 更新 `demo/wwork-tools/test/token-refresh-panel.test.js`：断言串行/立即返回/in-flight 复用与 inject 不再依赖 `refreshed > 0` 二次刷新；复核 `test/token-refresh.test.js`、`test/token-refresh-persistence.test.js` 无需改动。
- [X] T008 [US3] 在 `demo/wwork-tools/scripts/daemon.js` 递增 `DAEMON_VERSION`（`1.2.270 → 1.2.271`）与 `DAEMON_BUILD_ID`（`release-1.2.271-20261219-token-refresh-throttle`）。
- [X] T009 [P] [US3] 运行 `node --check scripts/daemon.js scripts/inject.js`、`node test/run-tests.js test/token-refresh-throttle.test.js test/token-refresh-panel.test.js test/token-refresh-persistence.test.js test/token-refresh.test.js`，并按 `quickstart.md` 核对验收；`git diff --check` 干净。

## Dependencies & Execution Order

- T001 → T002 → T003 → T004（均改 `scripts/daemon.js`，串行）
- T005（`scripts/inject.js`）依赖 T003/T004 的响应契约，可与 T006 并行
- T006/T007（测试文件）可在契约确定后并行编写（TDD：先写失败断言）
- T008 依赖 T004；T009 最后执行

## Parallel Example

```bash
# 契约确定后可并行：
# T005: 修改 scripts/inject.js
# T006: 新增 test/token-refresh-throttle.test.js
# T007: 更新 test/token-refresh-panel.test.js
```

## Implementation Strategy

MVP = US1 + US2（串行 + 立即返回），完成 T001–T004 后即可用 T003 断言验证；US3 补齐面板兼容、版本与测试后跑 T009 全量验证。不自动 commit。
