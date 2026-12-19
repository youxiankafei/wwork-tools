# Research: 056 面板续期节流

## Decision: 严格串行而非降低并发数

- **Decision**: 批量保活改为单队列串行，同一时刻最多 1 个续期请求在途。
- **Rationale**: 用户明确要求“账号间需随机间隔才续期下一个”，任何并发都会让账号间请求出现重叠；
  串行也让“上一个请求结束 → 下一个开始”的间隔语义可精确验证。
- **Alternatives considered**:
  - 保留 3 worker + 每账号启动延迟：仍可能出现两个账号同时请求，不满足“防止同一时间请求”。
  - 全局互斥所有刷新入口：会阻塞签到/积分的惰性刷新，超出需求。

## Decision: 随机间隔 15–60 秒，按上一个请求结束后计时

- **Decision**: 第 1 个账号立即续期；从第 2 个起，在每个账号请求前等待 `15000 + floor(Math.random() * 45001)` ms。
- **Rationale**: 用户确认 15–60 秒均匀随机、上一个结束后计时、失败也照常等待；下限 15 秒避免随机到近 0 秒。
- **Alternatives considered**:
  - 0–60 秒：随机可能接近 0，等于没节流。
  - 开始到开始计时：与“请求不重叠 + 结束后间隔”语义冲突。

## Decision: 接口立即返回，后台任务继续；复用进行中的批次

- **Decision**: `POST /api/accounts/refresh-tokens` 返回 `200 {ok:true, accepted:true, alreadyRunning, total}`，
  队列在后台执行；`accountTokenRefreshInFlight` 存在时直接返回 `alreadyRunning:true`。
- **Rationale**: 串行 + 间隔使 N 个账号可能耗时数分钟，继续等待会长时间挂住 HTTP 请求与面板；
  用户已确认立即返回。
- **Alternatives considered**:
  - 继续等待全部完成：最坏 14 个账号约 7–14 分钟才响应，不可接受。
  - 新增状态查询接口供前端轮询：超出“不新增对外接口契约”的要求。

## Decision: 面板调用去掉按 `refreshed` 触发的二次刷新

- **Decision**: `inject.js` 的 `setOpen` 中 `/api/accounts/refresh-tokens` 请求改为只 `.catch` 忽略失败；
  保留既有 `panelRefresh = refresh()` 即时刷新。
- **Rationale**: 旧代码 `Number(result.refreshed) <= 0` 在字段缺失时是 `NaN <= 0`（false），反而会触发一次
  无意义的即时 `refresh()`；立即返回后没有最终 `refreshed` 计数，显式去掉二次刷新更清晰。
- **Alternatives considered**:
  - 响应返回 `refreshed: 0` 让旧代码静默跳过：语义误导，且依赖调用方的怪癖判断。

## Decision: 失败继续、不改刷新请求实现与失败退避

- **Decision**: 单账号失败/跳过只计数并记日志，队列继续等待间隔后处理下一个；`token-refresh.js` 不动。
- **Rationale**: 符合 spec 非目标与澄清结论 Q3；现有刷新/落盘/加密逻辑已有测试保护。
