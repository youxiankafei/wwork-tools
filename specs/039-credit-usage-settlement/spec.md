# 039 - 积分用量增量同步的结算补全

## 问题

官方 `POST /billing/meter/get-user-request-usage` 返回的 `credit` 是异步结算的：请求刚结束时值偏低，之后继续上涨。

实测同一 requestId（2026-12-13）：

| requestTime | 首次入库 | 17:15 接口返回 |
|---|---|---|
| 16:57 `01a26e9e96f378d1` | 3.46 | 9.69 |
| 17:02 `01a26ea38f00798b` | 2.93 | 9.70 |
| 17:08 `01a26ea89d9178f0` | 3.81 | 5.46 |

面板今日合计 11.52（2.93 + 5.13 + 3.46），官网 24.52（9.70 + 5.13 + 9.69）。

根因：`syncCurrentCreditUsage` 用 `anchorRequestId` 增量翻页，翻到 anchor 立即 `break`。已入库的记录永远落在 anchor 之后，永不重读，`ON CONFLICT DO UPDATE credit = excluded.credit` 因此永不触发。低值被当成最终值。

## 范围

改 `demo/wwork-daddy/scripts/` 三个文件：

- `credit-usage-store.js`
  - `credit_usage_records` 增列 `settled INTEGER NOT NULL DEFAULT 0`、`observed_credit REAL NOT NULL DEFAULT 0`（`ALTER TABLE ADD COLUMN`，缺少才加，老库原地迁移）
  - `saveRecords` 按记录级判定写入 `settled`：同一 requestId 连续两次读到相同 `credit`（容差 1e-6）且距 `requestTime` ≥ 30 分钟 ⇒ `1`；已 `settled=1` 的行不回落
  - 新增 `oldestUnsettledDate(uid)`：`MIN(usage_date) WHERE settled = 0`
- `daemon.js`
  - `syncCurrentCreditUsage` 不再传 `anchorRequestId`，窗口内全量翻页
  - 窗口起点取 `oldestUnsettledDate` 的 0 点，无未结算记录时退回今天 0 点
  - `CREDIT_USAGE_REFRESH_MS` 15000 → 60000
- `test/credit-usage-store.test.js`：补 settled 判定、迁移、`oldestUnsettledDate` 用例

## 不改

- `credit-request-usage.js` 的 `anchorRequestId` 参数与行为（`credit-history-sync.js` 仍走默认值，不传 anchor）
- 前端展示、`credit-stats-cache.json` 那条按天聚合路径
- 存量数据不修正：已冻结的低值保持原样，只保证新产生的记录最终收敛

## 风险

- 窗口起点由 `oldestUnsettledDate` 决定，结算慢时窗口自动拉长；单窗口上限仍受 `maxPages × pageSize`（10000 条）约束
- 每分钟全量重扫，请求量低于现状（现状 15 秒 × 1 页 ≈ 4 次/分，改后 60 秒 × 1~3 页）
