# 056 WorkDaddy 打开面板续期 token 串行节流

## 背景

打开账号面板时前端调用 `POST /api/accounts/refresh-tokens`，daemon 的
`refreshAllAccountTokensOnPanelOpen()` 目前以最多 3 个 worker 并发刷新全部账号，同日多账号
会在同一秒批量请求 token 刷新接口，存在触发风控的风险。需求：改为串行续期，账号之间加随机间隔，
避免同一时刻多个续期请求。

澄清结论（2026-12-19 用户已确认）：

- Q1 并发模型：**严格串行**，同一时刻只允许 1 个续期请求
- Q2 间隔范围：**15–60 秒**均匀随机
- Q3 间隔计时：上一个账号请求**结束后**开始计时；失败账号也照常等间隔
- Q4 第一个账号：**立即续期**，不等待
- Q5 接口返回：`/api/accounts/refresh-tokens` **立即返回**，串行队列在后台继续执行

## 需求

1. 面板打开的批量保活改为严格串行：同一时刻最多 1 个账号的续期请求在途。
2. 第 1 个账号立即续期；之后每个账号在发出请求前，等待 `[15000, 60000]` 毫秒的随机间隔。
3. 间隔从上一个账号续期请求**结束**（成功、失败、跳过均算）开始计时；单个账号失败或跳过不中断队列。
4. `POST /api/accounts/refresh-tokens` 立即返回已受理结果，不等待队列完成；保留现有 in-flight
   批次复用，队列执行中或等待中再次打开面板仍复用同一批次，不新建第二个队列。
5. 账号列表、每日保活判定、`force` 语义、每账号 in-flight 去重、镜像模式跳过规则保持不变。
6. 单账号惰性刷新（签到/积分等非面板入口）不受本节的串行与随机间隔约束。
7. 队列状态（每个账号刷新结果/失败原因）只按现有方式记日志与落盘，不新增对外接口契约。

## 非目标

- 不改 `/api/accounts` 与 `/api/accounts/refresh-tokens` 的请求格式；响应字段细节在 plan 定，但必须保持 `ok` 可判。
- 不改 `token-refresh.js` 的刷新请求实现、失败重试/退避策略。
- 不新增定时器（不做错峰后台定时刷新），仅改面板打开触发的批量保活。
- 不改云端 token 同步方案与镜像模式逻辑。
- 不改账号面板 UI 结构与 `setOpen` 的既有即时 `refresh()`。

## 边界场景

- 只有 1 个账号：无间隔，立即续期。
- 0 个账号：队列直接结束。
- 某账号续期抛错/返回失败：记录结果后继续等待间隔并处理下一个账号。
- 等待期间面板关闭或反复开关：队列不取消、不重复启动。
- 等待期间 daemon 退出：队列随进程消失，下次打开面板重新触发。
- 某账号在等待期间被删除或文件变更：沿用 `performAccountTokenRefresh` 现有读取/写入校验，失败则记结果并继续。

## 波及面

- `scripts/daemon.js`：`refreshAllAccountTokensOnPanelOpen()` 与 `/api/accounts/refresh-tokens` 路由返回。
- `scripts/inject.js`：面板调用处对立即返回结果的兼容（不再依赖 `refreshed > 0` 才二次刷新；如保留后续刷新需另定）。
- 测试：`test/token-refresh-panel.test.js` 需更新断言（串行、15–60s 间隔、立即返回、in-flight 复用）；
  `test/token-refresh*.test.js` 检查是否依赖原 3 并发/等待返回。
- 按仓库 `demo/wwork-tools/AGENTS.md` 规则 6，daemon 行为改动需递增 `scripts/daemon.js` 的 `DAEMON_VERSION` 与 `DAEMON_BUILD_ID`。

## 验收

1. 3 个账号续期时，任意时刻在途续期请求数 ≤ 1，且请求按顺序逐个执行。
2. 第 2、3 个账号的请求开始时间与上一个账号请求结束时间之差在 `15000–60000` 毫秒之间。
3. 第 1 个账号在接口被调用后立即发起续期，不等待随机间隔。
4. 某账号续期失败后，仍在间隔结束后继续下一个账号，最终结果计数与日志正确。
5. `POST /api/accounts/refresh-tokens` 在首个账号尚未完成时即返回成功受理，不阻塞 HTTP 响应。
6. 队列运行中重复调用该接口，返回同一批次结果/已受理，不产生第二组请求。
7. 1 个账号不等待；0 个账号立即空完成。
8. `node --check scripts/daemon.js scripts/inject.js` 与相关 `node:test` 测试通过。
