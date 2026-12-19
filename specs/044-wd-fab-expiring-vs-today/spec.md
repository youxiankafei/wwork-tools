# 044 浮球用量徽标改为「即将过期 / 今日使用」双值

## 背景

浮球（`.wbs-fab`）下方 `#wbs-fab-usage` 现在只显示当前账号 `todayUsage.used`（今日已使用积分），
截图里是 `46.94`。用户要求改成同时能看到「24 小时即将过期」的积分——
那个数现在只出现在账号卡的提示行（`fillExpiringSoon` → 「24小时即将过期 12.30」），浮球上看不到。

澄清结论（用户已确认）：

- 显示形式：两个并列，`即将过期 / 今日使用`
- 24 小时即将过期为 0 时：该位显示 `0`，不隐藏整块

## 需求

1. `setFabUsageText` 入参由 `todayUsage` 改为整个 account 对象。
2. 左侧值 = `expiringSoonCredits(account.creditSegments)`，仅 `> 0` 输出数字，否则 `0`。
3. 右侧值 = `account.todayUsage.synced === true ? todayUsage.used : '0'`（沿用现有未同步兜底）。
4. 文本格式 `<即将过期> / <今日使用>`，两者都无数据时 `0 / 0`。
5. `title` 属性写明左右含义，悬浮可辨认（球下无空间放标签）。
6. 三个调用点同步改：`refreshFabUsage`（轮询）、其失败分支（null）、`syncFabUsage`。
7. 无 `CAPS.accounts` 时仍整体隐藏，行为不变。

## 非目标

- 不改 `/api/accounts` 契约：`creditSegments`、`todayUsage` 已在返回里。
- 不改账号卡 `todayUsageHtml` / `fillExpiringSoon`。
- 不改浮球尺寸与 CSS 定位（`.wbs-fab-usage` 的 `min-width:100%` 已能容纳变长文本）。

## 波及面

- `scripts/inject.js`：`setFabUsageText`、`syncFabUsage`、`refreshFabUsage` 三处。
- 测试：新增 `test/fab-usage-expiring.test.js`；`test/credit-request-usage.test.js` 只钉 daemon 的 `todayUsage`，不受影响。

## 验收

1. `即将过期 > 0` 且 `todayUsage.synced` → 显示 `12.3 / 46.94`。
2. `即将过期 = 0` → 显示 `0 / 46.94`。
3. `todayUsage` 未同步 → 右侧 `0`。
4. `creditSegments` 里已过期段（`expiresAt < now`）不计入左侧。
5. 企业不限量账号（无 segments）→ 左侧 `0`。
6. 浮球 `title` 含「24小时即将过期」与「今日已使用」。
