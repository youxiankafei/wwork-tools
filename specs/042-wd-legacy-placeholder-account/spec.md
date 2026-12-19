# 042 — WorkDaddy：把 `legacy` 占位身份排除出账号体系

## 背景

2026-12-13 18:21 客户端自身输出 `account-identity-change uid=legacy` /
`User changed or logged out`，随即 WorkDaddy 把这份「无登录态」的登录文件当真账号：

- 备份出 `accounts/legacy.info`（18:21:51–18:25:03 多次）
- 写进 `meta.json` 的 `accountIdentities.legacy`
- 写进 `auto-rotate.json` 的 `stats.legacy.lastOutAt=1797157446245`
- 面板 `/api/accounts` 返回 `current=legacy`，出现一张本地并不存在的账号卡
- `checkin-cache.json`、`session-dirty.json` 各生成一个 `legacy` 分桶

`legacy` 是 WorkBuddy 客户端在「拿不到有效账号 profile」时使用的占位 uid
（URL 快照 `{"uid":"legacy","nickname":"legacy","type":"personal"}`，无 `editionType`），
不是真实账号，因此不应进入备份、元数据、轮换统计和面板。

## 已确认与未确认（避免基于错误前提改代码）

已确认：
- legacy 占位身份被当真账号备份 / 写 meta / 写轮换 stats / 返回给面板。
- 同一时刻 daemon 仍能解出其他账号 nickname（`[sync] 已备份账号 苹果测试机1`）
  并成功查询积分（`[credits] uid=e429509a total=3638.86`）⇒ daemon 取钥正常。

未确认：
- `[wd-compat] 取钥失败` 刷屏（208 行）与 legacy 出现的因果关系。
  daemon 同刻解密正常，该日志更可能来自外部 Node 进程（同一 `daemon.log`，
  `wdCompatLog` 用 appendFileSync 且不打时间戳）。故本次**不改**取钥候选链，
  只做日志说真话 + 节流。

## 需求

1. `uid === 'legacy'` 一律视为「当前无登录态」：
   - 不写 `accounts/<uid>.info`
   - 不写 `meta.accounts` / `meta.accountIdentities`
   - 不写 `auto-rotate.json` 的 `stats`
   - `currentAccount()` 返回 `null`（与既有「无账号」分支同语义）
2. 取钥诊断：
   - 全候选不存在时，错误信息列出候选路径，不再伪装成「未找到 WorkBuddy 可执行文件」
   - 同一失败周期内 `[wd-compat] 解密失败 <字段>` 只输出前 4 条
3. 补完 041 的「检查更新下线」：`daemon.js` 启动 8s 探测与每 6 小时轮询一并移除
   （面板入口删了但后台仍在打 github/gitee、源不可用时刷 `[update] ... 源检查失败`）。
   `/api/update-check` 路由与 `checkUpdate()` 本体保留，供手动诊断。
4. 删除不可达的更新执行链路（`inject.js`）：
   `updateLogTimestamp`、`appendUpdateLog`、`formatDownloadRate/Eta/Transfer`、
   `formatUpdateFailure`、`startUpdate`、`openWindowsInstaller`、`showWindowsInstallerReady`、
   `openWindowsInstallerAfterDownload`、`REBOOT_STEPS`、`pollUpdateProgress`（269 行），
   以及只服务它们的 CSS（`.wbs-update-*`、`.wbs-about-update`、`.wbs-tab-dot`，17 行）
   与 `:is(...)` 组里的 `.wbs-update-btn` 项。DOM 渲染点已在 041 删除，这些函数无入口。
5. 连带删除测已下线功能的用例：`update-layout.test.js` 7 条、`windows-native-flow.test.js`
   里对 `showWindowsInstallerReady` / `windowsInstallerOpening` 的断言。
6. 修 040 遗留：`inject.js` 的 `switchTab` 里 `revealCurrentAccountCardSoon()` 缺 `typeof`
   守卫，片段沙箱测试 `codebuddy-ide-credits.test.js` 报 ReferenceError。
7. 补 i18n 词条：`lib.js` 新增的两条中文（`所有取钥候选路径均不存在: `、`(无候选)`）
   需在 `inject.js` 的 `WBS_I18N_EN` 中翻译，否则 `i18n-coverage.test.js` 判红。

## 非目标

- 不改取钥候选发现顺序与路径集合（未确认是根因，改了反而可能变慢）
- 不清理客户端自身写出的 legacy 登录文件（属客户端行为）
- 不改 launcher「检测到多个 dormant → 重启 WorkBuddy」策略（另议）

## 波及面

- `scripts/lib.js`：`backupCurrent`、`backupAuthFile`、`updateMeta`、`wdCompatStaticKey`
  - 调用方：`daemon.js`（6 处 `backupCurrent`）、`sync.js`、`/api/backup`
  - `/api/backup` 在 `backedUp === 0` 时需返回明确错误，不能返回 `uid: undefined`
- `scripts/daemon.js`：`currentAccount()`（57 处调用，均为 `(currentAccount() || {})` 形式）
- `scripts/auto-rotate.js`：`recordSwitch`（2 处调用：自动轮换、手动切号）
- 测试：新增 `test/legacy-placeholder.test.js`；回归 `test/account-*.test.js`、
  `test/auto-rotate.test.js`、`test/credit-*.test.js`

## 验收

1. `backupCurrent` 在 auth 文件 uid 为 `legacy` 时返回 `{backedUp: 0}`，且不创建备份、
   不写 meta、不打印「已备份账号 legacy」。
2. `currentAccount()` 对 legacy 返回 `null`。
3. `recordSwitch(stats, 'legacy', 'x')` 不产生 `stats.legacy`。
4. `/api/backup` 在无有效账号时返回 409 + `当前无有效登录态`。
5. 取钥全失败的错误信息包含至少一个候选路径。
6. `node --test test/legacy-placeholder.test.js` 全绿；既有账号/轮换/积分测试不回归。
