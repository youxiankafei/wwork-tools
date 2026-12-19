# Phase 1 数据模型：自动化任务「清理久期历史会话」

**Feature**: 032-automation-session-cleanup | **Date**: 2026-12-12

本 feature 不新增表、不新增列、不做迁移。数据模型只描述「读哪些字段、产出什么结构」。

## 1. 会话记录（既有 `sessions` 表，只读筛选）

| 字段 | 用途 | 清理判定 |
|---|---|---|
| `id` | 会话 ID，删除入参 | 必填，`isValidSessionId` 通过 |
| `user_id` | 归属账号，`''` 表示共享会话 | 不参与过滤（范围=全部账号） |
| `deleted_at` | 软删标记 | 只取 `IS NULL` |
| `is_background_automation` | 后台自动化会话标记 | 只取 `COALESCE(...,0)=0` |
| `last_activity_at` | 最近活动时间 | 过期判定首选 |
| `updated_at` | 最后修改时间 | 次选 |
| `created_at` | 创建时间 | 末选 |
| `status` | `Working` / `Planning` / 其他 | `Working`、`Planning` 剔除并计入跳过 |

**过期表达式**：`COALESCE(last_activity_at, updated_at, created_at) < now - olderThanDays * 86400000`

**候选查询**（只读，参数化）:

```sql
SELECT id, user_id, status
FROM sessions
WHERE deleted_at IS NULL
  AND COALESCE(is_background_automation, 0) = 0
  AND COALESCE(last_activity_at, updated_at, created_at) < ?
ORDER BY COALESCE(last_activity_at, updated_at, created_at) ASC, id ASC
LIMIT ?;
```

排序列与面板会话列表口径一致（同为 `COALESCE(last_activity_at, updated_at, created_at)`），保证用户手工看到的「最早会话」和任务删的是同一批。

## 2. 清理结果（运行期内存对象，`saveAs` 后可引用）

| 字段 | 类型 | 说明 |
|---|---|---|
| `ok` | boolean | 本轮是否未中断 |
| `deleted` | number | 实际删除数（含 lineage 级联副本之外的物理 ID 数） |
| `skipped` | number | 因运行中（`Working`/`Planning`）被剔除的会话数 |
| `failed` | number | 拆批后仍删不掉的个数 |
| `scanned` | number | 本轮查询命中的候选总数（含超限未处理的） |
| `cutoff` | number | 计算出的时间戳，便于对拍 |
| `olderThanDays` | number | 本次入参，便于日志核对 |

级联删除的副本数与文件数由 `/api/sessions/delete` 返回（`cascaded`、`filesRemoved`），只在运行日志里体现，不进 `saveAs`。

## 3. 自动化任务定义（`automations.json` 内单条）

| 字段 | 取值 | 说明 |
|---|---|---|
| `schemaVersion` | `3` | 当前协议版本 |
| `id` | `cleanup-old-sessions` | 内置任务唯一 ID，`installBuiltinTask` 靠它认领 |
| `revision` | `5` | 内置升级计数；后续改内容须递增 |
| `enabled` | `false` | 默认停用 |
| `concurrency.policy` | `skip` | 运行中不重入 |
| `trigger.type` | `manual` | 无事件触发 |
| `schedule.type` / `schedule.time` | `daily` / `00:00` | 每天本地时间 00:00 执行一次 |

## 4. 状态机：单轮清理

```text
idle
 └─ 切号完成 → 查询候选
      ├─ 候选为空 ────────────────→ 写日志「无过期会话」，本轮结束（不弹提示）
      └─ 候选非空 → 剔除运行中 → 取前 limit 个
           └─ preview(lineage) ─┬─ 409/范围变化 → 丢弃本轮，写日志
                                └─ token 有效 → delete(token)
                                     ├─ 成功 → 写日志 + 按数量弹提示 → 结束
                                     └─ 「有会话仍在运行」→ 对半拆批重试
                                          ├─ 单个成功 → 计数累加
                                          └─ 单个仍失败 → failed+1（计入 skipped 汇总）
```

## 5. 校验规则（`validateSteps` 追加）

- `olderThanDays` 必填，整数，`1 ≤ n ≤ 3650`
- `limit` 可选，整数，`1 ≤ n ≤ 500`，缺省 200
- `saveAs` 沿用现有变量名规则
- 不支持 `scope` 入参：范围固定 `lineage`（与 spec Q3=B 绑定，不允许任务自行放宽或收紧）
