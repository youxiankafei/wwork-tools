# 059 任务清单

- [x] T1 新增 `scripts/fetch-diagnostics.js`：cause 链解析、错误标注、日志格式化。
- [x] T2 新增 `scripts/startup-gate.js`：探活、启动阶段并发信号量、共享门禁接口。
- [x] T3 `scripts/growth-upstream.js`：`fetchThrough` 接入门禁、耗时与 attempt 标注。
- [x] T4 `scripts/growth-active.js`：`ok` 判定前移（`readJsonPayload` + 4 处内联 consume）、缓存补 `errorDetail`。
- [x] T5 `scripts/growth-daily.js`：`ok` 判定前移（`readGrowthPayload` + 4 处 consume）、进度缓存补 `errorDetail`。
- [x] T6 `scripts/credit-request-usage.js`：门禁、耗时标注、非 2xx 先判 `ok`。
- [x] T7 `scripts/token-refresh.js`：门禁、耗时标注、`errorDetail`。
- [x] T8 `scripts/daemon.js`：配置门禁；重试点 attempt/耗时；日志统一 `formatFetchFailure`；错误包装保留 `cause`；递增值。
- [x] T9 新增 `test/fetch-diagnostics.test.js`、`test/startup-gate.test.js`；补 `test/growth-active.test.js`、`test/growth-daily.test.js`、`test/credit-request-usage.test.js` 非 2xx 用例；同步 `test/fab-usage-refresh.test.js` 断言与 `scripts/build-mac-dmg.sh` 打包清单。
- [x] T10 运行相关测试与全量 `node test/run-tests.js`。
