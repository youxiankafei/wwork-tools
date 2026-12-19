# Data Model: 056 面板续期节流

不新增持久化实体；仅 daemon 内存中的批次状态与结果计数。

## PanelTokenRefreshBatch（内存）

| 字段 | 类型 | 说明 |
|------|------|------|
| `accounts` | `Array<{uid: string}>` | 受理时 `listAccounts(DATA_DIR)` 快照，按原顺序串行处理 |
| `total` | `number` | 账号数；随受理响应返回 |
| `results` | `Array<{refreshed?, skipped?, failed?}>` | 每账号结果，仅用于结束汇总日志 |
| `running` | `boolean` | 队列是否仍在执行（含等待间隔） |
| `acceptedResponse` | `{ok:true, accepted:true, alreadyRunning, total}` | 受理响应；`alreadyRunning` 在复用批次时为 `true` |

**生命周期**：

1. 面板触发且无进行中批次 → 创建批次（`running=true`），立即返回 `alreadyRunning:false`。
2. 面板触发且已有批次 → 不新建队列、不重排账号，返回 `alreadyRunning:true` 与同一 `total`。
3. 队列最后一账号续期结束（或异常）→ 输出汇总日志、清空全局进行中引用；之后再次触发重新建批次。

**校验规则**：

- 账号数 0：批次立即结束，不等待。
- 账号数 1：第 1 个账号立即续期，无等待。
- 间隔：仅 `index > 0` 时在请求发出前等待，取值 `[15000, 60000]` 整数毫秒。

## 不变更的数据

- `token-refresh-state.json` / `accounts/<uid>.info` / 官方登录文件结构不变。
- 每账号 in-flight 去重 `accountTokenRefreshes` 不变。
