# 契约：`session.cleanup` 能力与内置任务

**Feature**: 032-automation-session-cleanup | **Date**: 2026-12-12

## 1. 步骤契约

```json
{
  "op": "session.cleanup",
  "olderThanDays": 5,
  "limit": 200,
  "saveAs": "cleanup"
}
```

| 字段 | 必填 | 类型 | 约束 |
|---|---|---|---|
| `op` | 是 | string | 固定 `session.cleanup` |
| `olderThanDays` | 是 | integer | 1–3650，相对「当前时间」向前推 |
| `limit` | 否 | integer | 1–500，缺省 200；超出部分留待下一次运行处理 |
| `saveAs` | 否 | string | 现有变量名规则，结果写入 `{{vars.<name>}}` |

**不允许**入参：`scope`、`ids`、`accountUid`。范围固定为「全部账号 + `lineage` 级联」，避免任务自行改变删除边界。

## 2. 返回值

```json
{
  "ok": true,
  "deleted": 12,
  "skipped": 2,
  "failed": 0,
  "scanned": 14,
  "cutoff": 1764979200000,
  "olderThanDays": 10
}
```

| 字段 | 语义 |
|---|---|
| `ok` | 本轮未被 409 / 状态未知中断 |
| `deleted` | 成功删除的物理会话数；lineage 级联删掉的其他账号副本不计入 |
| `skipped` | 因运行中被剔除的数量 |
| `failed` | 拆批后仍失败的个数 |
| `scanned` | 命中候选总数，大于 `limit` 说明本轮未清完 |
| `cutoff` / `olderThanDays` | 便于日志与 SQL 对拍 |

## 3. 错误语义

| 情况 | 行为 |
|---|---|
| 能力未注入（老 daemon 配新任务） | 抛「清理能力不可用」，走任务 `onFailure` |
| 账号切换进行中 / 会话同步未完成 | 本轮返回 `ok:false`，不删除 |
| 预览令牌校验失败（范围被改动） | 丢弃本轮，返回 `ok:false`，无部分删除 |
| 无法确认会话运行状态（CDP 未连接） | 整轮不删，返回失败原因 |
| 个别会话拆批后仍删不掉 | 计入 `failed`，其余继续 |

任务作者可用 `logic.catch` 承接失败并写日志；不要放进 `logic.retry`（删除不可重放，重复执行会在下一轮切号时自然再试）。

## 4. 内置任务契约

```json
{
  "schemaVersion": 3,
  "id": "cleanup-old-sessions",
  "revision": 5,
  "name": "清理久期历史会话",
  "description": "每天 00:00 删除所有账号中最近 10 天没有活动的会话（含其他账号的同源副本）。运行中的会话会跳过。删除不可恢复。",
  "enabled": false,
  "concurrency": { "policy": "skip" },
  "trigger": { "type": "manual" },
  "schedule": { "type": "daily", "time": "00:00" },
  "variables": {},
  "steps": [
    {
      "op": "logic.catch",
      "steps": [
        { "op": "session.cleanup", "olderThanDays": 10, "limit": 200, "saveAs": "cleanup" },
        {
          "op": "logic.if",
          "condition": { "left": "{{vars.cleanup.deleted}}", "operator": "gt", "right": 0 },
          "then": [
            { "op": "notify.toast", "level": "success", "message": "已清理 {{vars.cleanup.deleted}} 个过期会话，跳过 {{vars.cleanup.skipped}} 个" }
          ]
        }
      ],
      "onError": [
        { "op": "log.write", "message": "清理过期会话失败", "params": { "error": "{{vars.error.message}}" } }
      ]
    }
  ],
  "onSuccess": [],
  "onFailure": []
}
```

**契约约束**：

- `revision` 只能在内容变化时递增；改 `revision` 必须同时把旧内容哈希加进 `upgradeFromContentHashes`。升级前判定"用户是否改过"：内容哈希等于标记里记录的 `contentHash`，**或**命中 `upgradeFromContentHashes`，即视为未改动、可以升级；两者都不命中才置 `managed:false` 并放弃升级。
- 内置任务必须在 daemon 预设清单里注册，否则永远不会出现在用户列表。
- 定时任务无需等待切号同步，原来的 `logic.delay` 5 秒已去掉。
- 提示只在 `deleted > 0` 时弹；`skipped` 数在提示文案里一起给出。
