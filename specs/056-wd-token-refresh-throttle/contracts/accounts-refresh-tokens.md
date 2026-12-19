# Contract: `POST /api/accounts/refresh-tokens`

仅本机 `127.0.0.1` daemon 接口（沿用现有鉴权与路由分发）。

## Request

```http
POST /api/accounts/refresh-tokens
Content-Type: application/json

{}
```

请求体格式不变。

## Response (200)

立即返回，不等待后台队列完成：

```json
{
  "ok": true,
  "accepted": true,
  "alreadyRunning": false,
  "total": 3
}
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `ok` | `boolean` | 恒为 `true`，表示已受理 |
| `accepted` | `boolean` | 队列已启动或已在运行 |
| `alreadyRunning` | `boolean` | `true` 表示复用了进行中的批次，未新建队列 |
| `total` | `number` | 本批次待处理账号数 |

## Errors (500)

沿用现有路由异常处理：`{ok:false, error:'账号 token 刷新失败'}` 并记脱敏日志（仅在创建批次同步抛错等异常路径）。

## 行为约束

- **串行**：同一时刻最多 1 个账号续期请求在途。
- **首账号立即**：第 1 个账号不等待随机间隔。
- **间隔**：第 2 个起，等待上一个账号请求**结束**后 `15000–60000` ms 再发下一个。
- **失败继续**：单账号失败/跳过不中断队列。
- **幂等复用**：队列运行（含等待间隔）期间重复调用不产生第二组请求。
- **不影响**：`GET /api/accounts` 响应结构与 `refreshAuthToken` 上游请求格式不变。
