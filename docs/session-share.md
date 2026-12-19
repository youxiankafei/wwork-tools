# 跨账号会话共享

「账号间会话迁移」是**复制**：每个账号各拿一份副本，各自往下聊，互不影响。代价是正文在磁盘上线性增长，而且「接龙」时得反复同步。

本功能提供另一种语义 —— **共享**：一条会话只有**一份**正文，**所有账号同时都能看到它**，任何一个账号继续聊，其他账号看到的就是同一份最新历史。

两者不是替代关系，是并列的两种用法（见「共享 vs 复制」）。

## 怎么用

1. 打开面板 **会话** 页，勾选一条或多条会话。
2. 点批量栏的 **共享**。弹窗会提示「将刷新 WorkBuddy 窗口」，确认后：
   - 所选会话立刻对全部账号可见；
   - WorkBuddy 页面自动刷新，侧栏随即出现这些会话。
3. 已共享的会话在列表里带 **已共享** 标记。再次勾选它，批量栏的按钮变成 **取消共享**，点一下即还原归属。
4. 想批量处理时，点 **共享设置**：
   - **所有会话共享** —— 开关式，所有账号的本地会话都共享，之后新增的也自动纳入；
   - **当前工作区共享** —— 只共享某一个工作目录下的会话。

> 共享是**可逆**的：取消共享会把会话归还给共享前记录的归属账号（见「归属只认显式记录」）。

## 机制

### 客户端读取通道：`user_id = ''`

WorkBuddy 的本地会话列表不是「按当前账号过滤」，而是：

```sql
SELECT <列> FROM sessions
WHERE transport = 'local' AND deleted_at IS NULL
  AND (user_id = ? OR user_id = '')
ORDER BY COALESCE(last_activity_at, created_at) DESC, id ASC
```

`(user_id = ? OR user_id = '')` 这一句就是共享通道 —— **归属为空的本地会话，对任何账号都可见**。详情读取（`getVisibleRow`）、软删、未读、归档这几条路径用的是同一个判据，因此共享会话不只是「列表里看得到」，也能正常打开、改名、删除。

> 取证位置：`app.asar` → `/main/handlers.js` 的 `LocalConversationsImpl`。国内版 `WorkBuddy.exe` 与国际版 `WorkBuddyAI.exe`（均为 5.6.2.0）各有 8 处该判据，**两端机制相同，因此本功能对两个 profile 是同一份实现**。
>
> 注意 `transport = 'cloud'` 的行走的是**严格** `user_id = ?`（`/main/conversations.js` 的 `CloudConversationsImpl`）。云会话由服务端驱动，**不参与共享**，接口会直接拒绝。

### 正文层：本来就没有账号维度

会话正文落在**按 profile 隔离**的数据根下，与账号无关：

```
<profile dataRoot>/projects/<工作区slug>/<会话id>.jsonl
<profile dataRoot>/projects/<工作区slug>/<会话id>/
<profile dataRoot>/workspace/sessions/<会话id>/
<profile dataRoot>/tasks/<会话id>/
<profile dataRoot>/file-history/<会话id>/
<profile dataRoot>/artifact-index/<会话id>.json
```

国内版数据根是 `~/.workbuddy`，国际版是 `~/.workbuddy-ai`。**账号之间共用同一份正文目录** —— 这正是共享能成立的前提，也是它比 cbhelper 那类「按 uid 隔离正文」的客户端简单的地方：**共享不需要做任何目录联接**，只需要改索引行的归属。

### CodeBuddy（CodeDaddy）的正文层：按账号隔离，必须跟着账号搬

CodeDaddy 不是 Electron 单体应用，它的存储和 WorkBuddy 完全不同，**不能照搬上面那套**：

| 层 | CodeBuddy 的实际情况 |
| --- | --- |
| 元数据 | 主进程 `_sessions` Map，持久化在 `%APPDATA%/CodeBuddy CN/codebuddy-sessions.vscdb` 的 `ItemTable`（`session:<id>` → JSON） |
| 列表判据 | `getSessions({userId})` 过滤 `l.deletedAt===void 0 && (l.userId===s || !l.userId)` —— **空归属同样对所有账号可见**，与 WorkBuddy 同构 |
| 正文 | `%LOCALAPPDATA%/CodeBuddyExtension/Data/<uid>/CodeBuddyIDE/<uid>/history/<md5(cwd)>/<会话id>/`（`index.json` + `messages/*.json`） |
| 打开会话 | `HistoryStorage.initialize(workspace, uid)`，`uid` 是**当前登录账号**；空 uid 直接被拒（源码注释原文 *"Cannot initialize with empty uid, this would create incorrect history path"*） |

