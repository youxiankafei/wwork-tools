# Token 云同步技术方案（Google Apps Script + Google Drive）

> 状态：方案评审稿（未实施）
> 后端参照：`demo/Tampermonkey/实战/youtube/YouTube-云存储-AppsScript代码.js`
> 目标读者：WorkDaddy 维护者

## 1. 结论与目标

目标：**公司机（owner）作为唯一 token 刷新方，刷新后上传到 Google Drive；家里机（mirror）只拉取、只应用、绝不刷新**，避免两台机器各自刷 refreshToken 导致 `refresh token revoked`。

非目标：
- 不做公网多租户 token 托管。
- 不修改 WorkBuddy 官方安装包/`app.asar`。
- 不沿用 YouTube 的 `yt-cloud-backup` 文件夹与现有部署（那是公开 Web App、无鉴权，不能存 token）。
- 不改现有 token 刷新频率/调度/失败退避（已确认 2026-12-19）；只有家里机按镜像模式跳过刷新。
- 不解决服务端风控判定；多 IP 共用同一 accessToken 仍是可见行为。

关键约束（已由 `demo/wwork-tools` 实测确认）：
1. WorkBuddy 5.6+ 的 `$wbEncrypted` 字段信封用本机 `~/.workbuddy/keyblob` 派生密钥，**跨机不可解密**，不能直接同步 `accounts/<uid>.info`。
2. WorkDaddy 自己调用 `/v2/plugin/auth/token/refresh` 刷新备份账号（面板全量保活 + 签到/积分惰性刷新）；官方客户端也会在 401/过期时刷新**当前**账号。
3. 一次刷新后 `expiresAt` 约 **28 天**；当前每日保活属于提前轮换。
4. 两台机器共享同一条 refreshToken 链，任何一台刷新都会替换/作废旧值。

## 2. 架构

```
公司机（owner，唯一写入方）                    Google                         家里机（mirror，只读）
WorkDaddy daemon                              Apps Script Web App             WorkDaddy daemon
 ├─ 沿用现有刷新（打开面板每日全量）─► WorkBuddy API
 ├─ 取到新凭据后解密本机信封
 ├─ E2E 加密（scrypt+AES-256-GCM）
 └─ POST /exec {action:'put'} ──────────────► Drive 文件夹 workdaddy-token-sync   ◄─ 定时 POST {action:'list'}
                                              文件名 = HMAC(uid) 前 16 位 hex          ─► 有变化再 POST {action:'get'}
                                              （只见密文与时间/rev）                  ├─ E2E 解密
                                                                                      ├─ 用本机信封模板重封装
                                                                                      ├─ 写 accounts/<accountId>.info
                                                                                      └─ 若为当前账号：走 /api/switch 载入 + CDP reload
```

- 服务器只是**密文中转**：不解密、不解析 token、不打印请求体。
- 两台机器共用一套 `endpoint URL + SYNC_TOKEN + syncPassphrase`，角色互斥：`owner` 或 `mirror`。
- 全部走 POST（`Content-Type: text/plain`，body 为 JSON），沿用 YouTube 脚本验证过的 Apps Script 302 兼容方式；响应校验 `ok:true`。

## 3. 云端接口（新建 Apps Script 项目）

### 3.1 脚本属性

| 属性 | 说明 |
|------|------|
| `SYNC_TOKEN` | 必填，≥32 位随机串（请求体 `token` 比对）；脚本里常量时间比较 |
| `WD_FOLDER` | 可选，默认 `workdaddy-token-sync` |
| `WD_MAX_BYTES` | 可选，默认 `131072`（128 KB），超限拒绝 |

部署：Web 应用，执行身份「我」，访问权限「任何人」（无 Google OAuth，机器用 SYNC_TOKEN 鉴权）。改代码后必须「管理部署 → 新版本」，否则线上跑旧版。

### 3.2 动作

| action | 请求体 | 成功响应 | 说明 |
|--------|--------|----------|------|
| `ping` | `{action,token}` | `{ok:true,version:1,time}` | 连通性/鉴权自检 |
| `list` | `{action,token}` | `{ok:true,items:[{id,rev,pushedAt,bytes}]}` | 只给元数据，不含密文 |
| `get` | `{action,token,id}` | `{ok:true,item:{id,rev,pushedAt,envelope}}` | `not_found` 时 `ok:false,error:'not_found'` |
| `put` | `{action,token,id,rev,pushedAt,envelope,force?}` | `{ok:true,id,rev}` | 同 id 已有 `rev >= 新 rev` 且非 `force` → `{ok:false,error:'stale_rev',rev:当前}` |

