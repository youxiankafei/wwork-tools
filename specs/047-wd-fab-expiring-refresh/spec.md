# 047 WorkDaddy 浮球「即将过期」绿色数值定时刷新

## 背景

浮球下方 `即将过期 / 今日使用` 双值（spec 044）。黄色「今日使用」由 daemon 60s 定时
`creditUsageSyncTimer` → `syncCurrentCreditUsage` 写 credit-usage.db，面板关闭时也刷新。
绿色「24 小时即将过期」来自 `creditSegments` → `accountCreditCache`，该缓存此前只有
打开面板查 `/api/credits` 时才写 `accountCreditCache.set(uid, r)`。面板关闭时绿色停滞。

## 需求

1. daemon 侧 60s 定时 `creditUsageSyncTimer`：在同步今日用量的同时，读取当前账号凭据，
   `fetchCredits(token, account)` 取 segments，`accountCreditCache.set(uid, r)` 写缓存。
2. 失败隔离：fetchCredits 失败或身份过期只记日志，不影响已有今日用量同步；已有定时
   的 `accountSwitchInProgress` / `isAccountIdentityExpired` 守卫不变。
3. 前端不改：`refreshFabUsage` 60s 轮询 `/api/accounts`，daemon `/api/accounts` 已把
   `accountCreditCache` 的 creditSegments 合进返回，前端重绘绿色。
4. 递增 `DAEMON_VERSION` / `DAEMON_BUILD_ID`，遵循仓库 AGENTS.md 规则 6。

## 非目标

- 不改 `/api/accounts`、`/api/credits` 契约。
- 不改浮球 UI / CSS / `setFabUsageText`。
- 不做所有账号后台刷新，只刷当前账号（与今日用量口径一致）。
- 不改 fetchCredits 的重试 / 限流 / 企业分流逻辑。

## 波及面

- `scripts/daemon.js`：`creditUsageSyncTimer` 回调 + 版本号常量与注释。
- 测试：新增 `test/fab-usage-refresh.test.js`（静态断言定时链路与失败隔离）。

## 验收

1. 面板关闭状态下，daemon 60s tick 会刷新当前账号 creditSegments 缓存。
2. 前端 60s 轮询读到新 creditSegments，绿色「即将过期」随之变化。
3. fetchCredits 抛错时今日用量同步照常执行，不写坏 creditSegments 缓存。
4. 切号中 / 身份过期不触发刷新。
5. `node --check scripts/daemon.js` 与 `test/run-tests.js` 通过，`git diff --check` 干净。