两层的判据不一致，就产生了一个 WorkBuddy 上不存在的缺口：

> 把 `user_id` 置空 → 会话在**所有账号**的列表里都出现；
> 但正文还留在**原账号**目录里 → 当前账号点开时按自己的 uid 拼路径，找不到文件 → **空会话**；一回复就写成一条新会话。

所以 CodeBuddy 的共享是**两步**，不是一步：

1. **元数据**：`user_id` 置空（和 WorkBuddy 一样，客户端判据支持空归属）；
2. **正文就位**：把正文目录（连同工作区 `index.json` 里的条目）搬到**当前账号**目录下。

`reconcileShareBodies()` 负责第 2 步，三个挂点：`/api/switch` 成功后、`scheduleShareReload()` 内（**排在窗口刷新之前**）、daemon 启动 8 秒后；另有 `POST /api/sessions/share-bodies` 供面板在会话页加载时并行触发。

搬动是一份正文的**物理移动**（`rename`），不是复制 —— 同一时刻只有一个账号持有正文，这正是「轮流用同一份」的语义：切到哪个账号，正文就跟到哪个账号。

因此 `meta.share.items` 里多一项 **`bodyUid`**（正文当前所在账号）：

- 共享那一刻记为 `ownerUid`（正文就在原归属账号下）；
- 每次搬完由 `recordShareBody` 单独更新，归属与共享时间一字不动；
- 取消共享时 `codebuddy-files.commit` 用它把正文搬回 `ownerUid`（`withShareBodyUids` 在 `writeChanges` 里补上，判据是「`before.userId` 为空 = 该行已共享」）；
- 旧数据没有 `bodyUid`（历史遗留的空归属会话）时，按 `bodyUid → ownerUid → 所有账号目录` 的顺序探测，前两个是常数时间，只有完全没有记录的才会退化成目录扫描。

**失败一律 fail closed**：搬不动（目标已有同名会话、文件被占用、找不到正文）就记 `blocked` 并报告，**绝不**在元数据层面假装成功 —— 那会让用户以为共享好了，点开还是空会话。

> CodeBuddy 的会话列表由主进程广播驱动（`writeSessions` 已 `notifyAgentManager` + `broadcastV2`），所以共享后**不整页刷新** —— 刷新只会打断用户正在进行的对话。

### 共享是稳定的（与 cbhelper 的关键差异）

cbhelper 面对的是「写库即固化」的客户端：任一端 upsert 都会把 `userId` 重新写回当前账号，所以必须配套「切换时重放」。

WorkBuddy 不是这样：

- 客户端**没有任何 `UPDATE sessions SET user_id = …`**（全量检索为 0 命中）；
- 唯一的写入点是建会话时的 `INSERT INTO sessions (…, user_id, …)`；
- 云侧的 `CLOUD_CONVERSATION_UPSERT_SQL` 带 `WHERE sessions.transport = 'cloud'` 守卫，**碰不到本地行**。

因此 `user_id = ''` 一旦写入就**不会自愈回某个账号**，无需重放。这也解释了客户端源码里那句注释：*「本地任务只允许当前用户读取；迁移遗留空 userId 也归当前用户可见」* —— 空归属是官方已知且长期容忍的状态。

### 生效时机：WorkBuddy 要刷新页面，CodeBuddy 不用

daemon 直接改的是 sqlite 文件，而会话列表是 WorkBuddy **主进程按需查询**的。渲染层的侧栏已经缓存了列表，不会因为库里多了一行就自己更新，所以写入后需要一次页面刷新。

本功能复用账号切换已有的那条路径（`Page.reload` + 重载后重新注入），改完自动刷新，**不需要重启客户端**。

