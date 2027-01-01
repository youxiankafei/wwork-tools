# 059 外部请求可观测性与启动并发治理

## 背景

`daemon.log` 复盘暴露出三个问题：

1. 网络瞬时失败只打印 `error.message`（恒为 `fetch failed`），undici 的真实原因 `error.cause` / `error.cause.code` 被丢弃，重试点也没有 `attempt` 与耗时，根因无法定性。
2. `growth-active.js` 的 `readJsonResponse` 先解析 JSON 再判 `response.ok`，401/403 返回 HTML 登录页时报“接口返回了无法解析的数据”，掩盖了登录过期。同模式还存在于 `growth-active.js` 内联点、`growth-daily.js`、`credit-request-usage.js`。
3. 启动 / 唤醒后 20~60 秒内所有账号的批量外部请求同时发出，出现成簇失败与上游 429。

## 澄清记录

- Q1：网络就绪判定 → A：探活优先 + 超时兜底。启动后探测 `PROFILE.apiHost`，任一 HTTP 响应即就绪，15 秒未通则兜底放行。
- Q2：并发上限范围与数值 → B：启动阶段（启动后到就绪后 60 秒）共享上限 3，稳态不限。
- Q3：日志格式 → A：保留原句，末尾追加 ` cause=<cause.message> code=<cause.code> attempt=1/3 duration=12ms`。
- Q4：修改范围 → A：`readJsonResponse` + `growth-active.js` 内联点 + `growth-daily.js` `parseError` + `credit-request-usage.js`。
- Q5：非 2xx 非 JSON 文案 → A：一律 `<模块>接口 HTTP <status>`，能解析出 JSON `msg/message` 时附上。

## 需求

1. 所有 `fetch failed` 日志追加 `cause`、`code`、`attempt=A/B`、`duration=Xms`；非 fetch 错误文案保持不变。
2. 所有“先解析 JSON 再判 `ok`”的响应处理改为先判 `response.ok`；非 2xx 不做 JSON 解析，能解析 JSON 时取 `msg/message` 拼接。
3. 外部请求统一经启动门禁：等待网络探活就绪（15 秒超时兜底）后放行；启动阶段全局并发上限 3，稳态不限制。

## 验收

1. `TypeError: fetch failed` 带 `cause.code` 时，`formatFetchFailure` 输出包含 `cause=... code=...` 及 `attempt`/`duration`；不带 cause 或普通业务错误时原样输出。
2. 非 2xx 返回 HTML 时：成长活跃接口报 `成长活跃接口 HTTP 401`（不再报“无法解析的数据”）；成长中心报 `成长中心接口 HTTP 401`；官方用量报 `官方用量接口 HTTP 401`。
3. 2xx 返回非 JSON 时仍报原“无法解析的数据”文案。
4. 启动时探活未通过前外部请求挂起；探活成功后放行；15 秒仍未通过也放行。
5. 启动阶段并发上限为 3；超过探活就绪 + 60 秒后不再受限。
6. `DAEMON_VERSION` 与 `DAEMON_BUILD_ID` 递增；新增模块单测全部通过。