规则：
- 所有 action 先验 `token`，失败统一 `{ok:false,error:'forbidden'}`，不泄露细节。
- `id` 仅允许 `[a-f0-9]{16}`；`rev` 正整数；`pushedAt` 时间戳。
- 整个 `doPost` 用 `LockService.getScriptLock().waitLock(10000)` 串行化；超时返回 `lock_timeout`（客户端重试）。
- 文件名 `<id>.json`，内容为 `{rev,pushedAt,envelope}`；**不存明文 token，不写日志**。
- 上限用 JSON 字符串 UTF-8 字节数判断；超过 `WD_MAX_BYTES` 返回 `too_large`。
- 不复用 YouTube 部署 URL 与文件夹；YouTube 的 `__stats__`/`__debug__` 端点不带到新脚本。

### 3.3 请求示例

```json
POST <exec-url>
Content-Type: text/plain

{
  "action": "put",
  "token": "<SYNC_TOKEN>",
  "id": "9f2c1ab7c0de4e55",
  "rev": 42,
  "pushedAt": 1797648000000,
  "envelope": {
    "v": 1,
    "salt": "<base64 16B>",
    "data": "<base64 iv16+tag+密文>"
  }
}
```

`envelope` 直接复用 `scripts/secure-transfer.js` 的 `encryptExport` / `decryptExport`（scrypt + AES-256-GCM），不新造加密格式。

## 4. 数据格式

### 4.1 云文件名

`id = HMAC-SHA256(syncPassphrase, 'workdaddy-token:' + accountId)` 取前 16 个 hex 字符。Google 侧拿不到真实 `accountId`/`uid`。

### 4.2 密文载荷（envelope 解密后）

```json
{
  "v": 1,
  "accountId": "<WorkDaddy accountId（企业号为 wdent_...）>",
  "rawUid": "<account.uid>",
  "rev": 42,
  "refreshedAt": 1797647990000,
  "root": {
    "account": { "uid": "...", "nickname": "...", "phoneNumber": "...", "uin": "...", "type": "personal", "enterpriseId": "" },
    "auth": { "accessToken": "...", "refreshToken": "...", "expiresAt": 0, "refreshExpiresAt": 0, "lastRefreshTime": 0, "tokenType": "Bearer", "scope": "...", "sessionState": "...", "domain": "..." }
  }
}
```

- `root` 取自有账号备份在 owner 内存里 `wdCompatDecryptAuthJson` 之后的完整 JSON，保留 `accounts`/`allAccounts` 等官方字段以最大兼容。
- 载荷含手机号/昵称等信息，靠端到端加密保护；如不需要可在后续版本做字段白名单。
- `rev`：owner 本机每账号单调递增；持久化在 `token-cloud-state.json`，重启不重置。

## 5. 本机配置与状态

- `%APPDATA%\WorkDaddy\token-cloud.json`（权限 0600；Windows 下同用户进程可读，属已知限制）

```json
{
  "enabled": true,
  "role": "owner",
  "deviceId": "office-<uuid>",
  "endpoint": "https://script.google.com/macros/s/<deployment-id>/exec",
  "syncToken": "<SYNC_TOKEN>",
  "syncPassphrase": "<至少 16 位强口令>",
  "uids": [],
  "pollMs": 1800000,
  "pushDebounceMs": 5000,
  "httpTimeoutMs": 15000
}
```

  `role: "owner" | "mirror"`；`uids` 为空表示全部账号。**同步范围已确认：默认全部账号**（`uids: []`），不维护白名单。

- `%APPDATA%\WorkDaddy\token-cloud-state.json`（0600）

```json
{
  "accounts": {
    "<accountId>": {
      "rev": 42,
      "appliedRev": 42,
      "lastPushAt": 0,
      "lastPullAt": 0,
      "lastError": "",
      "conflict": null
    }
  }
}
```

- 口令与 token 不进 `daemon.log`，统一走现有脱敏函数；`/api/cloud-sync/*` 返回体不回显 `syncToken`/`syncPassphrase`。
- `syncPassphrase` **允许落盘**到 `token-cloud.json`（无人值守刷新/拉取必须，已确认口径）；安全边界依赖文件权限 0600 与本机用户账号隔离。

## 6. 流程

### 6.1 Owner（公司机）

1. **刷新策略不改（已确认 2026-12-19）**：沿用现有 WorkDaddy 逻辑——打开账号面板 `POST /api/accounts/refresh-tokens` 每日全量保活，签到/积分按需惰性刷新；不加错峰定时器、不改失败退避。
   - 运行约束：公司机需**每天至少打开一次账号面板**触发保活与上传；不开面板则当天不刷新、不推送，云端停留在旧 token。
   - 现有缺陷保留：同日多账号同秒批量请求、401 失败无退避（如 `a3fc51b1…` 6 次重试）仍会出现。
