# Research: 048 浮球全账号即将过期白色合计

## 数据源决策

**Decision**: 第三段白色合计从 `refreshFabUsage` 已取得的 `accounts` 全量数组计算，不新增请求、不改 daemon。

**Rationale**: daemon 的 `/api/accounts` 路由已把 `accountCreditCache` 的 `creditSegments` 合进每个账号（`daemon.js:8645`），前端 `refreshFabUsage` 轮询该接口时已持有全部账号对象（`inject.js:6843`）。绿色段只用当前账号，白色段改用同一份数据里所有账号，零额外成本。

**Alternatives considered**:
- 每 60s 对所有账号 `fetchCredits`（`refreshCreditRotationAccounts` 同款）：请求量放大到 15 账号 × 60 次/小时 ≈ 900 次/小时，有风控/封号风险。已排除。
- 从 `account-credit-cache.json` 直接读文件：前端进程无文件系统权限，且绕过 daemon 契约。已排除。

## 计算口径

**Decision**: 新增 `totalExpiringSoon(accounts)`，对每个账号调用现有 `expiringSoonCredits(account.creditSegments)` 后求和，结果 `Math.round(total * 100) / 100`。

**Rationale**: 复用 044/047 已落地的 24h 判定（`remaining > 0` 且 `expiresAt` 为数字且 `0 <= expiresAt - now <= 86400000`），保证白色 = 各账号「24小时即将过期」提示行之和。求和后再四舍五入一次，避免逐账号误差累积。

**Alternatives considered**: 内联展开求和逻辑——口径易与 `expiringSoonCredits` 漂移，不选。

## setFabUsageText 入参

**Decision**: `setFabUsageText(account, accounts)` 增加第二参数 `accounts`（全量账号数组，可空）；缺省时退化为只算当前账号的旧行为，白色段记 0。

**Rationale**: 4 个调用点中，`refreshFabUsage` 成功分支（6846）和 `syncFabUsage`（17204）都能拿到全量数组；失败分支（6848）传 `null`。加参数不改变现有调用语义，向后兼容。

**Alternatives considered**: 从全局 `state` 直接读账号列表——函数当时可能被 `refreshFabUsage` 在 state 尚未填充时调用，且全局读取让纯函数测试变难。不选。

## 悬浮提示落点

**Decision**: 在现有 `fab.setAttribute('title', WBS_BRAND)`（`inject.js:17088`）处把三段含义拼进 title，不动数值区的 `pointer-events:none`。

**Rationale**: `.wbs-fab-usage` 是 `pointer-events:none`，给它单独设 title 不会触发悬浮提示；父级 `fab` 的 title 才是实际显示的那条。改一行字符串即可，不引入点击拦截风险。

**Alternatives considered**: 给数值区设 title 并放开 `pointer-events`——会挡住浮球点击，破坏 044 之前的交互。不选。

## 测试落点

**Decision**: 扩展 `test/fab-usage-expiring.test.js`，用现有 `fnSource()` 切片法单测 `totalExpiringSoon` 与 `setFabUsageText` 的三段输出；既有断言保留并更新第三段。

**Rationale**: 该文件已是浮球徽标的守卫测试，新增用例就近维护；`run-tests.js` 隔离真实登录态，不会切号。

**Alternatives considered**: 新建测试文件——同一行为分散两处，不选。

## 无关项

- 不改 `/api/accounts`、`/api/credits` 契约。
- 不改 daemon 定时、重试、企业分流逻辑。
- 不改 `DAEMON_VERSION` / `DAEMON_BUILD_ID`（本次无 daemon 变更）。
- 不涉及数据迁移、外部服务、合规约束。