CodeBuddy 例外：它的列表由主进程广播驱动（`writeSessions` 里已经 `notifyAgentManager` + `broadcastV2`），所以 `scheduleShareReload` 在 codebuddy profile 下**跳过 `reloadWorkBuddyPage`** —— 整页刷新只会打断用户正在进行的对话。正文搬家同样不需要刷新：客户端打开会话时才按需读文件。

## 共享 vs 复制

| 维度 | 共享 | 复制 / 同步 |
| --- | --- | --- |
| 物理副本 | **1 份正文** | N 份正文 |
| 磁盘增长 | 几乎为 0 | 线性增长 |
| 可见性 | 所有账号**同时**都能看到 | 各自看到自己的副本 |
| 继续对话 | 任何账号接着聊，其余账号看到同一份最新历史 | 各自独立演进，需要再同步才能合上 |
| 一方改名 / 改状态 | 另一方立刻看到（同一份数据） | 互不影响 |
| 一方删除 | **所有账号都看不到**（行被删） | 只影响自己 |
| 稳定性 | 稳定（客户端不写 `user_id`） | 稳定 |
| 幂等依据 | 行本身（`user_id = ''` 即已共享） | lineage 成员反查 |

一句话：**共享 = 轮流用同一份；复制 = 各用各的。**

## 三档规则

规则与现有的「自动同步」同构，只是作用对象从「复制」换成「共享」：

| 档位 | 存储键 | 命中条件 |
| --- | --- | --- |
| 单条 / 多条 | `sessionIds` | 会话 id 精确命中 |
| 工作区 | `workspaces` | `canonicalWorkspace(cwd)` 命中 |
| 全局 | `allSessions` | **所有账号**的本地会话（共享本身就是全局可见，按账号再切一刀没有意义） |

外加一份**显式排除表** `excluded`：用户手动取消共享的会话记在这里，**优先级高于任何规则**。否则开着「所有会话共享」时，取消共享会被下一轮对账立刻覆盖回去 —— 这是本设计里最容易做错的一处。

## 落库

### `meta.json` 新增段

```jsonc
"share": {
  "version": 1,
  "allSessions": false,
  "sessionIds": { "<会话id>": true },
  "workspaces": { "<canonical cwd>": true },
  "excluded": { "<会话id>": true },
  // 归属只认显式记录：共享时把原归属写下来，取消时才知道还给谁
  "items": {
    "<会话id>": { "ownerUid": "<共享前的归属账号>", "sharedAt": 1789812497329, "via": "session" }
  }
}
```

`items` 是**唯一**的归属依据。共享后行里的 `user_id` 已经变成空串，原始归属在数据库里**不再存在**，所以它必须在共享的那一刻就落盘。

### daemon 接口

| 接口 | 作用 |
| --- | --- |
| `POST /api/sessions/share` | `{ ids }` —— 共享所选会话 |
| `POST /api/sessions/unshare` | `{ ids }` —— 取消共享，归还归属 |
| `POST /api/sessions/share-rules` | `{ kind: 'all'\|'workspace'\|'session', key?, enabled }` —— 改规则 |
| `POST /api/sessions/share-bodies` | 把共享会话的正文搬到当前账号（CodeBuddy 专用；WorkBuddy 恒为空操作） |
| `GET /api/sessions` | 列表改为包含共享行，并回传 `shared` 标记与 `share` 规则 |

写入只有一条语句：

```sql
UPDATE sessions SET user_id = '', updated_at = ?
WHERE id IN (…) AND transport = 'local' AND deleted_at IS NULL;
```

`transport = 'local'` 是**硬守卫**：云会话不参与共享，缺了它就会去动服务端驱动的行。

响应一律**逐项报数、不合并**（共享最容易出问题的正是「部分成功」），面板据此拼摘要：

| 字段 | 含义 |
| --- | --- |
| `shared` / `restored` | 本次真正置空 / 真正还原的行数 |
| `adopted` | 已共享但缺归属记录、本次按当前账号补记的条数 |
| `alreadyShared` / `notShared` | 本来就在目标状态的条数（幂等，不重复计数） |
| `missing` | 库里查不到的会话 id |
| `refusals` | 被拒绝的条目及原因（云会话 / 已删除 / 归属不可用） |
| `assumed` | 归属不可用、已兜底归还当前账号的条目（**必须显式报告**） |
| `blocked` | 对账时因归属不可用而未处理的条目 |
| `autoCopyRulesRemoved` | 本次摘除的自动复制规则条数 |
| `lineageCopies` | 另有几个同源副本在其他账号（只报告，不自动删） |
| `reloadScheduled` | 是否真的调度了一次 CDP 刷新 |

