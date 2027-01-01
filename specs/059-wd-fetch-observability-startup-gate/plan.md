# 059 实现计划

## 新增模块

- `scripts/fetch-diagnostics.js`
  - `causeChain` / `describeFetchCause`：沿 `error.cause`（含 `AggregateError.errors[0]`）最多 5 层找最深原因与 `code`。
  - `isFetchFailure`：节点消息含 `fetch failed` 或 `code` 属网络类错误码。
  - `annotateFetchError`：不可枚举属性写 `fetchAttempt / fetchAttempts / fetchDurationMs`。
  - `formatFetchFailure`：仅 fetch 失败追加 ` cause=... code=... attempt=A/B duration=Xms`，其它错误原样返回。
- `scripts/startup-gate.js`
  - `createStartupGate`：`ensureReady` 探活（GET `probeUrl`，任一响应算就绪，失败每 500ms 重试，总超时 15s 兜底）；`run` 先等就绪，启动阶段（就绪前 + 就绪后 60s）用共享信号量限并发 3，稳态直通。
  - 共享门禁：`configure / reset / runGated`；未配置时 `runGated` 直接执行（测试与独立脚本不受影响）。

## 改动文件

- `scripts/growth-upstream.js`：`fetchThrough` 内每次实际 `fetchImpl` 走启动门禁并测量耗时，失败时 `annotateFetchError({attempt, attempts, durationMs})`。
- `scripts/growth-active.js`：新增 `tryParseJson` + `readJsonPayload`（先判 `response.ok` 再解析）；`readJsonResponse`、`requestJson`、`fetchGrowthTodayActive`、`fetchGrowthStreak`、`claimGrowthStreakReward` 统一改用；今日活跃 / 进度缓存失败记录补 `errorDetail`。
- `scripts/growth-daily.js`：新增同样先判 `ok` 的 `readGrowthPayload`，替换 `fetchJson`、`postGrowthJson`、`acceptGrowthTasks`、`claimBuddyTravelReward` 的 consume；`createDailyProgressCache` 失败记录补 `errorDetail`。
- `scripts/credit-request-usage.js`：`fetchUsagePage` 走门禁并测量耗时；401/非 2xx 不再先解析 JSON，报 `官方用量接口 HTTP <status>`（JSON 带 msg 时附上）。
- `scripts/token-refresh.js`：`refreshAuthToken` 的 fetch 走门禁并测量耗时；失败返回 `errorDetail`（保留原 `error`）。
- `scripts/daemon.js`：
  - 顶部引入并在 `log` 后 `configureStartupGate({ probeUrl: apiHost + '/' })`。
  - `robustFetchResource` / `robustFetchEnterpriseResource` 每次尝试记录耗时并标注 attempt/attempts；`fetchEnterpriseResource` 包装错误时保留 `cause`；`resolveEnterpriseId`、`dailyCheckin` 测量耗时并标注。
  - 所有 fetch 失败可能落到的日志改用 `formatFetchFailure`；growth 缓存日志优先取 `errorDetail`。
  - 递增 `DAEMON_VERSION` 与 `DAEMON_BUILD_ID`。

## 影响面

- 日志文案：仅 fetch 失败追加后缀；其它错误字符串不变。
- HTTP 错误分类：非 2xx 不再产生“无法解析的数据”；2xx 非 JSON 文案不变。
- 启动：外部请求在探活成功前等待，最多 15s；启动后 60s 内全局并发 3。
- 测试：新增 `test/fetch-diagnostics.test.js`、`test/startup-gate.test.js`，并补 growth/credit 相关非 2xx 断言。
