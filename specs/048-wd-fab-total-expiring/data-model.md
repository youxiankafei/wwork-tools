# Data Model: 048 浮球全账号即将过期白色合计

## 输入实体（只读，来自 `/api/accounts`）

### Account

- `uid`: 账号唯一标识，string。
- `creditSegments`: 积分段数组，可空；每项：
  - `remaining`: 剩余额，number。
  - `expiresAt`: 到期时间戳，number（毫秒）。
- 有效性：身份过期账号的 `creditSegments` 由 daemon 置空，前端无需单独过滤。

## 派生值

### totalExpiringSoon(accounts) → number

- 遍历 `accounts`，对每个账号取 `expiringSoonCredits(account.creditSegments)` 求和。
- `accounts` 为空或非数组 → 返回 0。
- 结果保留两位小数（`Math.round(total * 100) / 100`）。
- 不修改输入对象。

### expiringSoonCredits(segments) → number（现有，复用）

- 计入条件：`remaining > 0` 且 `expiresAt` 是 number 且 `0 <= expiresAt - now <= 86400000`。
- 返回 `Math.round(total * 100) / 100`。

## 展示字段

### 浮球数值区 `.wbs-fab-usage`

三段，均为字符串，缺省 `0`：

| 段 | CSS 类 | 色 | 来源 |
|----|--------|----|------|
| 当前账号 24h 即将过期 | `.wbs-fab-usage-soon` | `#ffffff` | `expiringSoonCredits(current.creditSegments)` |
| 今日已使用 | `.wbs-fab-usage-used` | `#ffd166` | `current.todayUsage.used`（需 `synced === true`） |
| 全账号 24h 即将过期 | `.wbs-fab-usage-total` | `#4ee98a` | `totalExpiringSoon(accounts)` |

- 拼接格式 `<soon> / <used> / <total>`。
- 任一段无数据记 `0`，整块不隐藏（`node.hidden = false`）。
- `CAPS.accounts` 为假时整块隐藏；`is-quiet` 静默模式整块隐藏（现有 CSS 不变）。