### 幂等

共享以**行状态**为准（`user_id = ''` 即已共享），不依赖额外的映射表：

- 重复共享 → `UPDATE` 命中 0 行，报「已共享」，不重复计数；
- 对账（工作区 / 全局规则）每次只处理「应共享但还不是空归属」与「已是空归属但不再命中规则」两个差集；
- 取消共享读 `items[id].ownerUid` 还原，还原后删掉 `items` 条目。

## 归属只认显式记录

这是从 cbhelper 的 P4 踩坑里直接继承的一条硬规矩：**绝不用「猜」的方式决定归属**。

- 不按「谁先建的」「时间最早的」「最新的备份」推断；
- 共享前归属为空（上一次共享没收尾、或历史遗留的空归属）时，**按当前账号记录**，并在结果里报告 `adopted`；
- 取消共享读 `items[id].ownerUid` 还原。

**归属不可用**（没有记录 / 归属账号已被删除）时分两种路径处理，刻意不一致：

| 路径 | 行为 | 理由 |
| --- | --- | --- |
| 用户显式点「取消共享」 | 归还给**当前账号**，并在响应里报告 `assumed`（含原因） | 会话永久停在「所有账号可见」且用户无法纠正，比归还给唯一在场、且可立即再迁移的当前账号更糟。**关键是必须报告，绝不静默** |
| 规则对账（自动） | 只记进 `blocked`，**不动归属** | 没有用户动作的批量路径不该擅自改归属 |

两条路径都**不会**把归属写到一个猜出来的账号上：兜底目标只有「当前登录账号」这一个候选，且一定伴随显式报告。

## 与自动复制的关系

共享与复制**互斥**：一条会话如果同时对 A、B 两个账号各有一份副本，再共享其中一份，B 的列表里就会同时出现「自己的副本」和「共享的那条」，出现重复项。

因此共享时：

1. 把该会话从自动复制规则里摘除（`removeAutoCopySessions`），**不再产生新副本**；
2. 若它本来就属于某个 lineage（已有 N 份物理副本），在响应里回传副本数，面板提示用户「另有 N 个同源副本在其他账号，可自行删除」。

第 2 步**不做自动清理** —— 删别的账号的会话是不可逆动作，交回用户决定。

两处都必须**整批一次算**，不能逐条来：

- **同源副本**：逐条调用会把同一条 lineage 的副本重复计入 —— 同一 lineage 的两条会话会各自把同一批副本算一遍，N 条同源会话能报出 N 倍的数字。现在把全部 id 一次交给 `collectLineageMembersForDelete`，再排除本次共享的那几条，得到的才是「其他账号的副本数」。
- **规则摘除**：逐条走 `removeAutoCopySession` 会把 `meta.json` 完整重写 N 次（每次都要读盘 + 解析一份可能很大的自动复制配置）。这条路径在「共享全部」开关与切换账号的对账里会被成百上千条地触发，而且跑在**切换账号的同步路径**上。`removeAutoCopySessions` 读一次、改完写一次，语义与逐条完全等价（有对拍测试）。

## 拒绝条件一览（fail closed）

| 情形 | 结果 |
| --- | --- |
| 会话 id 为空 / 含路径分隔符 / 超长 | 拒绝：无效的会话 ID |
| 会话不存在、已删除 | 拒绝：会话不存在或已删除（`missing` 单独回传） |
| 会话是云会话（`transport = 'cloud'`） | 拒绝：云会话不支持共享 |
| 账号正在切换 | 拒绝：账号正在切换，请稍后 |
| 会话归属为空且没有 `items` 记录（无法判断还给谁） | 共享：按当前账号补记归属；取消共享：归还当前账号并报告 `assumed` |
| 归属账号已被删除 | 取消共享时归还当前账号并报告 `assumed`；对账时只报告 `blocked` |
| 单次批量超过上限（100） | 拒绝：单次最多处理 100 个会话 ID |
| 客户端 CDP 不可达（刷新失败） | 落库成功，仅记日志；响应里的 `reloadScheduled` 仍为真，提示用户手动刷新 |

