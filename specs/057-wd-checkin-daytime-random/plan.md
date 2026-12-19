# Plan: 057 账号签到白天随机错峰

## 改动

1. `scripts/automation.js`
   - 新增 `value.random` 操作（闭区间 `[min, max]` 整数）。
   - `time.now` 新增 `localHour` 格式。
   - `logic.delay` 的 `ms` 支持模板解析。
   - `installBuiltinTask` 支持 `upgradeSchedule` 标记，升级时采用预设 schedule。
2. `scripts/builtin/automations/daily-account-checkin.json`
   - `revision: 2`，`upgradeFromContentHashes` 保留当前版本哈希。
   - `schedule: { type: 'interval', minutes: 5 }`，`upgradeSchedule: true`。
   - 步骤：07:00 时间闸门 → 账号循环 → 查询今日签到状态 → 检查重试到期 → 随机等待 15–60s → 签到 → 失败写入 30–90 分钟后的重试时间。
3. `scripts/daemon.js`
   - `DAEMON_VERSION` 升至 `1.2.272`，同步 `DAEMON_BUILD_ID` 与变更注释。

## 测试

- 新增 `test/automation-checkin-schedule.test.js`：覆盖预设校验、时间闸门、随机等待、失败重试与跳过已签账号。
- 回归 `test/automation-checkin.test.js`、`test/checkin-schedule.test.js`、`test/automation-calendar.test.js`。
