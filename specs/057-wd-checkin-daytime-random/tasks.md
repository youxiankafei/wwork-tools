# Tasks: 057 账号签到白天随机错峰

- [ ] T1 `scripts/automation.js` 新增 `value.random`、`time.now` `localHour`、`logic.delay` 模板毫秒、`upgradeSchedule`
- [ ] T2 重写 `scripts/builtin/automations/daily-account-checkin.json` 为 5 分钟检查、07:00 闸门、15–60s 随机、30–90 分钟重试
- [ ] T3 升级 `scripts/daemon.js` 版本与 changelog
- [ ] T4 新增 `test/automation-checkin-schedule.test.js` 并跑相关回归