原则与分叉一致：**宁可让用户重试，也不静默挑一个归属或静默跳过一次写入。**

## 面板入口

- **会话页批量栏**：`共享` / `取消共享` 两个态同一个按钮位（与 `同步`、`删除` 并列）。
- **会话行**：已共享的会话显示 `已共享` 徽标。
- **共享设置**：`所有会话共享` 开关 + `当前工作区共享` 开关（对应当前筛选到的工作区）。
- 弹窗沿用现有 `.wbs-modal-mask` / `.wbs-modal` / `.wbs-modal-actions` 结构；确认文案里明确写「将刷新 WorkBuddy 窗口」。
- **结果摘要分三种口径**，因为三条路径改库的方向不同：
  - `share`：报 `已共享 / 原本已共享 / 补记归属 / 已停用自动同步规则 / 另有同源副本`；
  - `unshare`：报 `已取消共享 / 本来就没共享 / 归属不可用、已归还当前账号`；
  - `rules`（共享设置开关）：**双向**报 `已共享 N 个` 与 `已收回 N 个`。开关关闭时库里发生的是 `restored` 而不是 `shared`，只报 `shared` 会让「关掉开关、收回 5 个」在面板上看起来什么都没发生；两边都是 0 时也要给一句反馈，避免空 toast 让人以为按钮没反应。

## 验证

### 1.2.208 补充（CodeDaddy CN）

- `node --test`（排除 `session-sync.test.js`）：**1483 例 / 31 失败 / 9 跳过**。同套测试在 `HEAD`（`d2af63d`）的临时 worktree 上为 **1474 例 / 31 失败 / 9 跳过**，两边失败**名称集合逐条比对、差集为空**（新增 9 例全过）。
- 新增用例：`transport` 派生与 `DEFAULT 'local'`（含「插入时不带该列仍算 local」）、派生列不回写原生对象、共享只改元数据不搬正文、取消共享按 `bodyUid` 搬回、`locateBody` / `hasBody` / `accountDirs` / `moveBody`（含「目标已存在时拒绝覆盖且源不动」）、`recordShareBody` 与归属解耦、daemon 侧正文就位挂点与顺序守卫（含反向验证）。
- **真机只读预演**（本机 CodeBuddy CN，未写任何文件）：`codebuddy-sessions.vscdb` 里 205 条空归属会话，`locateBody` 全部定位到正文（205/205）；当前账号目录下缺正文的 **88 条** —— 与用户报告的「共享会话点开是空的、一回复就跑到新账号」完全吻合，确认修复方向正确。

### 已通过（1.2.207 及以前）

- `node --check`：`session-share.js`、`daemon.js`、`inject.js`、`lib.js`、新增与改动的测试文件全部通过；`bash -n scripts/build-mac-dmg.sh` 通过；`git diff --check` 干净。
- `node --test test/session-share.test.js`：**11 项全通过**。覆盖 id 校验（穿越 / 分隔符 / 超长 / 超批量）、`meta.share` 单段损坏的就地修复（不丢归属）、三档规则匹配、**显式排除优先于全局开关**、`planShare` 的四类分流、`planUnshare` 的归属还原与「归属不可用才兜底当前账号」、对账的双向差集与 `blocked`、归属记录不被空值抹掉、`describeShare` 只从行推导共享集合。
- `node --test test/session-share-db.test.js`：**23 项全通过**。daemon 的共享辅助区与**路由处理体**整段切出来，在真实 sqlite 库（真实 `sessions` 表结构）+ 真实 `lib.js` 的 `meta.json` 读写上跑：
  - 共享后 `user_id` 置空，**客户端判据** `(user_id = ? OR user_id = '')` 对 uA / uB / 一个从未出现过的 uid 都返回该会话；
  - 归属在置空之前落盘，重复共享不改写归属；
  - 云会话与已删除会话被拒绝，且它们的 `user_id` 一字未动；
  - 共享时摘除自动复制规则并回报已有同源副本数；
  - **批量摘除**：同源副本只算一次（同一 lineage 的两条会话不会被重复计数）、规则整批一次摘完，且批量路径与逐条路径产出的 `meta.json` 完全一致；
  - 取消共享归还记录中的归属（哪怕由另一个账号发起），二次取消报「本来就没共享」；
  - 归属账号已删除时兜底给当前账号，并出现在 `assumed` 里；
  - 全局 / 工作区规则对账的差集正确，云行不参与；
  - 显式取消共享压得住「所有会话共享」，反复对账不会被覆盖回去；
  - 路由层：`share` / `unshare` / `share-rules` 的真实响应体、`missing` 与 `refusals` 分流、400 / 409 分支、以及 `reloadScheduled` 确实对应一次真实调度。
  - **面板摘要**（切真实 `shareFill` / `shareSummaryText` 实现跑）：关掉规则必须报出被收回的会话数、双向数字都要在、无变化时不是空串；并反向验证旧的 `'share'` 口径在「只收回」时确实漏报。
  - 源码守卫（含**反向验证**）：写路径必须带 `transport = 'local'`；会话列表必须包含共享行；删除路由必须清掉归属记录；面板必须挂上按钮与徽标；共享设置必须走 `'rules'` 口径。每条守卫都把源码改坏一次，确认它会报错。