2. **上传触发点**（两个都要接，缺一会与云端分叉）：
   - `persistRefreshedAccount` 成功落盘后；
   - `backupAuthFile` / `backupCurrent` 发现官方客户端改写了 `workbuddy-desktop.info` 且备份内容变化后（官方客户端刷新了当前账号时）。
   - 同一账号 5 秒防抖合并成一次上传；上传成功才更新 `state.rev` / `lastPushAt`。
3. **打包**：读备份 → `wdCompatDecryptAuthJson`（仅内存）→ 组 §4.2 载荷 → `encryptExport` → `put`（带新 `rev`）。
4. **失败**：网络/5xx/`lock_timeout` 退避重试（1m → 5m → 30m）；下次刷新成功仍会带最新数据覆盖。`stale_rev` 时重新 `get` 对齐后再决定是否提 `rev`。

### 6.2 Mirror（家里机）

1. **彻底关闭本机对同步账号的刷新**：
   - `refreshAllAccountTokensOnPanelOpen` 跳过 `uids` 内账号，镜像模式下面板不再调用 `/api/accounts/refresh-tokens`；
   - `refreshAccountBackupToken` 对这些账号直接返回 `{skipped:true, reason:'mirror-account'}`（含签到、积分 `getAccessToken` 调用方）；
   - 不调度任何定时刷新。
2. **拉取时机**：daemon 启动后 30–90 秒随机延迟首次拉取，之后每 `pollMs`（默认 30 分钟）+ 每次打开账号面板时触发一次（走同一把 in-flight 锁）。
3. **应用**：
   - `list` 对比 `state.appliedRev`，仅对 `remote.rev > appliedRev` 的账号 `get`；
   - `decryptExport` 得载荷；校验 `payload.accountId` 与请求 id 一致（`HMAC` 重算）；
   - **冲突检查**：若本机备份 `auth.lastRefreshTime` > `payload.refreshedAt`（说明官方客户端已在 mirror 上刷过），**不覆盖**，置 `conflict: 'local-newer'` 并在面板/状态接口提示，等人工处理（**已确认默认口径：只报警不覆盖**）；
   - 取本机该账号备份作为信封模板（必须含 `$wbEncrypted`），`wdCompatEncryptAuthJson(payload.root, template)` 重封装成本机可解信封，原子写 `accounts/<accountId>.info`（0600）并 `updateMeta`；
   - 若该账号是当前登录账号，调用现有切号流程（复制备份到官方 `workbuddy-desktop.info` + CDP reload）使其生效；否则只更新备份，下次切号生效；
   - 更新 `appliedRev`。
4. **模板缺失**：本机该账号备份不是信封（例如从未在本机登录过）时无法重封装，记 `needsBootstrap` 并跳过；要求本机先扫码登录一次该账号生成模板。**不降级写明文登录文件**（官方 5.6+ 是否接受明文未验证）。

### 6.3 冲突与异常

| 场景 | 处理 |
|------|------|
| owner 长时间离线，mirror 官方客户端 401 自刷 | mirror 检测 `local-newer` 冲突；**只报警不覆盖**（已确认默认口径）；人工可执行「以本地为准」将 mirror 提为 owner 并上传新链（后续阶段） |
| owner 刷新报 401 revoked | 记账号错误、停止自动刷；需在 owner 重新扫码登录后恢复 |
| mirror 取到更旧 `rev` / 不存在的文件 | 忽略；`not_found` 记一次日志不报警 |
| Apps Script 302/返回 HTML/`ok` 非 true | 视为失败，按退避重试；沿用 YouTube 脚本对 200 错误页的防呆 |
| 密文解密失败（口令变更/数据损坏） | 标记 `decrypt_failed`，不覆盖本地备份，不自动重试刷屏 |
| 本机 keyblob 不可用 | `wdCompatDecryptAuthJson`/加密抛错时保留旧备份，状态报 `encrypt-account-unavailable` |
| 网络到不了 `script.google.com` | 记录网络错误并暂停该周期；见 §8 部署前提 |

## 7. 安全设计

1. **端到端加密**：token 明文只在两台机器的内存中出现；Drive 与网络只见 `envelope`。口令强度要求 ≥16 位随机串；口令变更即全量重加密上传。
2. **接口鉴权**：新 Apps Script 项目的每个 action 都校验 `SYNC_TOKEN`；token 放请求体，不放 URL query，避免进入浏览器/代理日志。脚本内部不 `console.log` 请求体。
3. **文件夹私有**：Drive 文件夹 `workdaddy-token-sync` 仅 Google 账号本人可见，不开启链接分享；文件名做 HMAC 脱敏。
4. **最小化暴露**：mirror 只读，不提供上传权限路径；本地 `/api/cloud-sync/*` 仅 `127.0.0.1` 且走现有 `.api-token` 校验。
5. **轮换与吊销**：怀疑泄露时同时换 `SYNC_TOKEN`、`syncPassphrase`，并在 owner 重新登录让旧 refreshToken 失效；Drive 历史版本里的旧密文随口令更换失效。
6. **本地文件**：`token-cloud.json` / 状态文件 0600；Windows 下 ACL 限制有限，同用户恶意进程可读口令属接受风险（后续可接 DPAPI 封装）。

