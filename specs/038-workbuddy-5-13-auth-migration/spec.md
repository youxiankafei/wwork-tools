# 038 - WorkDaddy 适配 WorkBuddy 5.13.1 登录凭据迁移

## 问题

WorkBuddy 5.13.1 把登录凭据从 `%LOCALAPPDATA%\CodeBuddyExtension\Data\Public\auth\workbuddy-desktop.info`
迁到 `~/.workbuddy/auth/workbuddy-desktop.info`，并在新目录留下 `workbuddy-desktop.info.migrated`
（`{"result":"copied","migratedAt":"2026-12-13T06:23:20.547Z","appVersion":"5.13.1"}`）。

WorkDaddy 的 `profiles.js` 仍把 `authFile` 指向旧目录，后果：

- `POST /api/switch` 写旧文件，返回 200，但客户端读新文件 ⇒ 切号静默无效
- daemon 的 `current` 与客户端实际登录分裂 ⇒ 浮球「今日已使用」恒 `0.00`
- 积分轮换、签到、无感登录判断全部基于错位的账号

实测：16:39:42 `~/.workbuddy/auth/workbuddy-desktop.info` uid=`7cddaf05`（与界面一致）；
16:39:53 旧路径 uid=`e429509a`（WorkDaddy 刚写的）。

## 范围

改 `demo/wwork-daddy/scripts/profiles.js` 两个 profile 的 `authFile`：

- `workbuddy-cn`：`~/.workbuddy/auth/workbuddy-desktop.info`（探测到 `.migrated` 时）
- `workbuddy-ai`：`~/.workbuddy-ai/auth/workbuddy-desktop-ai.info`（同规则）

探测不到 `.migrated` 时保持旧路径，5.12.x 及更早版本不受影响。
`codebuddy-cn` / `codebuddy-intl` 的 `authFile` 不动。

## 不改

- 客户端凭据文件格式（`account`/`auth`/`accounts`/`allAccounts`）不变
- daemon 打包产物 `daemon.js` 不内联 `profiles.js`，无需重建
- 旧目录残留文件不删除（属用户数据）

## 验收

1. `node -e "console.log(require('./profiles.js').getProfile('workbuddy-cn').authFile)"` 输出新路径
2. 面板切号后 `~/.workbuddy/auth/workbuddy-desktop.info` 的 `account.uid` 变为目标账号
3. 客户端左下角账号随之变化
4. `GET /api/accounts` 的 `current.uid` 与上述一致
5. 未迁移环境（无 `.migrated`）仍返回旧路径

## 跳过说明

bug 修复单点改动（2 处常量 + 1 个探测函数），无接口、无表、无跨端契约变化，
未补齐 specify/clarify/plan/tasks 全套产物，仅留本文件作为变更说明。

## 实施记录（2026-12-13 16:45–16:55）

改动：`demo/wwork-daddy/scripts/profiles.js` 新增 `migratedAuthFile()`，`workbuddy-cn` / `workbuddy-ai`
的 `authFile` 改为经它解析；已同步到 `%LOCALAPPDATA%\Programs\WorkDaddy\scripts\profiles.js`（md5 一致），
`daemon.js` 重启加载（新 pid 2648，47832 正常监听）。

客户端源码佐证（`app.asar` 反查）：
`resolveAuthStorageDirectory(e) => join(e,'auth')`、`resolveLegacyAuthStorageDirectory() => <localSupport>/CodeBuddyExtension/Data/Public/auth`、
`resolveAuthFileForSyncRead(e,n)` 只要新路径存在 info / `.logged-out` / `.migrated` 就**永远用新路径**。

实测：

| 时间 | 动作 | `~/.workbuddy/auth` uid | 旧路径 uid | 界面 |
|---|---|---|---|---|
| 16:45:24 | 切 192\*\*\*\*3312 | `e429509a`（16:45:25） | `e429509a`（16:39:53，未再写） | 已换 |
| 16:55:08 | 切回 155\*\*\*\*0998 | `7cddaf05`（16:55:08） | `e429509a`（16:39:53，未再写） | 已换 |

- `GET /api/accounts` 的 `current.uid` 两次均与 auth 一致
- 浮球从 `0.00` 恢复为实时值（16:56 实测 `325.07`，随用量变化）
- 旧路径文件自 16:39:53 起不再被任何写操作触碰

遗留：若 WorkBuddy 后续版本再次变更凭据目录，探测条件（新路径文件或 `.migrated` 存在）需同步跟改。