- `node --test test/*.test.js`：**1042 项 / 1021 通过 / 12 失败 / 9 跳过**，失败项与改动前基线逐条一致（本机基线：1008 项 / 987 通过 / 12 失败 / 9 跳过）。12 项失败均为本机环境限制，与本功能无关：
  - Windows 无 symlink 权限导致的 `EPERM`（4 项）；
  - Linux 安装器、macOS 启动器与打包、Windows 验证器与原生启动器的平台专有断言（8 项）。
- **真机只读探测（国内版 WorkBuddy 5.6.2）**：用 CDP 读渲染进程的侧栏 DOM，与 `workbuddy.db` 按**客户端判据**查询的结果比对 —— DOM 6 条、库里 6 条，其中 5 条 id 逐条同序命中；DOM 多出的那条（`2063063039783469056`）根本不在 `sessions` 表里，库里多出的那条是当次会话。也就是说**侧栏列表确实由这张表供给**，改 `user_id` 就会改变侧栏内容。全程只读：未写库、未刷新页面、未改任何客户端状态。

### 未验证

- **真实客户端里的写入端到端**：没有对运行中的客户端做过「共享 → 刷新 → 侧栏出现」的完整闭环。那需要写真实 `workbuddy.db` 并触发一次 `Page.reload`，会打断客户端当前正在进行的会话（本机两个客户端都在使用中），因此没有擅自执行。机制层面已由「客户端二进制里的读判据」+「侧栏与库的一致性探测」+「真实 sqlite 上的写入与可见性断言」三段证据闭环，缺的只是那一次实机动作。
- **面板 UI 的实际观感**（浅色 / 深色、窄窗口换行、批量栏在窄宽度下的排布）：面板改动只做了源码级守卫，没有在真实渲染进程里注入后目视核对。

## 相关文件

| 文件 | 职责 |
| --- | --- |
| `scripts/session-share.js` | 规则模型、匹配与对账计划、归属记录（含 `bodyUid`）、纯函数与守卫（不直接写库） |
| `scripts/lib.js` | `meta.json` 读写、`canonicalWorkspace`、自动复制规则的摘除（`removeAutoCopySessions` 批量版）、`recordShareBodies` |
| `scripts/codebuddy-files.js` | CodeBuddy 的正文目录：`commit`（迁移 / 共享不搬 / 取消共享按 `bodyUid` 搬回）、`moveBody`、`locateBody`、`hasBody`、`accountDirs` |
| `scripts/codebuddy-session-store.js` | CodeBuddy 的会话视图（内存 sqlite）：字段映射与派生列 `transport = 'local'` |
| `scripts/daemon.js` | `share` / `unshare` / `share-rules` / `share-bodies` 路由、列表查询、切换与启动时的正文对账 |
| `scripts/inject.js` | 会话页按钮、已共享徽标、共享设置、正文就位触发、中英文案 |
| `docs/session-share.md` | 本文档 |
