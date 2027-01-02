# 062 实现计划

## 改动文件

- `scripts/credit-request-usage.js`：`fetchUsageSinceAnchor` 把现有翻页体收进 `fetchOnce()`；外层最多跑 2 轮，仅当第 1 轮错误消息为 `官方用量接口分页总数发生变化` 时重试，其他错误直接抛。
- `scripts/daemon.js`：`DAEMON_VERSION` 1.2.275 → 1.2.276，`DAEMON_BUILD_ID` 同步递增。
- `test/credit-request-usage.test.js`：新增 total 变动重试成功、两轮都变动仍失败、非 total 错误不重试 3 个用例。

## 影响面

- 调用方：`credit-history-sync.js:116`、`daemon.js:12281`，签名与返回值不变。
- 上游请求：total 变动时多跑一轮分页；稳定时请求次数不变。
- 进度回调：重试轮按本轮状态重新上报。