## 8. 前提、配额与风险

- **网络前提**：owner 与 mirror 都必须能访问 `script.google.com` 与 `script.googleusercontent.com`（国内网络可能需要代理；WorkDaddy daemon 是 Node 进程，不走浏览器代理时需系统/环境变量代理支持）。连不上该方案不可用。
- **配额**：owner 每日上传 ≤15 次；mirror 每 30 分钟 1 次 `list`（约 48 次/天）+ 变化时 `get`，总计约百次/天，远低于 Apps Script 配额。单文件 <20 KB，远低于 Drive 限制。
- **延迟**：Apps Script 冷启动 0.5–3 秒；`fetch` 超时设 15 秒，失败重试 1 次。
- **风控**：该方案消除 refreshToken 跨机互踢，但两个 IP 共用同一 accessToken 仍可能被服务端判定异常共享；官方客户端在 mirror 上的自动刷新只能靠「提前推送 + 冲突检测」规避，无法从 WorkDaddy 禁止。
- **Google 账号风险**：Apps Script 依赖 Google 账号正常；账号被停用或部署被删会导致同步中断（本地账号备份不受影响，可回退手工切号）。

## 9. 实施拆分与波及清单

1. **云端**：新建独立 Apps Script 项目（代码可放 `docs/token-cloud-sync.gs` 或仓库外），配置 `SYNC_TOKEN`，部署 Web 应用，写 curl 冒烟脚本。
2. **纯逻辑模块**：新增 `scripts/token-cloud.js`：HMAC 文件名、`encryptExport`/`decryptExport` 封装、POST 客户端（`text/plain`、超时、重试、响应校验）、`list/get/put` 状态机、冲突判定、rev 比较。**不依赖 daemon**，便于单测。
3. **daemon 接入**（`scripts/daemon.js`）：
   - 读取配置、启动 **mirror 拉取定时器**（owner 不新增刷新调度，沿用现有面板保活）；
   - owner 上传钩子：`persistRefreshedAccount`、`backupAuthFile`/`backupCurrent`；
   - mirror 跳过刷新：`refreshAllAccountTokensOnPanelOpen`、`refreshAccountBackupToken` 两个入口；
   - mirror 应用：写备份 → 若当前账号复用 `/api/switch` 的载入与 reload；
   - 新增 `/api/cloud-sync/status`、`/api/cloud-sync/run`（手动触发，本地鉴权）；
   - 递增 `DAEMON_VERSION`、`DAEMON_BUILD_ID`（AGENTS.md 规则）。
4. **面板**（`scripts/inject.js`）：可选阶段；显示每账号云同步状态（rev/最近同步/冲突/需重新登录），mirror 隐藏全量刷新入口。
5. **测试**：
   - 新增 `test/token-cloud.test.js`：HMAC 稳定性、加密往返、rev 守卫、`stale_rev`、mirror 冲突判定、mirror 不调用 refresh。
   - 更新 `test/token-refresh.test.js`、`test/token-refresh-panel.test.js`、`test/token-refresh-persistence.test.js`、`test/checkin-schedule.test.js`、`test/automation-checkin.test.js`（只补 mirror 跳过刷新；owner 刷新策略不变，不改错峰）。
   - 本地联调：用本地 mock 的 Apps Script 路由跑通 owner push → mirror pull → 写备份 → 切号；再用真实 Apps Script 跑一次 `ping/list/put/get`。
6. **打包**：`scripts/build-mac-dmg.sh` 的两处脚本清单需加入 `token-cloud.js`；Windows 打包若按目录整拷无需改，需实测确认。
7. **回滚**：`token-cloud.json` 置 `enabled:false` 或删除即停止同步；已有本地账号备份与切号不受影响。

## 10. 已确认口径

以下 4 项已于 2026-12-19 确认：

1. `syncPassphrase` **允许落盘**到 `token-cloud.json`（无人值守需要；权限 0600，不进日志与接口响应）。
2. mirror 检测到 `local-newer` 冲突时，默认**只报警不覆盖**本地备份。
3. 同步范围默认**全部账号**（`uids: []`），不做白名单。
4. **刷新频率不改**：沿用现有 WorkDaddy 每日打开面板全量保活与惰性刷新；家里机走云端 token，允许把同步账号设为当前登录账号并使用；`local-newer` 按第 2 条只报警，人工恢复。
