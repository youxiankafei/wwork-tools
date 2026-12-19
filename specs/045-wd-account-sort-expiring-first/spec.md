# 045 账号排序：24 小时即将过期积分多的优先

## 背景

账号页「按积分临近时间」模式（`state.accountOrder.mode === 'expiry'`）现在只按
`nearestCreditExpiry(account)` 升序（最近到期的段在前）。用户要求：先按「24 小时内即将过期
的积分合计」降序，谁快烂在手里多，谁排前面；合计相同再走原逻辑。

`expiringSoonCredits` 已在 044 里复用（浮球徽标），这里同一口径（未过期、剩余 > 0、
`0 ≤ expiresAt - now ≤ 24h`）。

## 需求

1. `sortAccountsByCreditExpiry` 的 map 阶段预计算 `soon = expiringSoonCredits(account.creditSegments)`
   （无 segments / Infinity 判定为 0），避免 sort 比较函数里重复遍历。
2. 排序优先级：身份过期靠后 → `preserveOrder`（后台刷新保序）→ fixed/recent 模式按 `sort` 序号
   → **`soon` 降序** → `expiresAt` 升序 → 原始 index 稳定序。
3. `fixed` / `recent` 模式不受影响。
4. 当前账号仍不置顶（042 既有契约）。

## 非目标

- 不改排序 UI（三个 radio 选项与文案）。
- 不改 `nearestCreditExpiry` 与 `expiringSoonCredits` 的计算口径。
- 不改 daemon 的 `sort` 字段维护。

## 波及面

- `scripts/inject.js`：`sortAccountsByCreditExpiry` 一处（map 加字段 + sort 加一级比较）。
- 测试：`test/account-sort.test.js` 加 24h 优先断言；`account-list-stability`、`growth-credit-refresh`
  只依赖「当前账号不置顶 / 稳定序」，不受影响。

## 验收

1. A 账号 24h 内到期 100、B 账号 0 → A 在前，即使 B 的最近到期时间更早（但 > 24h）。
2. A=100、B=50 → A 在前。
3. A=B=0 → 按 `expiresAt` 升序（原逻辑）。
4. 身份过期账号仍在所有有效账号之后。
5. `fixed` / `recent` 模式仍按 `sort` 序号，`soon` 不参与。
