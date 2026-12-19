# 快速验证：自动化任务「清理久期历史会话」

**Feature**: 032-automation-session-cleanup | **Date**: 2026-12-12

所有命令在 `demo/wwork-daddy` 目录执行。三层验证互相独立，第 1 层不需要客户端，第 3 层需要真实登录态。

## 前置

- Node.js 22（`node --version`，`node:sqlite` 需 22+）
- 第 3 层额外需要：WorkBuddy 客户端已用调试模式启动，daemon 在跑，至少两个账号已登录
- 契约见 [contracts/session-cleanup-op.md](./contracts/session-cleanup-op.md)，筛选字段见 [data-model.md](./data-model.md)

## 第 1 层：单测（无需客户端）

```bash
node --test test/automation-session-cleanup.test.js
node --test test/automation.test.js
node --test test/automation-v3.test.js
```

**预期**：
- 新增测试全绿：步骤校验（缺 `olderThanDays` 报错、`limit` 越界报错）、`executeTask` 调用了注入的清理能力并写入 `vars`、数量全 0 时不弹提示
- `automation.test.js` 的「基础接口总目录」正则仍通过（新 op 以 `session.` 开头，自动落进 `session:` 分组）

## 第 2 层：任务定义自检（无需客户端）

```bash
node -e "
const a=require('./scripts/automation');
const t=require('./scripts/builtin/automations/cleanup-old-sessions.json');
const task=a.validateTask(t);
console.log('id:',task.id,'enabled:',task.enabled,'trigger:',JSON.stringify(task.trigger));
console.log('capability ok:',a.SUPPORTED_OPS.has('session.cleanup'));
"
```

**预期**：打印 `enabled: false`、`schedule` 为 `daily 00:00`、`capability ok: true`；`validateTask` 不抛错。

## 第 3 层：真实 daemon + SQL 对拍

1. **造数据**：在会话库里把 2 条会话的 `last_activity_at` 改成 12 天前，保留 1 条今天的：

```bash
node -e "
const os=require('os'),path=require('path');
console.log('会话库位置由 daemon 日志 \'登录信息文件/备份目录\' 给出，按本机实际路径替换');
"
```

   手工在 SQLite 客户端执行（路径以 daemon 日志为准）：

   ```sql
   UPDATE sessions SET last_activity_at = <now-12d> WHERE id IN ('<id1>','<id2>');
   ```

2. **启用任务**：面板「自动化」列表里启用「清理久期历史会话」（默认停用）。

3. **触发**：在卡片上点「立即运行」，等待 10 秒。面板应弹「已清理 2 个过期会话，跳过 0 个」。

4. **对拍**（三个位置都要查空）：

```sql
-- 1) 数据库记录
SELECT COUNT(*) FROM sessions WHERE id IN ('<id1>','<id2>');
-- 2) 其他账号的同源副本（lineage 级联）
SELECT COUNT(*) FROM sessions WHERE id IN (<同源副本 id>);
-- 3) 软删标记
SELECT COUNT(*) FROM sessions WHERE deleted_at IS NOT NULL AND id IN ('<id1>','<id2>');
```

   外加检查消息文件目录：`<dataRoot>/projects/<项目>/<id>.jsonl` 与 `<id>/` 已不存在。

5. **运行日志**：面板「运行日志」应有一条 `session.cleanup` 相关记录，含删除数与 `cascaded`。

## 边界验证（按需）

| 场景 | 操作 | 预期 |
|---|---|---|
| 无过期会话 | 手动运行一次 | 不弹提示，运行记录为 0；不生成本地删除请求（daemon 日志无 `[sessions-delete]`） |
| 运行中会话 | 让某会话保持 `Working`，并把它的时间改成 12 天前 | 该会话保留，`skipped` +1，其余照删 |
| 会话卡死 `Working` | 同上（状态不回落的僵尸） | 同样计入跳过，不整轮失败 |
| 客户端未连 CDP | 关闭客户端后由 daemon 触发 | 整轮不删，运行日志有失败原因 |
| 候选超过 200 | 造 300 条过期会话 | 单轮只删 200，`scanned` 300，剩余下一轮处理 |
| 默认停用 | 全新数据目录启动 daemon | `automations.json` 里有该任务且 `enabled:false`，00:00 不触发 |

## 回滚

- 用户侧：面板停用或删除该任务（删除后不再自动重建）。
- 代码侧：`git revert` 本次提交即可；已删会话无法恢复，故第 3 层第 1 步务必只拿造出来的测试会话试。
