# 来源说明（Fork 声明）

**本仓库拷贝自 [https://github.com/babygoton/WorkDaddy](https://github.com/babygoton/WorkDaddy)，并在其基础上进行修改。**

本仓库不是上游官方仓库，也不是上游的官方发行渠道。请勿把本仓库的内容当作上游作者的作品或立场。

---

## 1. 来源信息

| 项 | 值 |
| --- | --- |
| 上游项目 | WorkDaddy（WorkBuddy 桌面端增强助手） |
| 上游仓库 | <https://github.com/babygoton/WorkDaddy> |
| 拷贝日期 | 2026-09-27 |
| 基线提交（上游原始 SHA） | `06f2af4e87993a182e56a41cfb25eddefcdeb46c` |
| 基线提交（本仓库重写后 SHA） | `81838cfa0bd01a12c9f98c5a309fbd9bb2241ede` |
| 基线提交说明 | `Merge 1.2.7 into main`（2026-09-24） |
| 基线版本 | 1.2.7 |
| 本仓库 | <https://gitee.com/harrydeep/wwork-daddy> |
| 本仓库维护者 | harrydeep |

**本仓库的上游唯一指向 GitHub 的 <https://github.com/babygoton/WorkDaddy>**，不涉及其他任何仓库。

拷贝方式：完整克隆（含全部分支与提交历史，`git clone` 默认行为），未做浅克隆。克隆后按下一节所述做过一次**历史瘦身**。

---

## 2. 历史处理说明（重要）

本仓库在建立时对提交历史做了一次**内容瘦身**，原因与做法如下。

**原因**：上游历史中包含历次发布的安装包二进制 —— `release/windows/*.exe` 与 `release/macos/*.dmg`，共 43 个文件、约 609 MiB —— 使仓库体积达到约 709 MiB，超过 Gitee 社区版**单仓库 500 MiB** 的容量上限，无法推送。

**做法**：使用 `git filter-repo` 从**全部历史**中移除这两个目录：

```bash
git filter-repo --path release/macos --path release/windows --invert-paths
```

`release/WorkDaddy.ico` 及 `release/` 目录本身**予以保留**，未被移除。

**结果**：仓库体积由约 709 MiB 降至约 38 MiB。提交数量、提交信息、提交时间、作者信息均保持不变；被移除的安装包在当前版本中也已不存在（上游最新 main 同样不含这些文件，它们只存在于旧历史中）。

**代价**：历史被重写，**本仓库所有 commit SHA 均与上游不同**，不能再与上游按 SHA 逐一对应；只有上表中的基线提交保留了新旧对照。完整的新旧映射表保留在本机 `.git/filter-repo/commit-map`（不随仓库分发）。

**后续影响**：将来从 `upstream` 拉取更新时，拉下来的仍是上游的**原始历史**（含安装包），本机 `.git` 会随之变大 —— 这本身无害，**推送时不会传这些对象**。真正要避免的是把它们**并进本分支的祖先链**：**不要用 `git merge upstream/main` 同步**，正确做法见第 5 节。

---

## 3. 本仓库的性质

1. 本仓库是上游 WorkDaddy 的**拷贝（fork）**，从上述基线提交开始独立演进。
2. 自基线提交之后的所有改动，均**由本仓库维护者独立完成**，与上游作者无关；上游作者不为本仓库的任何改动、缺陷或后果负责。
3. 本仓库的改动**不保证**与上游保持兼容，也**不保证**会回馈给上游。
4. 上游后续发布的版本、修复与功能，本仓库**不一定**会跟进同步。

---

## 4. 相对上游的修改内容

> 本文件（`FORK.md`）本身即为 fork 后新增，不属于上游内容。

截至本文件建立时（2026-09-27），除新增本文件与上述历史瘦身外，**尚未产生相对上游的代码改动**。后续改动请在本节逐条登记，建议格式：

| 日期 | 范围（文件/模块） | 改动摘要 |
| --- | --- | --- |
| 2026-09-27 | `FORK.md` | 新增本来源说明文件 |
| 2026-09-27 | 全部历史 | 移除 `release/macos`、`release/windows` 下的安装包（历史瘦身，见第 2 节） |
| 2026-09-27 | `FORK.md` 第 5 节 | 更正与上游的同步方法：由 `git merge` 改为按提交 cherry-pick（merge 会把大文件带回本分支并超限，见第 5 节实测对照） |
| 2026-09-27 | 上游 45 个文件（6 新增 / 39 修改） | **同步上游 1.2.8**（`d4cbe22`）的内容 —— 非本仓库自有改动，同步方式见第 5 节 |
| 2026-09-27 | `README.md` / `README_en.md` | 顶部各新增一行 fork 声明并指向本文件（满足 AGPL-3.0 §5a「显著标注修改」） |
| 2026-09-27 | `scripts/session-share.js`（新增）、`scripts/lib.js`、`scripts/daemon.js`、`scripts/inject.js`、`scripts/build-mac-dmg.sh`、`docs/session-share.md`（新增）、`test/session-share.test.js`（新增）、`test/session-share-db.test.js`（新增）、`test/i18n-coverage.test.js` | **新增「跨账号会话共享」功能**：把 `sessions.user_id` 置空使本地会话对**所有账号**可见（共用同一份正文），支持单条/工作区/全局三档规则、显式取消共享、归属落盘与还原；面板会话页新增「共享」「取消共享」「共享设置」与「已共享」徽标。详见 `docs/session-share.md` |
| 2026-09-27 | `scripts/inject.js`、`scripts/daemon.js`、`test/about-fork-notice.test.js`（新增） | 面板「关于」页新增**来源声明**：说明本版本基于原项目修改、与原项目作者及官方无隶属关系，标注**对应的原项目版本**（同步水位，取自 `UPSTREAM_BASE_VERSION`），并并列展示本项目（`https://gitee.com/harrydeep/wwork-daddy`）与原项目（`https://github.com/babygoton/WorkDaddy`）的仓库地址（中英双语，随语言切换）。`/api/about` 新增 `forkRepository` / `upstreamRepository` / `upstreamVersion` 字段；既有 `repository` 语义不变（自动更新与问题反馈仍指上游）。新增 5 例源码守卫并做反向验证（在 HEAD 基线上 5 例全红） |
| 2026-09-27 | `scripts/daemon.js`、`scripts/inject.js`、`AGENTS.md`、`test/update-layout.test.js`、`test/update-check-settings.test.js`（新增） | **版本更新改为「只提示、不执行」并新增「自动检查版本更新」开关**：① 更新判定基准由本工具 `DAEMON_VERSION` 改为同步水位 `UPSTREAM_BASE_VERSION` —— fork 的版本号延续上游 dev 线（1.2.19x），高于上游 Release（1.2.8），继续用 `DAEMON_VERSION` 比较会让 `hasUpdate` 永远为 false，提示永不出现；`/api/update-check` 新增 `upstreamVersion` 供面板说明提示来源。② 面板「关于」页新增「自动检查版本更新」开关（渲染器 localStorage，默认开启，关闭后不再自动查询）与手动「检查更新」，提示卡新增「官方已发布 vX，本项目当前基于 vY」来源说明。③ **移除「立即更新」按钮**：版本更新暂时只走本地编译，面板不再提供下载/安装入口（下载/安装链路与其样式保留但面板不可达，便于日后恢复）。新增 7 例源码守卫并做反向验证（在 HEAD 基线上 7 例全红） |
| 2026-10-01 | 上游 98 个文件（23 新增 / 75 修改） | **同步上游 1.2.10**（`7848b2c`）的内容 —— 非本仓库自有改动，同步方式见第 5 节 |
| 2026-10-01 | `scripts/daemon.js` | 同步水位 `UPSTREAM_BASE_VERSION` 由 `1.2.8` → **`1.2.10`**；`DAEMON_VERSION` 由 `1.2.193` → **`1.2.194`**、`DAEMON_BUILD_ID` 同步更新（本次改了 daemon 行为，按 `AGENTS.md` 第 6 条必须递增，否则启动器会复用内存中的旧代码） |
| 2026-10-01 | `scripts/inject.js` | 「关于」页 `#wbs-about-upstream-ver` 占位值由 `v1.2.8` → **`v1.2.10`**，与 daemon 的 `UPSTREAM_BASE_VERSION` 保持一致（守卫会拦两处不一致） |
| 2026-10-01 | `scripts/inject.js`、`scripts/daemon.js` | **下线「继续异常中断会话」（会话异常中断自动继续 / Auto-Continue）功能**：① inject —— 增强页「会话」卡片不再渲染该开关行（`wbs-ac-row` 连原拼接代码一并块注释保留，便于按需恢复），监控总闸 `acStartMonitor`、状态启停 `syncAutoContinueMonitor`、指令块补写 `acCheckPromptOnOpen` 三处入口短路；② daemon —— 开关恒为关闭（`setAutoContinue` 只执行清理），`refreshAutoContinueIfEnabled` 改为启动时清理历史残留的 `app-config.customPrompt` 指令块（不再补写），状态接口对外恒报 `enabled: false`；探索菜单复用的 `/api/auto-continue-send-current` 与 `acSendCurrentInput` 原样保留。`DAEMON_VERSION` `1.2.194` → **`1.2.195`**、`DAEMON_BUILD_ID` 同步更新（改了 daemon 行为，按 `AGENTS.md` 第 6 条必须递增） |
| 2026-10-01 | 上游 8 个文件（0 新增 / 8 修改） | **同步上游 1.2.11**（`e1691e0`）的内容 —— 非本仓库自有改动，同步方式见第 5 节 |
| 2026-10-01 | `scripts/daemon.js` | 同步水位 `UPSTREAM_BASE_VERSION` 由 `1.2.10` → **`1.2.11`**；`DAEMON_VERSION` 由 `1.2.195` → **`1.2.196`**、`DAEMON_BUILD_ID` 同步更新（本次随同步引入上游 daemon 行为改动，按 `AGENTS.md` 第 6 条必须递增） |
| 2026-10-01 | `scripts/inject.js` | 「关于」页 `#wbs-about-upstream-ver` 占位值由 `v1.2.10` → **`v1.2.11`**，与 daemon 的 `UPSTREAM_BASE_VERSION` 保持一致（守卫会拦两处不一致） |
| 2026-10-02 | `scripts/inject.js`、`scripts/daemon.js`、`test/account-name-filter.test.js`（新增） | **「账号管理」新增账号名过滤输入框**：① inject —— 工具栏「总积分」组之后插入约 10 字符宽的过滤输入框（含清除按钮，Esc 亦可清空），输入即按账号名（`nickname`）过滤 `.wbs-card`；过滤只作用于列表 DOM 显隐，账号数/总积分汇总、排序与积分刷新仍按全量账号处理，列表重建后自动恢复过滤词，全部不匹配时给出空态提示；新增 `.wbs-acct-filter*` / `.wbs-filtered-out` / `.wbs-filter-empty` 样式（亮/暗主题），新文案 4 条已进 `WBS_I18N_EN`。② daemon —— `DAEMON_VERSION` `1.2.196` → **`1.2.197`**、`DAEMON_BUILD_ID` 同步更新（改了 inject，按 `AGENTS.md` 第 6 条必须递增，否则启动器复用内存中的旧注入代码）。未改动任何 daemon 接口 |
| 2026-10-03 | `scripts/lib.js`、`scripts/daemon.js`、`test/account-switch-order.test.js` | **修复「上一次切换」时间永远为空（1.2.198 的回归）**：① 根因 —— `lib.updateMeta` 是按**白名单字段重建** `meta.accounts[uid]` 的，`lastSwitchAt` 不在名单里；而 `backupCurrent`（登录文件变化、页面刷新、切换账号都会触发）每次都走 `updateMeta` → 刚记录的时间立刻被抹掉。排序用的 `sort` 一直在白名单里，所以只表现为"顺序正常、时间全空"。② 修法 —— `updateMeta` 显式保留 `prev.lastSwitchAt`（条目写回之前）；守卫新增两例行为用例（`updateMeta` 刷新后、完整切换链路后时间仍在）+ 一条源码断言（剥掉行注释后校验，注释掉保留行会被行为用例同时抓住）。`DAEMON_VERSION` `1.2.198` → **`1.2.199`**、`DAEMON_BUILD_ID` 同步更新。未新增 daemon 路由 |
| 2026-10-03 | `scripts/lib.js`、`scripts/daemon.js`、`scripts/inject.js`、`test/account-switch-order.test.js`（新增） | **「账号设置」排序方式新增「按切换顺序」+ 账号卡片新增「上一次切换」时间**：① lib —— 排序模式由 `expiry`/`fixed` 扩为 `expiry`/`fixed`/**`recent`**；新增 `recordAccountSwitch`，记录该账号的 `lastSwitchAt`，并在 `recent` 模式下轮转顺序（刚切换的账号排第一、**上一个被切换的账号移到末尾**、其余保持相对顺序；与「固定顺序」共用同一份 `meta.accounts[uid].sort`，三种模式可自由来回切换）；`listAccounts` 增加 `lastSwitchAt` 字段。② daemon —— `switchAccountForProfile` 两条路径（原生替换 / 文件切换）成功后调用 `noteAccountSwitch`，记录失败只记日志、绝不影响切换本身；`DAEMON_VERSION` `1.2.197` → **`1.2.198`**、`DAEMON_BUILD_ID` 同步更新。③ inject —— 账号设置弹窗增加该选项（拖拽列表仍只在「固定顺序」下显示）；账号列表与会话账号下拉的排序分支同时支持 `recent`（按 `sort`）；账号卡片在「有效期至」下一行显示「上一次切换」（`typeof fmtDateTime` 守卫以兼容源码片段式测试沙箱）；新文案 2 条已进 `WBS_I18N_EN`。未新增 daemon 路由 |

| 2026-10-12 | 上游 47 个文件（7 新增 / 40 修改） | **同步上游 1.2.12**（`925e77f`）的内容 —— 非本仓库自有改动，同步方式见第 5 节 |
| 2026-10-12 | `scripts/build-mac-dmg.sh`、`scripts/daemon.js`、`scripts/inject.js` | 本次同步的三处冲突解决：① `build-mac-dmg.sh` 取上游新版并补回本 fork 自有的两处 `session-share.js` 打包/校验条目；② `daemon.js` 版本号取本 fork 线并递增（上游 1.2.12 的注释块原样保留）；③ `inject.js` 两处「双方各自新增」全部保留（`WBS_ACCOUNT_NOTE_HOVER_KEY` / `WBS_GROWTH_PLAN_HOVER_KEY` 两个悬浮控制常量 + 第十六批两组文案） |
| 2026-10-12 | `scripts/daemon.js` | 同步水位 `UPSTREAM_BASE_VERSION` 由 `1.2.11` → **`1.2.12`**；`DAEMON_VERSION` 由 `1.2.199` → **`1.2.200`**、`DAEMON_BUILD_ID` 同步更新（本次随同步引入上游 daemon 行为改动，按 `AGENTS.md` 第 6 条必须递增） |
| 2026-10-12 | `scripts/inject.js` | 「关于」页 `#wbs-about-upstream-ver` 占位值由 `v1.2.11` → **`v1.2.12`**，与 daemon 的 `UPSTREAM_BASE_VERSION` 保持一致（守卫会拦两处不一致） |
| 2026-10-14 | 上游 25 个文件（8 新增 / 17 修改） | **同步上游 1.2.13 + 1.2.14**（上游分支尖端 `7eabd9c`）的内容 —— 非本仓库自有改动，同步方式见第 5 节 |
| 2026-10-14 | `scripts/build-mac-dmg.sh`、`scripts/daemon.js` | 本次同步的两处冲突解决：① `build-mac-dmg.sh` 取上游新版（新增 `persona.js`）并补回本 fork 自有的 `session-share.js` 条目；② `daemon.js` 版本号取本 fork 线并递增（上游 1.2.30~1.2.39 的注释块原样保留） |
| 2026-10-14 | `scripts/daemon.js` | 同步水位 `UPSTREAM_BASE_VERSION` 由 `1.2.12` → **`1.2.14`**；`DAEMON_VERSION` 由 `1.2.200` → **`1.2.201`**、`DAEMON_BUILD_ID` 同步更新（本次随同步引入上游 daemon 行为改动，按 `AGENTS.md` 第 6 条必须递增） |
| 2026-10-14 | `scripts/inject.js` | 「关于」页 `#wbs-about-upstream-ver` 占位值由 `v1.2.12` → **`v1.2.14`**，与 daemon 的 `UPSTREAM_BASE_VERSION` 保持一致（守卫会拦两处不一致） |
| 2026-10-16 | 上游 14 个文件（2 新增 / 11 修改 / 1 删除） | **同步上游 1.2.15**（上游分支尖端 `3c68144`）的内容 —— 非本仓库自有改动，同步方式见第 5 节 |
| 2026-10-16 | `scripts/daemon.js` | 本次同步的两处冲突解决：① 版本号取本 fork 线并递增（`1.2.201` → `1.2.202`，上游 `1.2.40`~`1.2.46` 的注释块原样保留）；② `switchAccountForProfile` 的非原生分支 —— 上游新增的 persona 共享同步与失败回滚（`syncSharedPersonaForSwitch` + `sharing.rollback()`）与本 fork 的 `noteAccountSwitch(uid)` 切换顺序记录**叠加保留**（切换成功后才记录顺序，抛错时回滚 persona 并透传异常） |
| 2026-10-16 | `scripts/daemon.js` | 同步水位 `UPSTREAM_BASE_VERSION` 由 `1.2.14` → **`1.2.15`**；`DAEMON_VERSION` 由 `1.2.201` → **`1.2.202`**、`DAEMON_BUILD_ID` 同步更新（本次随同步引入上游 daemon 行为改动，按 `AGENTS.md` 第 6 条必须递增） |
| 2026-10-16 | `scripts/inject.js` | 「关于」页 `#wbs-about-upstream-ver` 占位值由 `v1.2.14` → **`v1.2.15`**，与 daemon 的 `UPSTREAM_BASE_VERSION` 保持一致（守卫会拦两处不一致） |
| 2026-10-16 | `安装失败自主解决提示词.txt` | **有意保留上游删除的文件**：上游 1.2.15 把它从 git 跟踪中移除，但本 fork 的 Windows 测试（`test/verify-win-exit.test.js` 无条件复制该文件）与修复代理流程（`AGENTS.md` 第 8 条）仍依赖它，故**不执行该删除**。该文件是源码树资产，构建/校验脚本本就断言它不得进入任何发布包，保留不影响产物 |
| 2026-10-18 | `scripts/profiles.js`、`scripts/inject.js`、`scripts/daemon.js`、`test/codebuddy-quick-phrases.test.js`（新增） | **CodeDaddy 新增「快捷短语」**（输入框下方快捷指令按钮 + 面板管理页）：① `profiles.js` —— `codebuddy-cn` / `codebuddy-intl` 新增独立能力位 **`quickPhrases: true`**；`enhance` 仍为 `false`、`stashPrompt` 仍为 `false`，暂存提示词/消息索引/用量汇总/分支**不开放**。② `inject.js` —— 悬浮菜单挂载、`syncStash` 显隐同步、`watchSend`/`watchRow` 操作栏监听、输入事件监听全部改为「`enhance === false && !quickPhrases` 才关闭」；`wbs-no-stash` 的 CSS 只隐藏暂存按钮（`:not(.wbs-explore-inline)`，否则快捷短语按钮会被连带隐藏）；暂存按钮显隐追加 `CAPS.stashPrompt !== false`；`buildEnhancePane` 增加 quickPhrases 最小页分支（只保留「快捷短语」一行 + 短语管理区，复用 `wireSessionControls`）；「增强」页签保留并改名为 **「快捷短语」**（已进 `WBS_I18N_EN`，随语言切换翻译）。③ `daemon.js` —— `DAEMON_VERSION` `1.2.202` → **`1.2.203`**、`DAEMON_BUILD_ID` 同步更新。发送链路复用既有 `/api/quick-phrase-send`（CodeBuddy 走 Slate ref 写入 + `findCodeBuddySendButton` 官方发送按钮），未新增路由 |
| 2026-10-18 | `scripts/codebuddy-composer.js`（新增）、`scripts/daemon.js`、`scripts/inject.js`、`scripts/build-mac-dmg.sh`、`test/codebuddy-composer.test.js`（新增） | **修复 CodeDaddy 快捷短语按钮不显示**（1.2.203 遗留）。根因：CodeDaddy 是 VS Code workbench 形态，聊天 UI 跑在 `vscode-webview://…/index.html` 的 `iframe#active-frame` 内，与 workbench 页面（`vscode-file://`）**跨源**；`inject.js` 注入的是 workbench 主页面，`findComposer()` 恒为 `null` → `insertStash()` 恒返回 `false` → 按钮恒隐藏（面板页签能改名说明能力位本身生效，问题只在输入框不在同一文档）。修法：新增 `codebuddy-composer.js`，用**浏览器级 CDP**（`/json/version` 的 `webSocketDebuggerUrl`）附着到 `type=iframe` 且 URL 以 `vscode-webview://` 开头的 target，把自包含脚本注入 webview 外壳文档；外壳与 `#active-frame` 同源，脚本经 `contentDocument` 直接操作聊天 DOM：① 按钮插到 `[class*="_inputBottom_"]` 右侧图标组**最左**（上溯到工具栏直接子级后 `insertBefore(wrap, group.firstChild)`，避免落进 `space-between` 中间）；② 悬浮菜单带「点击后发送 / 编辑 →」，点外部关闭，「编辑 →」经 `top.postMessage({type:'wbs-cq-open-phrases'})` 让面板打开并切到快捷短语页签；③ 发送走 CodeBuddy 自身 composer 接口 `setInputText(text)`（沿 React fiber 找 `setInputText`，退化到 Slate ref `replace()`+`flushPendingContentChange()`），等发送按钮脱离 `_disabled_` 后点官方按钮，并用处理器特征排除「停止」按钮。短语列表由 daemon 推送（webview 的 CSP 限制 `connect-src`，不能直连 `127.0.0.1`）：`writeSessionState` 后同步（`typeof` 守卫，避免源码片段沙箱测试 ReferenceError）、连接后启动巡检（4s）、断线停止；`acSendPhrase` 优先走桥接，失败回退原链路。`build-mac-dmg.sh` 的暂存清单补 `codebuddy-composer.js`（否则 macOS 包缺依赖，`test/macos-runtime-dependencies` / `test/runtime-dependencies` 会拦）。`DAEMON_VERSION` `1.2.203` → **`1.2.204`** |
| 2026-10-18 | `scripts/daemon.js`、`test/codebuddy-composer.test.js` | **修复 1.2.204 装完 CodeDaddy 快捷短语按钮仍不显示（启动挂点错误）**。根因：1.2.204 把 `codeBuddyComposer.start()` 挂在 `connectCdp()` 的 `ws.onopen` 里，而 CodeDaddy 没有 `agentManager.html` 目标，`connectCdp()` 每轮都在 `getPageTarget()` 静默返回 `null`（**不打任何日志**），`onopen` 从未触发 —— `daemon.log` 里只有 `[cdp-ide] IDE 浮层已注入`，通篇没有 `[cdp] 已连接`，桥接一次都没跑过（代码本身没问题，纯启动路径错）。修法：① `ideInjectPage()` 在 `mounted` 确认注入成功后 `syncCodeBuddyComposerPhrases()` + `codeBuddyComposer.start()`（IDE 路径才是 CodeDaddy 真正走的注入路径，`start()` 自带幂等）；② `ideSyncScan()` 把 `findCdpEndpoint()` 找到的端口回填 `cdp.port` —— 该路径是 CodeDaddy 唯一的端口来源，桥接的 `getPort()` 靠它；③ `ideConnectPage()` 的 `ws.onclose` 中，`idePages` 清空（所有 IDE 窗口关闭）时 `stop()`，页面刷新走 `Page.loadEventFired` 不关 ws，不会误停。`connectCdp()` 里原有的那处保留（对非 IDE 形态无害）。**真机验证**：4 个 `vscode-webview://` target 全部 attach 成功，`[codebuddy-composer] 已连接 webview CDP (port=9224)`、`sessions=4`；聊天 webview 内 `hasComposer=true` / `button=true`，按钮 `rect [883,1003,24,24]`、工具栏 `[32,1003,959,24]`、`sameRow=true`、`insideToolbar=true`，位于原有图标（x=939/967）**左侧**。新增守卫 `test/codebuddy-composer.test.js` 的「桥接启停挂在 CodeDaddy 实际使用的 IDE 路径上（1.2.204 事故守卫）」三断言（`ideInjectPage` 内含 `start()`、`ideSyncScan` 回填 `cdp.port`、`ideConnectPage` 内含 `stop()` + `idePages.size === 0`）。`DAEMON_VERSION` `1.2.204` → **`1.2.205`** |
| 2026-10-20 | 上游 45 个文件（11 新增 / 34 修改 / 0 删除）+ `scripts/workbuddy-target.js`（本 fork 修 Windows 兼容） | **同步上游 1.2.17**（上游分支尖端 `da94c62b`，与 main 完全一致；上游 daemon `1.2.64`），同步水位 `1.2.15` → **`1.2.17`**。方式：浅拉 `--depth=1` + `git merge-tree` 三方合并（base = `3c68144`）。本仓库自有改动 8 个文件，与上游重叠 4 个，合并树 `54074a67`；产生 **6 个冲突文件**（`README.md` / `README_en.md` / `scripts/build-mac-dmg.sh` / `scripts/daemon.js` 2 处 / `scripts/inject.js` 4 处 / `scripts/profiles.js` 2 处），`scripts/lib.js` 与 `test/update-layout.test.js` 由 git 自动合并成功。逐个解决：① README 中英两处取上游「六种外观（含跟随系统）」并保留本 fork 的「会话共享」；② `build-mac-dmg.sh` 取上游新清单（新增 `automation-account-sync.js` / `official-automation-sync.js` / `wallpaper-rotation.js` / `client-launch-settings.js` / `workbuddy-launch-env.js`）并**补回**本 fork 的 `codebuddy-composer.js` 与 `session-share.js`；③ `daemon.js` 版本注释块保留上游 `1.2.47`~`1.2.64` 原样 + 本 fork `1.2.202`~`1.2.206`，版本号取本 fork 线递增 `1.2.205` → **`1.2.206`**；切换账号副作用把本 fork 的 `reconcileShareRules()` 共享对账与上游的定时任务同步（`syncAccountAutomations` + `syncOfficialAccountAutomations`，返回值仍写进 `automationSync` / `officialAutomationSync`）**叠加保留**；④ `inject.js` 四处：i18n 字典同时保留本 fork 的「上一次切换 / 过滤账号名 / 清除过滤 / 没有匹配的账号」与上游的软件渲染 5 条文案；`sessionsState` 同时保留 `share` / `shareBusy` 与上游 `autoSyncAutomations` / `autoSyncAutomationsBusy`；`aboutPane` 同时调用 `wireUpdateSettings()` 与 `wireClientLaunchSettings()`；账号卡片取上游统一的 `accountDisplayName` / `accountDisplayId`（其内部仍调用本 fork 的 `maskAccountName`）并保留本 fork 的 `switchLabel`（「上一次切换」）；⑤ `profiles.js` 取上游 `panelAppearance: 'native'` 并补回 `quickPhrases: true`。另修一处**上游的 Windows 兼容缺陷**：`scripts/workbuddy-target.js` 的 `findMacAuthFile` 只服务 darwin 分支，却用全局 `path.join`（Windows 上是 win32 实现）把 posix 路径拼成 `\Users\...`，导致 `validateTarget` 的 darwin 绝对路径校验直接抛错（`authFile 路径必须是 absolute path`）—— 改用 `path.posix`（macOS 上两者等价，真实运行行为不变），4 个 macOS 目标用例转绿 1 个。`UPSTREAM_BASE_VERSION` 与 `inject.js` 的 `#wbs-about-upstream-ver` 同步更新为 `1.2.17` |
| 2026-10-24 | 上游 20 个文件（2 新增 / 18 修改 / 0 删除）+ `scripts/daemon.js`、`test/codebuddy-composer.test.js` | **同步上游 1.2.18**（上游 main `2fd29e48` 与 `1.2.18` 分支 `d1c2e08d` 的 tree 完全一致，均为 `2dc13626`；上游 daemon `1.2.68`），同步水位 `1.2.17` → **`1.2.18`**。上游内容：登录页恢复共享 persona 切换、刷新凭据按原信封加密保存（`wdCompatEncryptAuthJson` / `wdCompatEnvelopeAAD`，同账号刷新去重、过期账号保留手动切换）、空会话同步兼容、自定义模型与重定向备份目录支持、Windows 重启 GUI 客户端不再请求隐藏主窗口、工作目录恢复退避重试。合并方式见第 5 节（本次 GitHub 直连不可用，改用 codeload 快照重建上游 tree）。三方合并产生 **2 个冲突文件**（`scripts/daemon.js` 1 处版本块、`scripts/inject.js` 1 处 `sessionsState` 重置），`scripts/lib.js` 与 `test/update-layout.test.js` 由 git 自动合并成功。冲突解决：① `daemon.js` 版本注释块保留上游 `1.2.65`~`1.2.67` 原样 + 本 fork `1.2.202`~`1.2.207`，版本号取本 fork 线递增 `1.2.206` → **`1.2.207`**；② `inject.js` 的 `sessionsState.share` 赋值保留，同时采纳上游「仅 `!silent` 时才清空 `selected` / `wsExpanded`」的静默刷新语义（本 fork 原为无条件清空）。**另修一处本 fork 的沙箱兼容缺陷**：上游 1.2.18 新增的 `test/persona-api.test.js` 用例把 `switchAccountForProfile` 源码片段注入 vm，而本 fork 在其中调用了段外的 `noteAccountSwitch(uid)` → `ReferenceError: noteAccountSwitch is not defined`（4 例）。按既有约定改为 `if (typeof noteAccountSwitch === 'function') noteAccountSwitch(uid);`（原生分支同样加守卫），4 例转绿 |
| 2026-10-24 | `scripts/daemon.js` | 同步水位 `UPSTREAM_BASE_VERSION` 由 `1.2.17` → **`1.2.18`**；`DAEMON_VERSION` 由 `1.2.206` → **`1.2.207`**、`DAEMON_BUILD_ID` 改为 `release-1.2.207-20261024-sync-upstream-1.2.18`（本次随同步引入上游 daemon 行为改动，按 `AGENTS.md` 第 6 条必须递增） |
| 2026-10-24 | `scripts/inject.js` | 「关于」页 `#wbs-about-upstream-ver` 占位值由 `v1.2.17` → **`v1.2.18`**，与 daemon 的 `UPSTREAM_BASE_VERSION` 保持一致（守卫会拦两处不一致） |
| 2026-10-25 | `scripts/codebuddy-session-store.js`、`scripts/codebuddy-files.js`、`scripts/session-share.js`、`scripts/lib.js`、`scripts/daemon.js`、`scripts/inject.js`、`test/codebuddy-session-store.test.js`、`test/codebuddy-files.test.js`、`test/session-share.test.js`、`test/session-share-db.test.js`、`test/codebuddy-composer.test.js`、`docs/session-share.md` | **修复 CodeDaddy CN 会话页不可用 + 补齐 CodeBuddy 的共享语义**（三个用户可见故障同源）。① **`no such column: transport`**：`codebuddy-session-store` 的内存会话视图缺 `transport` 列，而 `/api/sessions`、`shareRowsByIds`、`markRowsShared`、`restoreRowOwners` 全都带它 → 会话页整页报错、共享设置弹窗随之误报「当前筛选下没有可共享的空间」。改为由存储层**派生** `transport = 'local'`（CodeBuddy 的会话全在本地 ItemTable，没有云行），建表带 `DEFAULT 'local'`（daemon 的复制/迁移 `INSERT` 只列显式业务列，否则新行是 NULL、`WHERE transport='local'` 的共享路径永远命中不到），并加 `derived` 集合保证该列**不回写**原生会话对象。② **共享后点开是空会话、一回复就写成新会话**：CodeBuddy 的正文按账号目录隔离（`<Data>/<uid>/CodeBuddyIDE/<uid>/history/<md5(cwd)>/<sid>`），客户端 `HistoryStorage.initialize` **明确拒绝空 uid**（原文「Cannot initialize with empty uid」），打开会话只用**当前登录账号**拼路径；而共享只把 `user_id` 置空，正文仍留在原账号 → 任何账号都看得到、谁都打不开。新增 `reconcileShareBodies()`：把共享会话的正文目录（连同工作区 `index.json` 条目）搬到当前账号，一份正文跟着账号走；挂点三处 —— `/api/switch` 成功后、`scheduleShareReload()` 内（排在窗口刷新**之前**）、daemon 启动 8s 后各一次，另加 `POST /api/sessions/share-bodies` 供面板在会话页加载时并行触发。归属之外新增 `meta.share.items[id].bodyUid` 记录「正文当前在哪个账号」（`recordShareBody` 只改这一项），取消共享时 `codebuddy-files.commit` 用它把正文搬回归属账号（`withShareBodyUids` 在 `writeChanges` 里补上，`before.userId` 为空即说明该行已共享）。`codebuddy-files.commit` 现在对「共享」（`after.userId` 为空）只改元数据、**不搬目录**，此前会因 `register` 拒绝空 `user_id` 直接抛错 —— 这就是共享在 CodeBuddy 下完全不可用的直接原因。新增 `moveBody` / `hasBody` / `locateBody` / `accountDirs`；`register` 允许空归属行携带 `body_user_id`，让共享会话的体积统计、归档与导出不再整体失效。③ **共享后不再整页刷新**：CodeBuddy 的会话列表由主进程广播驱动（`writeSessions` 已 `notifyAgentManager` + `broadcastV2`），`scheduleShareReload` 在 codebuddy profile 下跳过 `reloadWorkBuddyPage`，避免打断用户正在进行的对话；面板确认文案由「WorkBuddy 窗口会自动刷新一次」改为「会话列表会自动更新」。面板侧：`loadSessions` 拆出 `loadSessionsList`，非静默加载时**并行**触发正文就位（不阻塞列表，保持 `stale background results` 用例的请求时序）；`sessionsState.loadError` 让共享设置弹窗区分「正在加载 / 加载失败 / 确实没有空间」三种情况。**真机只读预演**：本机 205 条空归属会话全部能定位到正文，当前账号下缺正文 88 个 —— 与用户报告的「点开是空的」完全吻合。**测试**：`node --test`（排除 `session-sync.test.js`）**1483 例 / 31 失败 / 9 跳过**，与同套测试在 `HEAD`（`d2af63d`）worktree 上的基线 **1474 例 / 31 失败 / 9 跳过** 逐条比对，失败集合**差集为空**（新增 9 例全过）。`DAEMON_VERSION` `1.2.207` → **`1.2.208`** |

| 2026-10-25 | `scripts/auto-rotate.js`（新增）、`scripts/daemon.js`、`scripts/inject.js`、`scripts/build-mac-dmg.sh`、`test/auto-rotate.test.js`（新增） | **新增「账号自动轮换」**（面板新增 tab「轮换」，页面标题「账号自动轮换」）：① `auto-rotate.js` —— 纯逻辑层：配置读写（`<DATA_DIR>/auto-rotate.json`，默认 `enabled:false`、默认触发模型 `deepseek-v4.1-flash`）、账号清单解析（账号名或 uid 都认，**匹配不到的一律忽略**并回报）、按清单循环取下一个账号、限流事件窗口收集与去重、`lastInAt`/`lastOutAt` 记账、表格行组装。② `daemon.js` —— `/api/model-rate-limit` 增加结构化 `conversationId` 入参（仍只收结构化字段，不收原始错误正文），并在**跨账号去重分支同样**记录轮换事件（否则多级轮换会在第二个账号停住）；新增 `GET/POST /api/auto-rotate`（读配置+表格数据 / 保存配置，只保留真实账号）；`noteModelRateLimitEvent` → `scheduleAutoRotate`（默认 1 分钟）→ `runAutoRotate`：回收最近 5 分钟内未处理的限流会话 → **先** `shareSessionsForAutoRotate` 把中断会话置为共享（会话按账号隔离，不共享的话切号后新账号看不到它们）→ `switchAccountForProfile` + `reloadWorkBuddyPage` → `resumeInterruptedSessions` 逐个激活会话并 `acSendPhrase('继续执行')` → `recordSwitch` 记账；daemon 启动 12s 后与「开关从关到开」时各补一次未处理事件检查，轮换结束后若窗口内仍有新事件会自动补排。③ `inject.js` —— 新增 `rotate` tab/pane（`buildRotatePane`）：默认不勾选的「启用」开关、账号名批量录入（逗号/换行分隔，本地先按 `/api/auto-rotate` 返回的账号池匹配，忽略项直接提示）、表格展示**账号名 / 剩余积分 / 积分最近到期 / 上次切到 / 上次切走**（顺序即轮换顺序，带上移/下移/移出）；**不提供任何「立即切换」入口**（切换只能由限流事件触发）；新增 `window.__wbsResumeSession(id)` 会话恢复桥（走官方 `findConversationActivationApi` 激活 + 12s 轮询确认，`hasSession` 为 false 时直接失败而不是硬跳成空会话），重注入时按引用比对清理旧桥；`acRecordModelRateLimit` 上报补 `conversationId`；新文案全部进 `WBS_I18N_EN`。④ `build-mac-dmg.sh` 暂存/权限清单补 `auto-rotate.js`。`DAEMON_VERSION` `1.2.208` → **`1.2.209`**、`DAEMON_BUILD_ID` 改为 `release-1.2.209-20261025-account-auto-rotate`（改了 daemon 行为与 inject，按 `AGENTS.md` 第 6 条必须递增）。未改动任何既有路由的语义；`UPSTREAM_BASE_VERSION` 不变 |

| 2026-10-25 | `scripts/inject.js`、`scripts/daemon.js`、`test/model-rate-limit.test.js`、`test/automation-checkin.test.js`、`test/codebuddy-composer.test.js`、`README.md`、`README_en.md` | **「账号自动轮换」补认 deepseek-v4.1-flash 的第二种限流：小时消耗过多**。① inject —— `normalizeAutoContinueError` 新增 `hourlyLimited`（`HOURLY_LIMIT_CODES` = 14012/14019，或文案同时含「小时/hourly」与「消耗过多/用量过多/已达上限/超限/限额/exceed」），并把它并入 `rateLimited`（原来只认 6004/429/「频率·限流」字样）；`createModelRateLimitObserver` 与 `acRecordModelRateLimit` 改为按 **`throttleKind`**（`model` = 6004、`hourly` = 小时限额）上报，上报体新增 `kind` 且 `reasonCode` 用真实错误码（可为 null）；**网关 429、积分不足 14018 仍不上报**（不是账号额度问题，报了会让自动轮换乱切号）。② daemon —— `/api/model-rate-limit` 放宽校验：`kind === 'hourly'` 允许非 6004 的码或 null，`model` 类仍严格只认 6004；自动轮换事件不区分 kind（都是「会话被打断」）。③ 账号页「模型限流」浮层对小时限额且无解封时间时显示「小时额度用完，稍后恢复」，不再一律「时间未知」。`DAEMON_VERSION` `1.2.209` → **`1.2.210`**、`DAEMON_BUILD_ID` 改为 `release-1.2.210-20261025-hourly-rate-limit`。新增 3 例守卫（归一化、观察器 kind、上报体 kind + 429/14018 静默），并把 `automation-checkin` 的路由断言从 `/reasonCode !== 6004/` 更新为新校验式 |

| 2026-10-25 | `scripts/inject.js`、`scripts/daemon.js`、`test/auto-rotate.test.js`、`test/codebuddy-composer.test.js` | **「轮换」页新增「全部加入」按钮**：一键把「账号」页的全部账号按当前顺序加入轮换清单（已在清单里的跳过、不重复），省去逐个手输。顺序优先取面板已加载的 `state.accounts`（与账号页当前排序一致），未加载过账号页时回退到 `/api/auto-rotate` 返回的账号池；手动逐条添加与「全部加入」复用同一份 `appendAccountRow` 去重逻辑，两种路径的反馈文案分开（「已加入清单」/「已全部加入清单」/「清单里已有全部账号」/「没有可加入的账号」）。新增 4 条文案进 `WBS_I18N_EN`（含更新后的空态整句）。`DAEMON_VERSION` `1.2.210` → **`1.2.211`**、`DAEMON_BUILD_ID` 改为 `release-1.2.211-20261025-rotate-add-all`（改了 inject，按 `AGENTS.md` 第 6 条必须递增，否则启动器复用内存里的旧注入代码）。新增 1 例守卫（按钮存在 + 复用去重函数 + 账号池回退顺序） |

| 2026-10-25 | `scripts/inject.js`、`scripts/daemon.js`、`test/auto-rotate.test.js`、`test/codebuddy-composer.test.js` | **「轮换」表格加宽三列日期**：`积分最近到期` / `上次切到` / `上次切走` 原来固定 70px，装不下「MM-DD HH:mm」（截图实测显示成「11-06 03…」）。改为 **88px**（减掉左右各 4px padding 后仍有 80px 内容宽，11px 字号下约 66px），`剩余积分` 64→**72px**、`#` 22→**20px**、操作列 62→**58px**；表格 `min-width` 430→**486px**，窄面板时让容器横向滚动而不是把列压扁。`DAEMON_VERSION` `1.2.211` → **`1.2.212`**、`DAEMON_BUILD_ID` 改为 `release-1.2.212-20261025-rotate-date-columns`（改了 inject，按 `AGENTS.md` 第 6 条必须递增，否则 launcher 复用内存里的旧注入代码）。新增 1 例守卫（日期列 ≥86px、表格 min-width ≥480px、数值列 ≥70px） |

| 2026-10-25 | `scripts/inject.js`、`scripts/daemon.js`、`scripts/auto-rotate.js`、`test/auto-rotate.test.js`、`test/codebuddy-composer.test.js` | **修「账号自动轮换」两个实测故障**（用户 1.2.212 真机反馈）。① **切号后一条会话都没恢复**：daemon 日志显示「已切换到 38qq，开始恢复 1 个中断会话」→ 1.2 秒后「恢复会话 … 失败: 会话未能激活」。根因是 renderer 侧 `__wbsResumeSession` 只查一次 `hasSession()` 就下结论，而切号刷新后会话资源还没 hydrate，`hasSession()` 会短暂全为 false（`openCopiedSession` 对此有 15 秒重试，我漏了）。改为在 **22 秒窗口内反复重试**（查不到等 700ms 再查 → 激活 → 9 秒确认 → 不行再来），并返回结构化失败原因（`not-in-list` / `activate-failed` / `timeout` / `no-activation-api` / `bad-id`）；daemon 侧把原因翻译成中文写日志（不再统一报「会话未能激活」）、桥就绪后再等 2.5s 让会话列表拉一次、发送「继续执行」失败重试一次。② **关掉客户端重开、一分钟后又被切号**：切号会刷新 renderer，页面里那条 6004 错误还在，重启/刷新后 `acRateLimitRecorded`（内存 Map）清空 → 同一会话被重新上报成**新事件**（`pushEvent` 只按「会话+分钟」去重，98 秒后就算新事件）→ 又排一次轮换。新增持久化**限流签名**（`会话 + 模型 + 解封时间`，**不含 uid**，因为重报时 uid 已换成新账号；无解封时间时按小时桶，避免永久拉黑），处理过就不再入队；`saveAutoRotateConfig` 保存界面配置时原样带过签名表（否则点一下「全部加入」就清空、问题复发）；切号失败的事件**累加尝试次数**，超过 3 次放弃（不能每分钟切一次）；对 1.2.212 及更早「只标 handled、没有签名表」的历史事件做宽松兜底匹配，升级后第一次重启不会立刻又切一次。`DAEMON_VERSION` `1.2.212` → **`1.2.213`**、`DAEMON_BUILD_ID` 改为 `release-1.2.213-20261025-rotate-resume-fix`。新增 6 例守卫（签名跨账号一致 / 小时桶 / 签名表淘汰 / 尝试次数上限 / 保存配置保留签名 / 恢复桥轮询 + 原因） |

| 2026-10-31 | `scripts/automation-share.js`（新增）、`scripts/daemon.js`、`scripts/inject.js`、`scripts/build-mac-dmg.sh`、`test/automation-share.test.js`（新增）、`test/codebuddy-composer.test.js` | **新增「共享定时任务」**：让设定的定时任务可以在任何一个账号上跑（当前账号上跑）。**为什么不能照抄会话共享**：会话共享成立是因为客户端查询本身容忍空归属（`user_id = ? OR user_id = ''`）；官方 `automations` 表按 `owner_user_id = ?` 严格过滤（客户端 `ownerVisibility()`），且任务跑完还会被 `runtime_claim` 把空归属认领成当前账号 —— 置空既不出现在列表里，也会被下一次运行覆盖。因此实现为**一份定义 + 归属跟随当前账号**：`scripts/automation-share.js` 只做纯计算（配置归一化 `ensureShareConfig`、规则匹配 `shareMatch`（显式排除优先于任何规则）、过继计划 `planClaim`、共享/取消共享计划 `planShare` / `planUnshare`、归属记录 `recordShare` / `recordClaim` / `recordUnshare`、摘要 `describeShare`），规则与原始归属落在 `<DATA_DIR>/automation-share.json`（`{version, enabled, allTasks, taskIds, excluded, items}`，原子写 0600）。`daemon.js` 侧新增 `readAutomationShareConfig` / `writeAutomationShareConfig` / `readOfficialAutomationRows` / `claimSharedAutomations`：切号（`/api/switch` 与内部 `switchAccount` 两条路径）在 `switchAccountForProfile` 之后、**窗口刷新之前**把共享任务的 `owner_user_id` 改成新账号（`owner_status='confirmed'`，`WHERE id = ? AND deleted_at IS NULL`），归属记录先落盘再写库；两处均带 `typeof` 守卫（源码片段沙箱会单独执行 `/api/switch`）。**关键收益**：始终只有一行数据，`next_run_at` 唯一，不会像复制式同步那样让多个账号各跑一次 —— 因此共享与「同步定时任务」互斥，开启共享会自动关闭复制式同步（`disabledCopySync`），且共享开启时切号跳过 `syncAccountAutomations` / `syncOfficialAccountAutomations`。接口：`GET/POST /api/automations/share`（开关，开启即过继一次）、`POST /api/automations/share/rules`（`all` / `task` 规则）、`POST /api/automations/share/revoke`（取消共享并按归属归还，归属账号不存在时兜底当前账号并报告 `assumed`）。面板侧在会话页「同步定时任务」旁新增**「共享定时任务」**开关（复用 `.wbs-sess-auto-all` 复选框样式，`flex-wrap` 工具栏不会变形），新增 `autoShareAutomations` / `autoShareAutomationsBusy` 状态、`loadAutomationShareSetting` / `updateAutomationShareButton` / `toggleAutomationShare`，i18n 补 13 条词条；开启共享后服务端回传 `disabledCopySync`，面板同步关掉「同步定时任务」的高亮。`build-mac-dmg.sh` 暂存清单补 `automation-share.js`（启动依赖，`runtime-dependencies` / `macos-runtime-dependencies` 会拦）。`DAEMON_VERSION` `1.2.225` → **`1.2.226`**、`DAEMON_BUILD_ID` 改为 `release-1.2.226-20261031-automation-share`；`test/codebuddy-composer.test.js` 的版本断言同步更新 |
| 2026-11-03 | `scripts/inject.js`、`scripts/daemon.js`、`test/update-block.test.js`（新增）、`test/codebuddy-composer.test.js` | **新增「屏蔽版本更新」**（账号设置 → 版本更新）。启用后隐藏 WorkBuddy / WorkBuddy AI 的侧栏更新入口（`[class*="sidebar-update-entry"]`，含红点 badge）与 CodeBuddy 的顶部更新横幅（`[class*="codebuddy-update-banner"]`，文案「有新的更新可用」），并把 renderer 侧 `/v2/update` 请求直接答成 `204`（客户端把 204 当「无更新」）；面板「关于」页的上游版本检查同样被门控静默（含手动检查）。实现要点：① 只做 `display:none`，**不删节点** —— 删了会让客户端渲染树在下次 diff 时崩掉；② 样式表带固定 id `wbs-block-update-style`，`applyUpdateBlock` 幂等，重复注入不会叠加两份；③ `fetch` 补丁只匹配 `/v2/update`，未命中回落原始 `fetch`，不误伤同域其他接口；④ 页面注入即生效（不等面板打开）。**能力边界（已在面板文案写明）**：客户端主进程用 Electron `net.fetch` 发起的静默检查（启动 10s/30s + 每小时 `checkForceUpgrade`）不经过 renderer，注入层拦不到；要做到完全阻断只能改安装包或加管理员权限的 hosts/防火墙，均超出本仓库「不改 app.asar、不动签名」的边界。开关存 renderer localStorage `workdaddy.ui.blockUpdate`（默认关）。**真机验证**（WorkBuddy AI 9223）：注入前侧栏入口与 badge 均为 `flex`，注入后均为 `none`，移除后恢复 `flex` 且无残留节点；CodeBuddy 9224 命中 1 个横幅。`DAEMON_VERSION` `1.2.226` → **`1.2.227`**、`DAEMON_BUILD_ID` 改为 `release-1.2.227-20261103-block-update`；`test/codebuddy-composer.test.js` 版本断言同步更新。**上游同步检查（同日）**：上游 `main` 仍为 `2fd29e48`（`release: merge 1.2.18 changes`，2026-10-24），最新 Release 亦为 `1.2.18`，与同步水位一致，**无新增内容可合并**；本次 `github.com` 直连已恢复，`git fetch --depth=1` 成功并把本地 `upstream-github/main` 引用由 `da94c62` 修正到 `2fd29e48`（此前一直停在 1.2.17，属记录漂移，非内容缺失） |
| 2026-11-03 | `scripts/inject.js`、`scripts/daemon.js`、`test/update-block.test.js`、`test/codebuddy-composer.test.js` | **隐藏「好友加入，积分上涨」邀请卡片**（用户指定要屏蔽的 WorkBuddy AI 会话列表底部营销位）。实测结构：`div.conversation-list-invite-friends` > `button.conversation-list-invite-friends__card` > `span.__title`（好友加入，积分上涨）/ `span.__subtitle`（邀请一位好友可获得 100 积分）/ `span.__reward`。实现：注入 `style#wbs-hide-invite-style`，选择器 `[class*="conversation-list-invite-friends"]` 全量 `display:none !important`，幂等（已有同 id 样式直接跳过），页面注入即生效。**与「屏蔽版本更新」开关无关、常驻生效** —— 它不是版本提示，用户明确要求去掉，留开关只会多一个默认值要解释；恢复只需删掉初始化处的 `applyInviteHide()` 调用，无持久化状态。真机验证（WorkBuddy AI 9223）：注入前容器与卡片 `flex`/高 68px，注入后 `none`/高 0，移除后恢复 `flex`/68px 且无残留节点。`DAEMON_VERSION` `1.2.227` → **`1.2.228`**、`DAEMON_BUILD_ID` 改为 `release-1.2.228-20261103-hide-invite`；`test/update-block.test.js` 新增 2 例（选择器与幂等/注入时机），`test/codebuddy-composer.test.js` 版本断言同步更新 |
| 2026-11-03 | `scripts/inject.js`、`scripts/daemon.js`、`test/update-block.test.js`、`test/codebuddy-composer.test.js` | **修 1.2.228 的注入期崩溃**（用户实测：面板点不开 + 「好友加入」卡片仍在）。根因不是选择器错，而是**变量提升陷阱**：`applyUpdateBlock` / `applyInviteHide` 定义在文件后半段，`function` 声明会提升，但函数体内引用的 `var UPDATE_BLOCK_SELECTORS` / `var INVITE_HIDE_SELECTORS` / `var updateBlockOriginalFetch` 只有**声明**提升、**赋值不提升** —— `build()` 阶段（`var rotationReminderKey` 之前）调用时它们还是 `undefined`，`undefined.map(...)` 抛 `TypeError`，把整个 `build()` 打断，于是面板事件没绑完（点不开）、后续样式也没注入（卡片没隐藏）。daemon 日志实证：`[cdp] 注入脚本页面抛错(manual): TypeError: Cannot read properties of undefined (reading 'map') at applyInviteHide (<anonymous>:13526:49) at build (<anonymous>:8174:5)` → `注入后未检测到 WorkDaddy 组件`，连续 13 次重试全部失败。修法：① 5 个常量（`UPDATE_BLOCK_STYLE_ID` / `UPDATE_BLOCK_SELECTORS` / `INVITE_HIDE_STYLE_ID` / `INVITE_HIDE_SELECTORS` / `updateBlockOriginalFetch`）**全部前移到初始化调用点之前完成赋值**，函数定义旁不再重复声明（`updateBlockOriginalFetch` 若留在原处，后面那行 `= null` 会在初始化之后把刚装好的 fetch 补丁「忘掉」）；② 两处初始化各包独立 `try/catch`，屏蔽功能失败只记一条 `[WBS]` 警告，**绝不再连累面板**；③ `test/update-block.test.js` 新增「常量赋值必须早于调用点」的顺序守卫 + try/catch 断言。真机验证（不重装，直接替换安装目录 `scripts/inject.js` 后 `POST /api/inject`）：日志转为 `注入结果确认: root=true widget=true`，CDP 实测面板 `display none → flex`（点击可打开）、`[class*="conversation-list-invite-friends"]` 为 `display:none`。`DAEMON_VERSION` `1.2.228` → **`1.2.229`**、`DAEMON_BUILD_ID` 改为 `release-1.2.229-20261103-fix-inject-order` |
| 2026-11-04 | `scripts/inject.js`、`scripts/daemon.js`、`test/update-block.test.js`、`test/codebuddy-composer.test.js` | **营销位屏蔽加「按文案兜底」**（国内版侧栏底部是「做任务赢积分好礼 / 完成任务领 Workdy 周边 / 立即前往」）。实测：这段文案在 `app.asar` 里**搜不到**（服务端下发），类名也不保证与邀请卡片一致（`conversation-list-invite-friends` 只覆盖国际版），纯按类名会漏。新增 `hidePromoCards()`：只扫 `[class*="conversation-list"]` 的**直接子级**（会话正文在 `cr-document`，不会被误伤），命中 `做任务赢积分 / 完成任务领 / 好友加入，积分上涨 / 邀请一位好友可获得` 就打 `data-wbs-promo-hidden`，由同一张样式表 `display:none !important` 隐藏；`text.length > 120` 把「整个列表容器」排除在外；`MutationObserver` 300ms 节流补扫，覆盖异步下发的活动卡片。真机验证（两个客户端）：插入假营销卡 → `promoMarked:true` 且 `display:none`，普通会话卡不受影响。`DAEMON_VERSION` `1.2.229` → **`1.2.230`** |
| 2026-11-04 | `scripts/inject.js`、`scripts/daemon.js`、`test/update-block.test.js`、`test/codebuddy-composer.test.js` | **修 1.2.230 的「样式不升级」**。`applyInviteHide` 原本是「同 id 样式已存在就整段跳过」，于是热更新 `inject.js` 后旧样式表原封不动，新增的 `[data-wbs-promo-hidden]` 规则写不进去 —— 真机实测表现为 `promoMarked:true` 却 `promoDisplay:block`（**节点标记成功、但没有任何 CSS 生效，卡片照样显示**）。修法：样式元素复用但**每次都把 `textContent` 同步成最新 CSS**（不一致才写，避免无谓重排）；`applyUpdateBlock` 同源问题一并修。`test/update-block.test.js` 增加两条断言（样式内容必须同步、`updateBlockCss()` 结果必须回写）。真机验证：两个客户端 `hasPromoRule:true`、`promoDisplay:none`、面板 `none→flex`。`DAEMON_VERSION` `1.2.230` → **`1.2.231`**、`DAEMON_BUILD_ID` 改为 `release-1.2.231-20261104-style-sync` |
| 2026-11-09 | 上游 45 个文件（3 新增 / 42 修改 / 0 删除）+ `scripts/daemon.js`、`scripts/inject.js`、`scripts/lib.js`、`scripts/codebuddy-files.js`、`scripts/credit-usage-store.js`、`scripts/build-mac-dmg.sh`、`test/automation-checkin.test.js`、`test/account-switch-order.test.js`、`test/codebuddy-quick-phrases.test.js`、`test/auto-rotate.test.js` | **同步上游 1.2.20**（上游 main `fb9f8dbc`，2026-11-08，`Merge branch codex/1.2.20 into main`；上游 daemon `1.2.78`），同步水位 `1.2.18` → **`1.2.20`**。上游内容：账号身份体系（新增 `account-identity.js`，企业账号用 `wdent_<sha256>` 独立备份键，`meta.accounts` 主键由 rawUid 改为 accountId）、会话复制错误分类（新增 `session-copy-error.js`）、Windows 启动恢复（新增 `windows-startup-recovery.js`）、模型**用量**限额 6000（与频率限额 6004 分开）、会话删除传播回退到 1.2.18 行为、工作区选择器提示命中区透明、快捷短语拖拽/排序、`session-cwd-repair`。合并方式见第 5 节：`git fetch --depth=1` + `git merge-tree --write-tree --merge-base=2fd29e48 <工作区 stash> FETCH_HEAD`（合并树 `18a802d4`），**6 个冲突文件**逐个解决：① `build-mac-dmg.sh` —— 以上游 1.2.20 清单为底（新增 `account-identity.js` / `session-copy-error.js`），补回本 fork 的 `codebuddy-composer.js` / `session-share.js` / `automation-share.js` / `auto-rotate.js`；② `lib.js` —— `updateMeta` 取上游新结构（`uid: id` + `rawUid` / `type` / `enterpriseId`），保留本 fork 的「白名单重建 + `lastSwitchAt` 显式保留」，写回语句随之改为 `meta.accounts[id] = next`；③ `codebuddy-files.js` —— 合并两者：上游的 `resolveAccountUid` 归一化 + 本 fork 的 `bodyOwner` 归属校验（共享会话允许空 `user_id`，不能用 `validId(user_id)` 一刀切）；④ `daemon.js` 3 处 —— 版本注释块取本 fork 线并递增、`/api/model-rate-limit` 与跨账号去重；⑤ `inject.js` 9 处 —— 限流错误归一化、上报口径、账号工具栏（保留本 fork 的账号名过滤）、`mountExplorePopover` 签名取上游的 `onClose` 但保留 quickPhrases 放行、限流提示文案取上游 `modelLimitResetLabel` / `modelLimitKind` 并保留 hourly 分支；⑥ `test/automation-checkin.test.js` —— 取本 fork 的 hourly 版本。**两处口径对齐（本 fork 必须跟着改，否则功能回退）**：① **限流三类并存** —— 6004（频率，本 fork 原有）+ 6000（用量，上游新增）+ hourly（14012/14019/无码，本 fork 原有）；`daemon` 路由按 `kind` 与 `reasonCode` 三分支，`inject` 上报带 `throttleKind` / `limitType`，**`credit-usage-store.saveModelRateLimit` 的码白名单必须同步放宽**（上游只允许 6000/6004，会把 hourly 记录直接拒掉，自动轮换就看不到「小时额度用完」）；② **账号导入改用宽松解析** —— `normalizeAccountImportJson` 与 `/api/accounts/import` 的加密分支都改为 `parseAuthJson(..., { strict: false })`：导入的是用户主动提供的备份（可能来自另一台机器/另一个域），套用本机「auth 文件发现」的严格域校验会把合法备份判成来源不明（实测上游 `account-identity.test.js` 的导入往返用例因此失败）。另修一处沙箱兼容：`/api/model-rate-limit` 里的 `noteAutoRotateRateLimit` 加 `typeof` 守卫（该路由被 `model-rate-limit.test.js` 的 `handleApi` harness 单独注入 vm 执行，段外符号不可见 → 被 catch 成 400）。测试侧同步：`account-switch-order`（`meta.accounts[id]`）、`codebuddy-quick-phrases`（`mountExplorePopover(button, popup, onClose)`）、`auto-rotate`（路由窗口 3200 → 4000，上游给该路由加了拒绝日志与 6000 分支）。`DAEMON_VERSION` `1.2.231` → **`1.2.232`** |
| 2026-11-09 | `scripts/inject.js`、`scripts/daemon.js`、`test/update-block.test.js` | **营销位兜底扩展：屏蔽国内版「Hy4 正式发布」推广卡**。实测：该卡片文案（「Hy4 正式发布 / Agent 能力大幅跃升！限时免费体验 / 立即使用」）在 `app.asar` 里搜不到（服务端下发），且**不在 `conversation-list` 的直接子级**里 —— 它由服务端下发到 `wb-slot` 插槽（`wb-slot--avatar-top-combo` / `wb-slot--closable-wrapper`），原先只扫直接子级的兜底会漏。修法：① `PROMO_TEXT_RE` 增加 `Hy4 正式发布` / `限时免费体验`；② `hidePromoCards()` 增加 `wb-slot` 插槽扫描（文本上限 300，超过视为整块容器不动）。真机验证（两个客户端，插入假卡）：`conversation-list` 子级与 `wb-slot` 插槽两种挂法都被标记且 `display:none`，普通会话卡 `normalMarked:false` / `display:block` 不误伤 |
| 2026-11-10 | `scripts/windows-process-boundary.js`、`scripts/daemon.js`、`scripts/codebuddy-native.js`、`scripts/inject.js`、`test/client-debug-relaunch.test.js`、`test/windows-privilege-boundary.test.js` | **修复「CodeBuddy 更新后无法切换账号：无法连接 CodeBuddy 认证服务：fetch failed」**。根因：官方自动更新后自行重启，新进程只保留了渲染层 `--remote-debugging-port=9224`（该端口由 CodeBuddy 主进程自己 `appendSwitch`），**丢失了启动器注入的 `--inspect=127.0.0.1:9244`**；`codebuddy-native.js` 的 `connect()` 第一步 fetch 主进程 `/json/list` 拿不到调试入口 → Node 抛 `fetch failed`。账号写操作必须走主进程官方认证服务（`storeSession` + Electron 加密存储），所以面板照常注入、余额照常读，唯独切号必失败。三处修复：① **`windows-process-boundary.js` 进程名白名单补 `'codebuddy cn.exe'`** —— 此前 `ALLOWED_WORKBUDDY_PROCESS_NAMES` 只有 `workbuddy.exe` / `workbuddyai.exe` / `codebuddy.exe`，CodeBuddy CN 的安装名带空格，`filterVerifiedWindowsProcesses` 直接抛 "not a WorkBuddy-family binary" → `verifiedWindowsWorkBuddyProcesses` 抛错 → `safeClientRunning()` 返回 null → **`POST /api/client/relaunch` 恒 409「客户端未在运行，无需重启」**（即 CodeBuddy CN 在 Windows 上的一键恢复/安全退出从来没成功过，与本次更新无关）；② **`daemon.js` 调试端口丢失检测增加 `nativeReachable` 维度** —— 旧判定只看渲染层 CDP 可达性，而 CodeBuddy 的渲染层端口永远可达，`needsDebugRelaunch` 永不触发、状态页毫无提示；新增 `probeNativeDebugPort()`（HTTP 探测 + 30 秒缓存，`cdpLoop` 每轮注入结果），命中后 `clientDebugState.reason` 区分 `'renderer'` / `'native'`，`/api/status` 暴露 `debugRelaunchReason`，根路径状态页文案按形态分叉（native 形态说「账号切换会一直失败」而不是「无法注入面板」），一键恢复后 `resetNativeDebugProbe()` 清缓存；③ **`codebuddy-native.js` 端口不通时给可操作文案** —— `fetch failed` / `ECONNREFUSED` / `aborted` / `timeout` 一律改报「CodeBuddy 未以调试模式启动（常见于官方更新后自行重启），请在状态页点『重新启动客户端并恢复』后重试」，不再把 Node 原始错误透给用户。新增 2 条 i18n 文案（状态页 native 形态说明 + 上述可操作提示）。测试：`client-debug-relaunch` 新增 4 例（native 形态触发与 reason、恢复后清除、无 `nativeDebugPort` 的 profile 不误报、文案分叉），`windows-privilege-boundary` 新增 1 例（带空格进程名必须在白名单内）。`DAEMON_VERSION` `1.2.232` → **`1.2.233`**、`DAEMON_BUILD_ID` 改为 `release-1.2.233-20261110-codebuddy-inspect-loss`。未新增/修改任何 daemon 路由语义 |

| 2026-11-10 | `scripts/codebuddy-files.js`、`scripts/daemon.js`、`test/codebuddy-files.test.js`、`test/codebuddy-composer.test.js` | **修复 CodeBuddy 面板「会话加载失败：本地 API 失败」（`/api/sessions` 单次 40~60 秒）**。根因：`codebuddy-files.js` 用**串行**的 `fileMarkers` 覆盖了 `session-sync` 的 `readSessionSizes`，而 `fileMarkers` 每访问一个路径都先走 `safe()` 做**逐级同步 `lstat`** 校验父链，还要为每个条目累积 marker 再做 `JSON.stringify` + sha256 算指纹；CodeBuddy 的会话正文落在 `<owner>/CodeBuddyIDE/<owner>/history/<workspaceHash>/<id>/messages/*.json`，400+ 会话合计数十万次 stat（实测 10 个会话就要 7141 次 lstat），面板请求必然超时。修复三处：① **体积统计改为「目录前缀记忆化 + 受限并发（8）」**——父链只校验一次、只累计字节数不再算指纹，完整计算 427 个会话从 **43 秒降到 1.3 秒**（33 倍）；② **列表页传 `{cachedOnly:true}`**——只返回已知体积，缺失的先给 `null` 并由后台队列按批补齐（5 分钟 TTL），`/api/sessions` 实测 **43 000~60 000ms → 19~32ms**，同步/归档等调用不传该参数仍完整计算（契约不变）；③ 中间层是普通文件时按「子树缺失」跳过，不再让整个会话体积变未知（与旧实现行为对齐，避免 205 条会话被误判为不可读）。`test/codebuddy-files.test.js` 新增 1 例（cachedOnly 首次返回 null、后台补齐后读到真实字节数、默认调用仍完整计算）。`DAEMON_VERSION` `1.2.233` → **`1.2.234`**、`DAEMON_BUILD_ID` 改为 `release-1.2.234-20261110-codebuddy-session-sizes`。未改动任何路由语义与共享/同步判定 |
| 2026-11-10 | `scripts/codebuddy-files.js`、`scripts/daemon.js`、`test/codebuddy-files.test.js`、`test/codebuddy-composer.test.js` | **修复 CodeBuddy「共享设置失败：会话目录包含符号链接」**。根因：旧版共享靠**符号链接**把正文「借」给其它账号，后来改成物理搬迁（`reconcileShareBodies` → `moveBodyFiles`），原账号目录里就留下大量指向已消失目录的断链（本机实测 **621 个，有效 0 个**，分布 `4656dbc7`:207 / `a3da3543`:183 / `45f3266d`:142 / `afa939de`:89）。断链背后没有任何数据，但 `safe()` 对**任何**符号链接都直接 `throw Error('会话目录包含符号链接')`，于是 `POST /api/sessions/share-bodies` 每次都把对应会话判成 blocked（实测 427 个里 183 个被拦），面板报「共享设置失败」，那些会话永远搬不动正文。修法：新增 `dropDeadLinks()` + `safeWritable()`，**只在写入路径**上先清理断链再按原规则校验，清理必须同时满足三条：① 该层是符号链接；② 链接目标已不存在（`fs.existsSync` 为 false）；③ 链接指向仍落在本数据根内（指向外部的链接一个都不碰）。**有效链接一律保留，`safe()` 继续拒绝**；只读路径（`snapshot`、`fileMarkers`）保持原 `safe()` 不变，避免把「读」也变成会改磁盘的操作。6 处写入点（`moveBodyFiles` 的 `sourceIndex` / `source`+`target`、`publish` 与 `removeIndex` 的 `indexFile`、`publish` 的 `sourceIndex`、`deleteSessions` 的 `original`、`remove` 的 `file`）改用 `safeWritable()`。实测：断链 621 → **0**，`share-bodies` 的 blocked 183 → **1**（剩下那条是「会话正在运行，稍后再试」，属正确拒绝），`inPlace` 244 → **426**，`moved` 保持 0（正文本就已在当前账号目录，只是被断链挡住判定），耗时 106ms。`test/codebuddy-files.test.js` 新增 1 例（只清目标已不存在的链接、指向外部的链接必须保留，Windows 无开发者模式时 `EPERM` 自动 skip）。`DAEMON_VERSION` `1.2.234` → **`1.2.235`**、`DAEMON_BUILD_ID` 改为 `release-1.2.235-20261110-codebuddy-dead-links`。未改动任何路由语义与共享/同步判定 |
| 2026-11-10 | `scripts/inject.js`、`scripts/daemon.js`、`test/session-cross-account.test.js`、`test/codebuddy-composer.test.js` | **面板新增「跨账号会话管理」窗口**。会话页本来就有「全部账号」下拉，但列表始终按**空间**分组（`groupKey = owner + '::' + cwd`，组头只显示空间名）—— 多账号存在同名空间时会渲染成两块看起来完全一样的组，用户分不清哪个会话属于哪个账号，也就没法判断哪些是早就不用的账号留下的过期会话。新窗口（会话页工具栏「跨账号管理」→ 弹窗 `#wbs-sess-cross`）按**账号**分组列出全部账号的会话：组头 = 账号名（`/api/accounts` 的 nickname/email/phone，取不到用 uid 前 8 位）+ 会话数 + 体积合计，组头复选框整组全选；行 = 标题 + 空间短名 + 最后活动时间 + 体积 + 已共享标记。顶部提供「早于 30 / 90 / 180 天 / 1 年」的过期筛选（0 = 全部）与「N 个账号 · M 个会话 · 总大小」汇总，底部「删除选中（N）」。数据源复用 `GET /api/sessions?range=all&uid=`（**uid 传空串 = daemon 侧不加 `user_id` 过滤**，拿到全部账号的行；时间阈值在前端筛，避免每切一次档位就打一次 400+ 会话的接口），删除复用 `POST /api/sessions/delete`（级联同源副本的逻辑本来就在 daemon 侧），**未新增任何路由**。跨账号批量删除不可恢复，删除按钮是**两步确认**（首次点击只进入待确认态并 toast 提示，6 秒内再点才真正发请求，超时自动解除），确认态按钮转红。选择集 `sessionsState.cross.selected` 与主列表 `selected` 完全独立，互不干扰。`user_id` 为空串的共享会话单独归入「已共享（所有账号可见）」组。新增 16 条中文文案全部进 `WBS_I18N_EN`（占位符 `{a}/{n}/{name}/{title}` 保留在 key 里，翻译后再由 `shareFill` 填充）。⚠️ `wireCrossModal()` 调用点必须带 `typeof === 'function'` 守卫 —— `test/session-size-filter.test.js` 等按源码片段注入 `wireSessionsPane`，段外符号不可见会让整文件 ReferenceError（本次实测踩到并修复）。新增 `test/session-cross-account.test.js` 7 例（入口与骨架、数据源必须是全部账号、分组渲染、两步确认删除、typeof 守卫、词典完整性、版本号），反向验证：HEAD worktree 7/7 全红；把工作区版本拷入后全绿；仅删掉入口按钮那一行 → 只第 1 例红。⚠️ **入口按钮与弹窗不能同 id**：首版两处都写 `id="wbs-sess-cross"`，`document.querySelector` 先命中工具栏按钮，弹窗既查不到也控制不了（实测点击后 `display` 恒为 `none`），按钮改为 `wbs-sess-cross-open` 并加断言钉住「`id="wbs-sess-cross"` 全文件只出现一次」。真机实测（427 个会话 / 7 个账号）：窗口打开后分 2 组（「共享」426 + 账号 1）、汇总「2 个账号 · 427 个会话 · 1.1 GB」，切「180 天前」→ 10 个会话，勾选 1 个 → 按钮变「删除选中（1）」，首次点击转「确认删除 1 个」红色待确认态且不真删。`DAEMON_VERSION` `1.2.235` → **`1.2.236`**、`DAEMON_BUILD_ID` 改为 `release-1.2.236-20261110-cross-account-sessions`。 |
| 2026-11-10 | `scripts/codebuddy-native.js`、`scripts/daemon.js`、`scripts/inject.js`、`test/session-cross-account.test.js`、`test/codebuddy-composer.test.js` | **修复「会话状态卡在运行中」导致同步/共享/删除全部死锁**。实测本机有 1 个会话（`e6d3c2a4…`「提交 T-072 客户端 report.begin」）状态停在 `Working`、`updatedAt` 46 分钟未变（客户端崩溃、强制刷新窗口、断电都会留下这种残留），而 `assertSessionSyncIdle()` 见到 `Working`/`Planning` 就整体拒绝，`writeNativeSessions` 自己也有「运行中不许改」的守卫 —— 于是形成死锁：`POST /api/sessions/share-rules` 恒 500「当前账号有会话仍在运行」，共享/同步/删除全部不可用，官方 UI 又没有复位入口。新增两个能力：① `GET /api/sessions/stuck` 列出所有 `Working`/`Planning` 会话，带 `idleMinutes` 与 `stale` 标记（**静默阈值 15 分钟**——`updatedAt` 只在元数据变更时刷新，流式输出期间不一定更新，所以阈值给得保守；未到阈值的仍列出，只是不默认复位）；② `POST /api/sessions/reset-stuck` 复位（可传 `ids` 精确指定，不传则只复位 `stale` 的）。复位实现 `resetStuckSessions()` 在 `codebuddy-native.js`：**跳过运行中守卫但仍走官方写入通道**（`nextV2Revision()` 递增 revision + `updateItems` + `broadcastV2` + `notifyAgentManager`，与客户端自己的写入路径一致，避免 UI 不刷新或被后续写入覆盖），**只改 `status`/`updatedAt` 两个字段**（`Working`/`Planning` → `Terminated`），正文、标题、`userId`、`cwd` 一律不动，非运行中的会话一律 `skipped` 不误伤。面板在跨账号窗口顶部加提示条：有卡死会话时显示「有 N 个会话状态卡在运行中（最长 M 分钟无活动），会阻塞同步与共享」+「复位运行状态」按钮；只有运行中但没有卡死的显示「有 N 个会话正在运行，结束后才能同步或共享」且**不给按钮**；**面板只提示、绝不自动复位**（自动复位会杀掉用户真正在跑的长任务）。实测闭环：`stuck` 列出 1 条（`idleMinutes:46`、`stale:true`）→ 复位返回 `{before:'Working',after:'Terminated'}` → 再查 `stuck` 为空 → `share-rules {kind:'all',enabled:true}` 返回 `{"ok":true,"shared":1,"blocked":[],"reloadScheduled":true}`（此前恒 500）→ `share-bodies` `checked:427,moved:0,inPlace:426,blocked:1` → `/api/sessions?range=all` 仍是 **427 条一条未丢**。新增 3 例测试（卡死路由、复位只改 status/updatedAt 且必须走官方通道、面板只提示不自动复位），`test/session-cross-account.test.js` 扩到 10 例。⚠️ 两条新路由里引用 `codeBuddyNative` 必须带 `typeof` 守卫 —— 源码片段沙箱测试只注入共享辅助区，段外符号不可见会让整个路由 500。`DAEMON_VERSION` `1.2.236` → **`1.2.237`**、`DAEMON_BUILD_ID` 改为 `release-1.2.237-20261110-stuck-session-reset`。 |
| 2026-11-10 | `scripts/inject.js`、`scripts/daemon.js`、`test/session-cross-account.test.js`、`test/codebuddy-composer.test.js` | **修 1.2.237 的「复位按钮藏不住」**。面板用 `button.hidden = true` 控制 `#wbs-sess-cross-reset` 的显隐（只有真僵尸才给按钮，「运行中但没到阈值」时应当只显示文字提示），但 `.wbs-sess-bbtn` 自带 `display:inline-flex` —— **作者样式里的 `display` 会盖掉 UA 的 `[hidden]{display:none}`**，于是按钮在非卡死态照样渲染（实测 DOM 上 `hidden=true` 而 `getComputedStyle().display === 'flex'`），用户点下去就是一次没有任何僵尸可复位的空操作，更糟的是它暗示「这里有东西该复位」，与「只提示不自动改」的设计意图相反。修法：补 `.wbs-sess-cross-reset[hidden]{display:none}`（提示条容器 `.wbs-sess-cross-stuck[hidden]` 原本就有这条，所以容器一直正常）。实测：`hidden=true → display:none`、`hidden=false → display:inline-flex`；真机非卡死态（1 个 `Working`、`idleMinutes:2`、`stale:false`）提示条正确显示「有 1 个会话正在运行，结束后才能同步或共享」且**按钮不可见**。新增 1 例测试钉住两条 `[hidden]` 规则（容器 + 按钮）。纯样式修复，路由、阈值、写入语义一律未动。`DAEMON_VERSION` `1.2.237` → **`1.2.238`**、`DAEMON_BUILD_ID` 改为 `release-1.2.238-20261110-reset-btn-hidden`。 |
| 2026-12-04 | `scripts/lib.js`、`scripts/daemon.js`、`test/workbuddy-compat.test.js` | **修复 WorkBuddy 5.12 版本化目录下的字段信封取钥失败**（`daemon.log` 持续刷 `[wd-compat] 解密失败 nickname/phoneNumber/accessToken/refreshToken: exit=0`，账号名显示「(已加密)」、成长/用量等依赖 token 的功能失效）。根因：5.12 起安装根的 `WorkBuddy.exe` 只是启动器 stub，真 Electron 主程序位于 `versions\<ver>\WorkBuddy-app.exe`；`workbuddy-target.json` 记录的是 stub 路径，而取钥逻辑用 `ELECTRON_RUN_AS_NODE=1` 启动该路径并要求它输出密钥 —— stub 不认该环境变量，打印 `activation-log launch version=5.12.3` 后以 exit 0 结束、无密钥输出，失败被缓存 60s 并无限重试。修法：`lib.js` 新增 `wdCompatVersionedAppExes()`，在 `wdCompatWindowsExeCandidates()` 的启动器候选之后追加 `WorkBuddy-app.exe` 同目录/`versions\*\WorkBuddy-app.exe`（按版本号倒序），取钥循环在 stub 失败后继续尝试真主程序；旧布局（≤5.11）首候选仍是配置路径，行为不变。新增守卫用例：stub 配置下候选含版本化 `WorkBuddy-app.exe` 且新版本序在前。真机验证：重启 daemon 后 10s 内无新增「解密失败」，账号名由「(已加密)」变为明文 `192****3312`，签到任务成功。`DAEMON_VERSION` `1.2.245` → **`1.2.246`** |
---

## 5. 与上游同步（★ 不要用 merge）
本仓库与上游**没有共同的祖先提交** —— 第 2 节的历史瘦身重写了全部 SHA，上游的原始提交在本仓库中已不存在。因此**不能用常规的 `git merge upstream/main` 同步**：

- 不加 `--allow-unrelated-histories` 会直接报 `fatal: refusing to merge unrelated histories`
- 加了之后，git 会把两边都当作"新增"，**上游的原始历史整条进入本分支的祖先链**，第 2 节删掉的安装包会随之下载回来并推送到本仓库，体积立刻超出 Gitee 上限

**实测对照**（微型仓库，上游历史含一个 512KB 文件）：

| 同步方式 | 同步后历史中的大文件 | 分支可达体积 | 远端仓库体积 |
| --- | --- | --- | --- |
| `git cherry-pick <上游新提交>` | **0** | 0.00 MB | 78 K（+4 K） |
| `git merge --allow-unrelated-histories upstream/main` | **1** | 0.50 MB | **602 K（×8）** |

### 正确做法：按提交移植（cherry-pick）

```bash
git fetch upstream                                     # 拉取上游（本机 .git 会变大，但推送不会传）
git log --oneline <上次同步到的上游SHA>..upstream/main  # 列出上游新增的提交
git cherry-pick <sha1> <sha2> ...                      # 逐个移植到本分支
git push origin main                                   # 推送
```

- 只把上游的**改动**应用到本分支，不引入上游的祖先链，因此不会带回大文件
- cherry-pick 生成的提交在本仓库是**新的 SHA**（与上游不同），这是本方案的固有代价
- 若 cherry-pick 冲突，按常规方式解决后 `git cherry-pick --continue`

### 备选：完整历史拉不动时，用浅拉快照

拉取完整上游历史约 670 MiB（含旧安装包），网络受限时可能被限速甚至中途断连 —— 实测速度由克隆时的 5~18 MiB/s 掉到 **36 KiB/s**，传到 5% 即报 `RPC failed; curl 56 schannel: server closed abruptly` 而失败。

此时改用**浅拉**：只取上游最新快照，不碰历史，数据量从 670 MiB 降到约 1.6 MiB。

```bash
git fetch --depth=1 upstream main             # 只拉最新提交（实测 1.62 MiB，数秒完成）
git diff --name-status main upstream/main     # 先看差异；确认 D 里只有本仓库自己的文件
git checkout upstream/main -- .               # 用上游内容覆盖工作区
git add -A
git commit -m "sync: 同步上游 <版本/日期>"
git push origin main
```

- 与 cherry-pick 的区别：**不保留上游的提交粒度**，本仓库只得到"上游最新内容 + 一个同步提交"
- `git checkout upstream/main -- .` **只覆盖上游存在的路径**，因此 `FORK.md` 等本仓库独有文件不会被删
- 但若上游**删除**了某个文件，`checkout` 不会帮你删 —— 必须先用
  `git diff --name-status main upstream/main | grep '^D'` 找出来并 `git rm`
- 浅拉后本机成为"浅仓库"（`.git/shallow` 记录边界），`git log upstream/main` 只能看到边界以内的提交

### 推荐做法：浅拉 + `git merge-tree` 三方合并（保留本仓库自有改动）

上一种「浅拉快照 + `git checkout upstream/main -- .`」会**用上游内容覆盖工作区**：上游没有的文件
（如 `FORK.md`）不受影响，但**两边都改过的文件里，本仓库的自有改动会被一并冲掉**（`daemon.js`、
`inject.js`、`lib.js` 等）。需要保留自有改动时改用下面的流程 —— 它按文件做标准三方合并：

```bash
git fetch --depth=1 --no-tags upstream main                  # 只拉最新快照（不碰历史）
# 1) 先算出「上游增量」与「本仓库自有改动」，据此判断哪些文件两边都动过
git diff --name-only <上次同步的上游SHA>..upstream/main       # 上游改了哪些文件
git diff --name-only <上次同步的本地提交>..HEAD                # 本仓库自己改了哪些文件
# 2) 三方合并（base = 上次同步的上游提交），只产出对象，不污染工作区
git merge-tree --write-tree --name-only --merge-base=<上次同步的上游SHA> HEAD upstream/main
#    输出：第一行是合并结果的 tree OID，随后是冲突文件清单；有内容冲突时退出码为 1
# 3) 把合并结果（含冲突标记）写入工作区，再逐个解决冲突
git checkout <合并树OID> -- .
```

- 需要 Git 2.38+（本机实测 2.55 可用）；**前提**是上次同步的那个上游提交对象仍在本机
  —— 浅拉会保留边界提交，因此第二次同步起方能拿到 base
- 第 3 步写入的文件里带冲突标记的必须**逐个手工解决**，解决完必须确认全文再无 `<<<<<<<` 标记
- 实测（2026-10-01 同步 1.2.10）：上游 98 个文件（23 新增 / 75 修改）对本仓库自有改动 20 个文件，
  重叠 9 个，其中只有 4 个需要人工决策（`README.md` / `README_en.md` / `scripts/build-mac-dmg.sh` /
  `scripts/daemon.js`），另 5 个由 git 自动合并成功
- 实测（2026-10-01 同步 1.2.11）：上游 8 个文件（0 新增 / 8 修改）对本仓库自有改动 20 个文件，
  重叠 3 个（`scripts/daemon.js` / `scripts/inject.js` / `test/i18n-coverage.test.js`）。
  `test/i18n-coverage.test.js` 由 git 自动合并成功；另 2 个需人工决策 —— `scripts/daemon.js` 的版本号
  冲突取本 fork 线并递增（`1.2.195` → `1.2.196`，上游的 `1.2.11` 注释块原样保留），
  `scripts/inject.js` 的会话行渲染为「本 fork 共享徽标 + 上游行内同步按钮」两段叠加
- 实测（2026-10-12 同步 1.2.12）：上游 47 个文件（7 新增 / 40 修改）；本仓库自上次同步提交 `d7fd3fd`
  起自有改动 6 个文件（`scripts/daemon.js` / `scripts/inject.js` / `scripts/lib.js` / `FORK.md` /
  `test/account-name-filter.test.js` / `test/account-switch-order.test.js`）。三方合并产生 3 个冲突
  （`scripts/build-mac-dmg.sh` / `scripts/daemon.js` / `scripts/inject.js`），`scripts/lib.js` 由 git
  自动合并成功。三个冲突逐个手工解决：`build-mac-dmg.sh` 取上游新版再补回本 fork 的两处
  `session-share.js` 条目；`daemon.js` 版本号取本 fork 线递增（`1.2.199` → `1.2.200`，上游 1.2.12 的
  注释块原样保留）；`inject.js` 两处「双方各自新增」全部保留
- 实测（2026-10-16 同步 1.2.15）：上游 14 个文件（2 新增 / 11 修改 / 1 删除）；本仓库自上次同步提交 `ccd4fb2`
  起自有改动 22 个文件。三方合并产生 **1 个冲突文件**（`scripts/daemon.js`，含 2 处冲突块），
  `scripts/inject.js` 与 `test/update-layout.test.js` 由 git 自动合并成功。两处冲突逐个手工解决：
  版本号取本 fork 线递增（`1.2.201` → `1.2.202`，上游 `1.2.40`~`1.2.46` 注释块原样保留）；
  `switchAccountForProfile` 的非原生分支把上游 persona 共享回滚与本 fork 的 `noteAccountSwitch` 叠加保留。
  **上游删除的文件 `安装失败自主解决提示词.txt` 有意不删**（本 fork 的 Windows 测试与修复代理流程依赖它）——
  因此收尾校验 `git diff upstream-github/1.2.15 --stat` 的结果为「本 fork 自有改动 22 个文件 + 该文件」共 23 个
- **注意**：`git merge-tree` 需要上游侧仍保留 base 提交对象。浅拉会把边界提交写进 `.git/shallow`，
  因此 `7848b2c` 在第二次同步时仍可用作 base；若换了机器或清理过对象库，需重新浅拉上次同步的那个提交
- 实测（2026-10-20 同步 1.2.17）：上游 45 个文件（11 新增 / 34 修改 / 0 删除）；本仓库自上次同步提交 `82bcd50`
  起自有改动 8 个文件，重叠 4 个。三方合并产生 **6 个冲突文件**（`README.md` / `README_en.md` /
  `scripts/build-mac-dmg.sh` / `scripts/daemon.js` 2 处 / `scripts/inject.js` 4 处 / `scripts/profiles.js` 2 处），
  `scripts/lib.js` 与 `test/update-layout.test.js` 由 git 自动合并成功。版本号取本 fork 线递增
  （`1.2.205` → `1.2.206`）。**上游新增的 5 个 daemon 顶层模块必须补进 `build-mac-dmg.sh` 清单**，
  同时本 fork 的 `codebuddy-composer.js` / `session-share.js` 不能被上游清单冲掉。
  收尾校验 `git diff upstream-github/main --stat` 应等于「本 fork 自有改动文件集」
- 实测（2026-10-24 同步 1.2.18）：上游 20 个文件（2 新增 / 18 修改 / 0 删除）；本仓库自上次同步提交 `c185795`
  起自有改动 28 个文件，与上游重叠 2 个（`scripts/daemon.js` / `scripts/inject.js`）。三方合并产生 **2 个冲突文件**
  （`scripts/daemon.js` 版本块 1 处 / `scripts/inject.js` `sessionsState` 重置 1 处），`scripts/lib.js` 与
  `test/update-layout.test.js` 自动合并成功。版本号取本 fork 线递增（`1.2.206` → `1.2.207`）。
  单测 1474 例 / 26 失败，失败集是上游原始代码失败集（27 例）的**真子集**（本 fork 少 1 例：上次修的
  `workbuddy-target.js` 的 `path.posix` 让 `macOS target configuration accepts non-exe process names` 转绿）
- ⚠️ **GitHub 直连不可用时（`github.com` 连接被重置，但 `api.github.com` / `codeload.github.com` 可用）的同步手法**：
  ① `curl https://api.github.com/repos/babygoton/WorkDaddy/branches` 看分支尖端，`.../commits/<branch>` 比对
  `commit.tree.sha` 确认 release 分支与 main 一致；② `.../compare/<base>...<head>` 拿增量文件清单；
  ③ `curl -o x.tar.gz https://codeload.github.com/babygoton/WorkDaddy/tar.gz/<sha>` 下载快照
  （**codeload 不支持 Range 续传**，`-C -` 会报 `HTTP server does not seem to support byte ranges`，
  只能加大 `--max-time` 重下；6.4MB 约需 3.5 分钟）；④ 用独立 index 把快照写成 commit 对象：
  `cd <快照目录> && GIT_DIR=<repo>/.git GIT_WORK_TREE=. GIT_INDEX_FILE=<tmp idx> git add -A -- .` →
  `git write-tree` → `git commit-tree`；⑤ **Windows 解包会丢可执行位**，7 个 `scripts/*-linux.sh` 会被记成
  `100755 → 100644` 的假改动，用 `git update-index --add --cacheinfo 100755,<base blob>,<path>` 逐个改回；
  ⑥ **校验手法**：重建出的 tree sha 必须与 GitHub API 报的 `commit.tree.sha` 完全一致（本次两边都是
  `2dc13626`），一致即证明快照无损，之后再用 `git merge-tree --merge-base=<上次水位>` 做三方合并
- **收尾校验**：`git diff upstream/main --stat` 的产物**应当恰好等于本仓库自有改动的文件集**
  —— 多出文件说明同步取多了，缺少文件说明上游内容没取全

### 同步水位

每次同步后请更新下表，记录"本仓库已跟进到上游的哪个提交"：

| 同步日期 | 上游提交（GitHub SHA） | 上游提交说明 | 本仓库对应提交 |
| --- | --- | --- | --- |
| 2026-09-27 | `06f2af4e87993a182e56a41cfb25eddefcdeb46c` | `Merge 1.2.7 into main` | `81838cfa0bd01a12c9f98c5a309fbd9bb2241ede`（基线） |
| 2026-09-27 | `d4cbe2265dd3201164543ab71e7b811320b88cd6` | `feat: consolidate 1.2.8 theme, account and session updates` | 见本次同步提交（浅拉快照方式，见下） |
| 2026-10-01 | `7848b2cc1414a346c1edeeba13bfb7b95107b7e5` | `feat: consolidate WorkDaddy 1.2.10` | 见本次同步提交（浅拉 + 三方合并方式，见上） |
| 2026-10-01 | `e1691e001ab2abe44767f54f907e36bf9b69d070` | `merge: release 1.2.11` | 见本次同步提交（浅拉 + 三方合并方式，见上） |
| 2026-10-12 | `925e77f250c96331bf2945e6ca980ea229383085` | `fix: align macOS DMG app icons`（1.2.12 分支尖端；上游 main `dcf30ac` 的内容与之完全一致） | 见本次同步提交（浅拉 + 三方合并方式，见上） |
| 2026-10-14 | `7eabd9c387df1e6aed2d7885d3d85680967eca08` | 1.2.13 + 1.2.14 分支尖端（`pause persona copy during account switching`；含 1.2.13 的 `0723194`） | 见本次同步提交（浅拉 + 三方合并方式，见上） |
| 2026-10-16 | `3c6814413644ed427b7767d986372a55cbadad6a` | `fix: 完善失效卷会话处理与 Linux 打包兼容性`（1.2.15 分支尖端） | 见本次同步提交（浅拉 + 三方合并方式，见上） |
| 2026-10-20 | `da94c62b7971d814a6cbce513c6ec0fd4156c682` | `release: merge 1.2.17 changes`（`1.2.17` 分支尖端与 main 完全一致，上游 daemon `1.2.64`） | 见本次同步提交（浅拉 + 三方合并方式，见上） |
| 2026-10-24 | `2fd29e4802981d81424276dbc1bcda6cbac6bb06` | `release: merge 1.2.18 changes`（`1.2.18` 分支尖端 `d1c2e08d` 与 main 的 tree 完全一致 = `2dc13626`，上游 daemon `1.2.68`） | 见本次同步提交（codeload 快照 + 三方合并方式，见上） |
| 2026-11-15 | `scripts/cdp-targets.js`、`scripts/daemon.js`、`scripts/inject.js`、`scripts/lib.js`、`scripts/build-mac-dmg.sh`、`scripts/client-temp.js`(新)、`scripts/session-pin-sync.js`(新)、`scripts/wallpaper-video.js`(新)、`test/cdp-custom-target.test.js`、`test/session-delete-confinement.test.js`、`test/codebuddy-composer.test.js`、`test/session-cross-account.test.js` | **同步上游 1.2.22**（跨 1.2.21，上游 `main` `fb9f8dbc` → `9b9bad5f`，daemon 1.2.84），同步水位 1.2.20 → **1.2.22**。上游 51 文件（+3267/−412），新增 3 个模块：`wallpaper-video.js`（MP4/WebM 视频壁纸，与图片壁纸共用蒙版）、`session-pin-sync.js`（官方会话置顶跨账号保持）、`client-temp.js`（Windows 旧客户端临时目录清理，**仅在已验证冷启动前**执行）。按第 5 节流程做：`git stash create` 快照 → `git merge-tree --merge-base=fb9f8dbc` → 合并树 `e74d8e83`，**5 个冲突文件**（build-mac-dmg / daemon(3) / inject(1) / lib(1) / session-delete-confinement(2)）全部手工解决。**两处必须跟着改的口径**：① `cdp-targets.js` 删掉 `APP_CN_WIN`（`/WorkBuddy/resources/app.asar`）强信号 —— 上游理由「AI 版可能就装在通用 WorkBuddy 目录，路径无法区分 CN/AI」，隔离改由「profile 已绑定独立 CDP 端口」保证；本 fork 的 `test/cdp-custom-target.test.js` 原断言「AI profile 必须拒绝国内版页面」与上游新语义冲突，已按新语义改写为「已绑定 profile 时按标题兜底认领」，并**新增**一条「未绑定 profile 时禁止裸标题认领兄弟客户端」守住隔离红线（harness 补 `cdpPortCandidates`；⚠️ `isTargetForProfile` 读的是**真实** `process.env`，vm 里传的 process 对它无效，测试必须显式设置/还原 `WBSWITCH_PROFILE`，且 `withBoundProfile` 不能 `return run()` 直接返回 promise —— `finally` 会在 settle 前就跑）。② 会话删除改「目标排除」语义（#511）：`lib.js` 新增 `recordSessionDeletion` / `isAutoCopyTargetExcluded`（本地删除只是目的地排除，**不再当作擦除兄弟副本的许可**），与本 fork 的 `removeAutoCopySessions`（批量摘除）**并存**，两者互不覆盖。`build-mac-dmg.sh` 清单以上游为底补回本 fork 4 个自有模块（codebuddy-composer / automation-share / session-share / auto-rotate）。本 fork 全部自有能力验证在位：跨账号共享、快捷短语（`quickPhrases:true`）、自动轮换（三类限流 6004/6000/hourly）、会话状态卡死复位、营销卡片屏蔽（`hidePromoCards`/`wb-slot` 扫描）、屏蔽版本更新。全量测试 1680 例 / 1656 pass / 24 fail / 10 skipped，24 个失败全部是已知平台性/环境性（symlink EPERM、Windows 启动权限、Linux/macOS 路径、真实数据目录污染），无新增回归。`DAEMON_VERSION` `1.2.238` → **`1.2.239`**、`DAEMON_BUILD_ID` 改为 `release-1.2.239-20261115-sync-upstream-1.2.22`，两处版本守卫测试同步更新 |
| 2026-11-17 | `scripts/automation-discovery.js`、`scripts/daemon.js`、`README.md`、`README_en.md`、`README_ja.md`、`test/automation-discovery.test.js`、`test/codebuddy-composer.test.js`、`test/session-cross-account.test.js` | **继续跟进上游 main 尖端 `a633c678`**（1.2.22 之后未发版的 3 个提交，最新 Release 仍是 1.2.22，故同步水位保持 **1.2.22**）。上游 5 文件（+32/−4）：`automation-discovery.js` 的 Gitee 发现搜索把关键词改为 `marker.toLowerCase()` —— Gitee 建索引时会把 description 里的驼峰标记折叠分词，驼峰原词反而查不全，小写可同时命中折叠后的新索引与保留原词的老索引（PR #541）；README 三语言去掉赞助价格、邮箱改联系链接。按第 5 节流程：`git stash create`（`791dad75`）→ `git merge-tree --merge-base=9b9bad5f` → 合并树 `0af307c1`，**零冲突**（本次上游改动与本 fork 无交集，`git diff stash 合并树` 精确等于上游 5 文件）。全量测试 1681 例 / 1657 pass / 24 fail / 10 skipped，24 个失败与 1.2.239 基线**完全一致**（平台性/环境性），无新增回归。`DAEMON_VERSION` `1.2.239` → **`1.2.240`**、`DAEMON_BUILD_ID` 改为 `release-1.2.240-20261117-sync-upstream-main`，两处版本守卫测试同步更新 |
| 2026-11-17 | `scripts/space-repair.js`(新)、`scripts/daemon.js`、`scripts/build-mac-dmg.sh`、`test/space-repair.test.js`(新)、`test/codebuddy-composer.test.js`、`test/session-cross-account.test.js` | **切号后自动补齐「分组」（spaces）**。背景：WorkBuddy 5.11.4 把「新建任务 → 选择分组」的数据源换成 `spaces` 表，但跨版本升级（5.8.4 → 5.11.4）后播种失效 —— `migration_meta` 里 `spaces_seeded_v2:<uid>=1` 而 `spaces` 0 行，且 `wb:spaces:list` 按 `user_id` **严格相等**过滤（不像会话有 `user_id=''` 共享语义），所以每个账号要各自一份，切号后必然又空。新增 `scripts/space-repair.js`：只在**当前账号活跃分组为 0** 时补齐，按「全部未删除本地会话的 cwd」取目录（规范化去重掉 `H:/a` 与 `H:` 变体、排除时间戳与 `automation-*` 系统目录，与客户端 `isSystemGenerated*Workdir` 同口径），插入行带 `source_kind='wbs-auto'` 便于回滚；**已有分组一律跳过，不删不改**。三个实测坑：① `spaces.device_id` 必须等于 `~/.workbuddy/device-id`（不是 `.workbuddy-ai`，客户端 `resolveStableHostDeviceId` 写死读这里），填占位值时 `wb:spaces:list` 返回空；② `spaces.deleted_at` 用 **-1 表示未删除**，与 `sessions` 表相反；③ 同一目录存在斜杠变体，必须规范化去重否则下拉出现「noval」和「noval (2)」。接入点：`/api/switch` 路由在 `reloadWorkBuddyPage()` **之前**调用（刷新后 renderer 才读列表），整段带 `typeof` 守卫（该路由会被源码片段沙箱单独执行），响应新增 `spaceRepair: { enabled, ok, created, skipped, reason }`。开关 `space-repair.json` 的 `enabled`（默认开）。新增 18 例测试（去重/系统目录/device_id/deleted_at/已有则跳过/无 device-id/无表/关闭开关/单行失败不影响其余 + 4 条 daemon 接入源码断言）。`DAEMON_VERSION` `1.2.240` → **`1.2.241`**、`DAEMON_BUILD_ID` 改为 `release-1.2.241-20261117-auto-repair-spaces` |
| 2026-11-17 | `scripts/update-block.js`(新)、`scripts/daemon.js`、`scripts/inject.js`、`scripts/build-mac-dmg.sh`、`test/update-block.test.js`、`test/codebuddy-composer.test.js`、`test/session-cross-account.test.js` | **修「屏蔽自动更新」不生效**。用户启用了开关却仍被自动更新（AI 版 11-16 从 5.8.4 被换成 5.11.4），客户端日志给出铁证：`[early-silent-startup-update] enabled=true source=hardcoded-fallback` + `ready update restored before window, quitting to install version=5.11.4`。**真因三层都不对**：① 静默安装由客户端启动流程 `tryEarlySilentStartupUpdate` 执行，读 `<dataRoot>/app/app-config.json` 的 `startupForceAutoUpdate`（**字段缺省落到 hardcoded-fallback=true**），完全不经过 renderer；② renderer 的 `window.fetch` 补丁拦不到主进程的 `electron.net.fetch(/v2/update)`；③ CSS 只能隐藏入口，拦不住已发生的下载与安装。**修法**：新增 `scripts/update-block.js`，把客户端自己的 `startupForceAutoUpdate` 显式写成 `false`（只改这一个键、其余原样保留、原子写），daemon 启动时（`syncUpdateBlockOnStartup`）与开关切换时（`POST /api/update-block`）各同步一次；注入层再包 `window.wb.invoke` 拦掉 `update:check` / `update:download` / `update:quitAndInstall` / `update:archMismatch*`。⚠️ 三个坑：① **语义相反** —— 我们的 `enabled` 是「屏蔽更新」，客户端字段是「启用自动更新」，写入必须取反（写反过一次，被测试抓住）；② **`window.wb` 在注入 early 阶段还没挂载**，只装一次永远装不上 → 改为 500ms 重试最多 40 次；③ 面板文案同步改掉「主进程静默检查不受影响」，改为「关闭客户端的静默自动安装…客户端重启后生效」。实测：`app-config.json` 只新增 `startupForceAutoUpdate:false`，其余 4 键（含 429 字符的 customPrompt）值一个没变；reload 后 `invokePatched=true`、`update:check` 返回 `{ok:true}` 且耗时 0ms（未发网络请求）。新增 12 例测试（保留原有 14 例，共 26 例）。`DAEMON_VERSION` `1.2.241` → **`1.2.242`**、`DAEMON_BUILD_ID` 改为 `release-1.2.242-20261117-fix-update-block` |
| 2026-11-17 | `scripts/space-repair.js`、`scripts/daemon.js`、`test/space-repair.test.js`、`test/codebuddy-composer.test.js`、`test/session-cross-account.test.js` | **修 1.2.242 的遗漏：分组下全是「暂无任务」**。1.2.242 只插了 `spaces` 行，**没有回填 `sessions.space_id`** —— 客户端靠这个字段决定「某分组下有哪些任务」，所以 40 个分组全部显示「暂无任务」（用户截图反馈）。新增 `backfill(uid)`：按 `cwd` 规范化路径匹配到该账号的活跃 space（同路径多个时取 `created_at` 最早，与客户端 `pickDeterministicActiveSpace` 一致），只 `UPDATE sessions SET space_id = ? WHERE id = ? AND space_id IS NULL`（不碰 `user_id` 等任何其它列，带 `IS NULL` 守卫不覆盖已有归属）。`repair()` 的两条返回路径（新建补齐 / 已有分组）都会回填，因此「已有分组但没关联」的历史状态也能修好；返回值新增 `backfilled`。⚠️ **`includeShared` 默认 true**：本机 439 条会话是 `user_id=''` 的共享会话，按客户端「只回填自己账号」的规则只能填 6 条，分组下依旧几乎空；因此默认把共享会话一并挂到当前账号的 space（一条会话只能指向一个 space，共享会话归属于**最后回填的账号**）。实测：`backfilled=409`（6 自有 + 403 共享），40 个分组里 **38 个有会话**（DBProxy 76、WSQLAssist 69、noval 55、workdaddy 46、DB 21…），剩余 166 条会话的 cwd 不在 40 个目录内。新增 5 例测试（共 24 例）。`DAEMON_VERSION` `1.2.242` → **`1.2.243`**、`DAEMON_BUILD_ID` 改为 `release-1.2.243-20261117-space-backfill` |
| 2026-11-17 | `scripts/space-repair.js`、`scripts/daemon.js`、`test/space-repair.test.js`、`test/codebuddy-composer.test.js`、`test/session-cross-account.test.js` | **补 1.2.243 的漏洞：共享会话被别的账号占住**。用户反馈「优化数据外联提示词文档」不在分组下 —— 查出来它的 `space_id` 指向 **另一个账号** 的同路径 space（先回填的账号把它占住了），而 1.2.243 的回填只处理 `space_id IS NULL`，这类被跳过。修法：会话筛选条件改为 `space_id IS NULL OR NOT EXISTS (SELECT 1 FROM spaces p WHERE p.id = sessions.space_id AND p.user_id = 本账号)`，UPDATE 时带原值做乐观并发保护（`AND space_id = <原值>`），只改 `space_id` 不碰 `user_id`。同时 `repair()` 不再「已有分组就整段跳过」，改为**先补建缺失目录、再回填**（`collectWorkdirs` 加 `onlyUngrouped` 参数，默认取全部正常目录），因此切号到新账号或出现新目录时也能自动补；返回 `reason` 扩展为 `repaired` / `backfilled` / `up-to-date`。**审计结果**（当前账号 450 条可见会话）：410 条已正确归组、40 条按用户要求排除（时间戳目录 / `automation-*` / 空 cwd）、0 个缺分组、0 个错位。用户明确要求：**时间戳目录（`2026-11-17-15-07-24` 这类）不建分组**，其余正常目录的会话都要归到正确分组。新增 1 例测试（共 25 例，含「纠正指向别的账号」专项）。`DAEMON_VERSION` `1.2.243` → **`1.2.244`**、`DAEMON_BUILD_ID` 改为 `release-1.2.244-20261117-space-cross-account-fix` |
| 2026-11-26 | `scripts/daemon.js`、`scripts/inject.js`、`scripts/growth-active.js`、`scripts/growth-daily.js`、`test/sidebar-groups.test.js`(新)、`test/streak-reward-claim.test.js`(新) | **同步上游 1.2.23**（上游 `main` `a633c678` → `657b586c`，6 个提交，daemon `1.2.88`），同步水位 1.2.22 → **1.2.23**。上游 6 文件（4 修改 / 2 新增）：`growth-active.js` 新增「连签奖励在面板内直接领取」、`growth-daily.js` 小改、`inject.js` 侧栏分组管理重构（+980 行）、`daemon.js` 配套路由（+81 行），并新增 `test/sidebar-groups.test.js` 与 `test/streak-reward-claim.test.js`。**本次 GitHub 直连 git 传输不可用**（`github.com:443` 连接被重置，`api.github.com` / `codeload.github.com` 正常），按第 5 节「直连不可用」手法同步：`codeload` 快照 → 独立 index 重建 commit（tree 与 API 报的 `297b9e60` **完全一致**；7 个 `scripts/*-linux.sh` 的可执行位需按文档用 `update-index --cacheinfo 100755` 修正）→ `git merge-tree --merge-base=a633c678` 三方合并（合并树 `96d0aaab`）。**2 个冲突文件**全部手工解决：`daemon.js` 版本注释块（上游 `1.2.85` 注释并入本 fork 注释块之前，版本号取本 fork 线 `1.2.244` → `1.2.245`）、`inject.js` 的 `state` 对象（本 fork 的 `accountFilter` 与上游的 `streakClaiming` 并存）。`UPSTREAM_BASE_VERSION` `1.2.22` → **`1.2.23`**，`inject.js` 的 `#wbs-about-upstream-ver` 占位值同步为 `v1.2.23`。`DAEMON_VERSION` `1.2.244` → **`1.2.245`**、`DAEMON_BUILD_ID` 改为 `release-1.2.245-20261126-sync-upstream-1.2.23`，两处版本守卫测试（`codebuddy-composer` / `session-cross-account`）同步更新。全量测试 **1798 例 / 1762 pass / 26 fail / 10 skipped**，与同步前基线（`ce78aa7`，1764 例 / 1728 pass / 26 fail / 10 skipped）**失败集合逐个同名完全一致**（平台性/环境性），无新增回归；上游新增 34 例单独跑全通过 |

> ⚠️ `scripts/daemon.js` 的 `const UPSTREAM_BASE_VERSION` 就是「本仓库已跟进到的上游版本」，它同时是**面板版本提示的判定基准**：
> 上游 Release 高于它 → 「关于」页提示「官方已发布 vX，本项目当前基于 vY」（只提示，不提供执行更新入口）。
> 因此每次同步上游后必须同步更新该常量（以及 `scripts/inject.js` 里 `#wbs-about-upstream-ver` 的占位值，守卫会拦两处不一致），提示随即消失。

> 上游自 1.2.8 起 `release/` 目录只剩 `WorkDaddy.ico`，安装包已由上游自行删除，因此后续增量同步不会再引入大文件。

### 与基线对比

```bash
git log --oneline 81838cf..HEAD     # 本仓库相对基线的提交
git diff --stat 81838cf..HEAD       # 本仓库相对基线的改动范围
```

### ⚠️ 本机的 `upstream` 跟踪引用已被重写

`git filter-repo` 会**重写全部引用，包括 `refs/remotes/upstream/*` 与 tag**。因此在**首次从上游 fetch 之前**，本机 `upstream/main` 与各 tag 指向的是**重写后的提交**，并非上游真实值（例：`upstream/main` 曾为 `81838cf`，tag `1.2.7` 曾为 `81838cf`）。

**fetch 之后这些引用会被纠正为真实值**，届时才会暴露"与上游无共同祖先"这一事实。不要在此之前用 `git merge-base main upstream/main` 判断能否合并 —— 那会得到"有共同祖先"的假象（它返回的其实是重写后的本仓库提交）。

### 远端配置

| 远端 | 地址 | 用途 |
| --- | --- | --- |
| `origin` | <https://gitee.com/harrydeep/wwork-daddy> | 本仓库发布源 |
| `upstream` | <https://gitee.com/babygoton/WorkDaddy> | ⚠️ Gitee 镜像，**内容停在 2026-09-14**（`main` = `a0cdb0a`，内部版本 `1.2.42`），且 `1.2.8`～`1.2.12` 五个 tag **全部错指向同一个旧提交**；向它 fetch 得不到比本仓库更新的内容 |
| `upstream-github` | <https://github.com/babygoton/WorkDaddy> | ✅ 上游唯一真实来源，同步一律用它 |

同步时的取用方式（按分支而不按 tag，tag 可能被镜像方改指）：

```bash
git fetch upstream-github refs/heads/1.2.12:refs/remotes/upstream-github/1.2.12
# 第 5 节的示例命令里把 upstream/main 换成 upstream-github/<目标分支>，base 仍取上次同步的上游 SHA
```

> 若 Gitee 镜像同步恢复（分支/ tag 指向与 GitHub 一致），可再改用 `upstream`；在它恢复之前不要把 `upstream` 当作同步源。

---

## 6. 许可与署名

- 本仓库沿用上游的 **GNU Affero General Public License v3.0 or later（AGPL-3.0-or-later）**，见仓库根目录 `LICENSE`。
- 上游 `LICENSE` 文件为**声明式**版本（未内嵌完整许可正文，仅给出 <https://www.gnu.org/licenses/agpl-3.0.txt> 链接）；本仓库**原样保留**该文件，未作改动。
- 上游版权归原作者（`Copyright (C) 2024-2026 WorkDaddy Contributors`）所有；本仓库修改部分的版权归本仓库维护者所有。
- 依据 AGPL-3.0，本仓库作为衍生作品继续以 AGPL-3.0-or-later 分发，并保留上游的版权声明与许可声明。
- 若需分发本仓库的修改版本（含任何打包产物），须同时满足 AGPL-3.0 的相应义务，包括向接收者提供完整对应源码。

### 商标与免责

- WorkBuddy 及其商标、官方资源归其权利人所有；本仓库与 WorkBuddy 官方、与上游 WorkDaddy 作者均**无隶属关系**。
- 本仓库按"现状"提供，不附带任何明示或暗示的担保。
