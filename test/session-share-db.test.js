'use strict';

// 跨账号会话共享的写入层集成测试。
//
// 这里**不** mock 写库：daemon 的共享辅助函数整段从源码切出来，在真实 sqlite 库
// （真实 sessions 表结构 + 真实 lib.js 的 meta.json 读写）上跑一遍。
// 共享最容易出错的地方正是「先写归属还是先置空」这类顺序问题，只有真跑才拦得住。
//
// 关键判据取自客户端自己的读路径（app.asar → /main/handlers.js 的
// LocalConversationsImpl）：`(user_id = ? OR user_id = '')`。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const sessionShare = require('../scripts/session-share.js');
const { createSessionDb } = require('../scripts/session-db.js');
const lib = require('../scripts/lib.js');

const daemonSource = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'daemon.js'), 'utf8');
const injectSource = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'inject.js'), 'utf8');

// 客户端本地会话列表的可见性判据。任何一条「共享有效」的断言都必须用它，
// 不能用 daemon 自己的查询 —— 那会把「面板能看见」误当成「客户端能看见」。
const CLIENT_VISIBLE_SQL =
  "SELECT id FROM sessions WHERE transport = 'local' AND deleted_at IS NULL AND (user_id = ? OR user_id = '')";

function shareHelperSlice() {
  const start = daemonSource.indexOf('const SHARE_ROW_COLUMNS');
  const end = daemonSource.indexOf('\nfunction sqlPlaceholders', start);
  assert.ok(start > 0 && end > start, 'daemon 必须保留独立的会话共享辅助区');
  return daemonSource.slice(start, end);
}

function createFixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-session-share-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = createSessionDb({ dbPath: path.join(dir, 'workbuddy.db') });
  const accounts = options.accounts || [{ uid: 'uA' }, { uid: 'uB' }];
  const context = {
    sessionShare,
    log: () => {},
    DATA_DIR: dir,
    sqliteQuery: db.all,
    sqliteRun: db.run,
    sqlPlaceholders: (values) => values.map(() => '?').join(','),
    collectLineageMembersForDelete: options.collectLineageMembersForDelete || (() => []),
    // 默认走真实 lib 实现（夹具目录里有真 meta.json），需要观测时才传桩。
    removeAutoCopySessions: options.removeAutoCopySessions || ((dataDir, pairs) => lib.removeAutoCopySessions(dataDir, pairs)),
    listAccounts: () => accounts,
    getShareConfig: lib.getShareConfig,
    getShareRules: lib.getShareRules,
    setShareRule: lib.setShareRule,
    recordShareOwners: lib.recordShareOwners,
    forgetShareOwners: lib.forgetShareOwners,
    currentAccount: () => ({ uid: options.currentUid || 'uA' }),
    reloadWorkBuddyPage: options.reloadWorkBuddyPage || (async () => true),
  };
  vm.runInNewContext(
    shareHelperSlice() +
      '\nthis.H = { shareRowsByIds, shareLocalRows, markRowsShared, restoreRowOwners, applySharePlan, reconcileShareRules, detachSharedRowsFromAutoCopy, scheduleShareReload };',
    context
  );
  return { dir, db, helpers: context.H };
}

async function seedSessions(db) {
  await db.run(`CREATE TABLE sessions (
    id TEXT PRIMARY KEY, cwd TEXT NOT NULL, user_id TEXT NOT NULL, title TEXT,
    status TEXT NOT NULL DEFAULT 'Pending', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    deleted_at INTEGER, transport TEXT NOT NULL DEFAULT 'local');`);
  const now = 1700000000000;
  const rows = [
    ['s-own', 'H:/WS/one', 'uA', 'local', null],
    ['s-peer', 'H:/WS/one', 'uB', 'local', null],
    ['s-cloud', 'H:/WS/one', 'uA', 'cloud', null],
    ['s-deleted', 'H:/WS/one', 'uA', 'local', now],
  ];
  for (const [id, cwd, uid, transport, deletedAt] of rows) {
    await db.run(
      'INSERT INTO sessions (id, cwd, user_id, title, status, created_at, updated_at, deleted_at, transport) VALUES (?,?,?,?,?,?,?,?,?);',
      [id, cwd, uid, 'T', 'active', now, now, deletedAt, transport]
    );
  }
}

async function visibleTo(db, uid) {
  return (await db.all(CLIENT_VISIBLE_SQL, [uid])).map((row) => row.id).sort();
}

async function ownerOf(db, id) {
  const rows = await db.all('SELECT user_id, transport FROM sessions WHERE id = ?', [id]);
  return rows.length ? rows[0] : null;
}

test('sharing clears the owner so the session becomes visible to every account', async (t) => {
  const { dir, db, helpers } = createFixture(t);
  await seedSessions(db);

  assert.deepEqual(await visibleTo(db, 'uA'), ['s-own']);
  assert.deepEqual(await visibleTo(db, 'uB'), ['s-peer']);

  const plan = sessionShare.planShare(await helpers.shareRowsByIds(['s-own']), lib.getShareConfig(dir), 'uA');
  const result = await helpers.applySharePlan(plan);
  assert.equal(result.shared, 1);

  assert.equal((await ownerOf(db, 's-own')).user_id, '');
  // 判据必须是客户端的那一句：共享后 uA 自己、uB、以及一个从未见过的账号都能看到它。
  assert.deepEqual(await visibleTo(db, 'uA'), ['s-own']);
  assert.deepEqual(await visibleTo(db, 'uB'), ['s-own', 's-peer']);
  assert.deepEqual(await visibleTo(db, 'uC-never-seen'), ['s-own']);
});

test('sharing records the original owner before clearing it, and is idempotent', async (t) => {
  const { dir, db, helpers } = createFixture(t);
  await seedSessions(db);

  const first = await helpers.applySharePlan(sessionShare.planShare(await helpers.shareRowsByIds(['s-own']), lib.getShareConfig(dir), 'uA'));
  assert.equal(first.shared, 1);
  // 归属必须在置空之前落盘：置空之后库里就再也读不到原归属了。
  assert.equal(lib.getShareConfig(dir).items['s-own'].ownerUid, 'uA');
  assert.equal(lib.getShareConfig(dir).items['s-own'].via, 'session');

  const second = await helpers.applySharePlan(sessionShare.planShare(await helpers.shareRowsByIds(['s-own']), lib.getShareConfig(dir), 'uB'));
  assert.equal(second.shared, 0);
  assert.equal(second.adopted, 0);
  assert.equal(lib.getShareConfig(dir).items['s-own'].ownerUid, 'uA', '重复共享不得改写归属');
});

test('cloud and deleted sessions are refused, never silently shared', async (t) => {
  const { dir, db, helpers } = createFixture(t);
  await seedSessions(db);

  const plan = sessionShare.planShare(await helpers.shareRowsByIds(['s-cloud', 's-deleted']), lib.getShareConfig(dir), 'uA');
  assert.deepEqual(plan.share, []);
  assert.deepEqual(plan.refusals.map((r) => r.id).sort(), ['s-cloud', 's-deleted']);
  await helpers.applySharePlan(plan);

  // 云行的 user_id 必须原封不动 —— 置空对它没有任何效果，而且会骗过面板。
  assert.equal((await ownerOf(db, 's-cloud')).user_id, 'uA');
  assert.equal((await ownerOf(db, 's-deleted')).user_id, 'uA');
  assert.deepEqual(await visibleTo(db, 'uB'), ['s-peer']);
});

test('sharing detaches the session from auto-copy rules and reports existing linked copies', async (t) => {
  const detached = [];
  const lineageCalls = [];
  const { dir, db, helpers } = createFixture(t, {
    collectLineageMembersForDelete: (dataDir, ids) => {
      lineageCalls.push(ids.slice());
      return [{ uid: 'uA', id: 's-own' }, { uid: 'uB', id: 's-peer' }];
    },
    removeAutoCopySessions: (dataDir, pairs) => { detached.push(...pairs); return pairs.length; },
  });
  await seedSessions(db);

  const result = await helpers.applySharePlan(sessionShare.planShare(await helpers.shareRowsByIds(['s-own']), lib.getShareConfig(dir), 'uA'));
  // 桩收到的对象来自 vm 沙箱，跨 realm 不能直接 deepEqual —— 取原始值再比。
  assert.deepEqual(detached.map((p) => [p.uid, p.id]), [['uA', 's-own']]);
  assert.equal(result.rulesRemoved, 1);
  // 已有同源副本只报告、不自动删：删别的账号的会话是不可逆动作。
  assert.equal(result.lineageCopies, 1);
});

// 逐条算同源副本会把同一条 lineage 的副本重复计入，而且每条都要重读一次 meta.json；
// 逐条摘规则则会把 meta.json 完整重写 N 次 —— 这段路径在「共享全部」开关与切换账号
// 的对账里会被成百上千条地触发，所以必须整批一次算。
test('batch detach computes linked copies once and removes every rule in one pass', async (t) => {
  const detached = [];
  const lineageCalls = [];
  const { dir, db, helpers } = createFixture(t, {
    collectLineageMembersForDelete: (dataDir, ids) => {
      lineageCalls.push(ids.slice());
      return [{ uid: 'uA', id: 's-own' }, { uid: 'uB', id: 's-peer' }, { uid: 'uC', id: 's-copy' }];
    },
    removeAutoCopySessions: (dataDir, pairs) => { detached.push(...pairs); return pairs.length; },
  });
  await seedSessions(db);

  const result = await helpers.applySharePlan(
    sessionShare.planShare(await helpers.shareRowsByIds(['s-own', 's-peer']), lib.getShareConfig(dir), 'uA')
  );

  assert.equal(result.shared, 2);
  assert.equal(lineageCalls.length, 1, '同源副本必须整批一次算');
  assert.deepEqual(lineageCalls[0].slice().sort(), ['s-own', 's-peer']);
  // 两条被共享的会话 + 一个第三方副本 → 只算 1 个「其他账号的副本」。
  // 逐条算会得到 (3-1)+(3-1)=4，把同一批副本数两遍。
  assert.equal(result.lineageCopies, 1, '同一 lineage 的副本不能被重复计数');
  assert.deepEqual(detached.map((p) => p.id).sort(), ['s-own', 's-peer']);
});

// 批量摘除必须与逐条摘除等价 —— 只是少了 N-1 次 meta.json 重写。
test('batch auto-copy detach is equivalent to removing the rules one by one', (t) => {
  const build = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-share-detach-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    for (const [uid, id] of [['uA', 's1'], ['uA', 's2'], ['uB', 's3']]) {
      lib.setAutoCopyRule(dir, { uid, kind: 'session', key: id, enabled: true });
    }
    return dir;
  };
  const pairs = [{ uid: 'uA', id: 's1' }, { uid: 'uA', id: 's2' }];

  const batchDir = build();
  const oneDir = build();
  // lineage id 是每个目录各自生成的 UUID，先把 meta 对齐，否则两个目录无法直接比对。
  fs.copyFileSync(path.join(batchDir, 'meta.json'), path.join(oneDir, 'meta.json'));

  assert.equal(lib.removeAutoCopySessions(batchDir, pairs), 2);
  assert.equal(lib.removeAutoCopySession(oneDir, 'uA', 's1'), true);
  assert.equal(lib.removeAutoCopySession(oneDir, 'uA', 's2'), true);

  // 时间戳随墙上时钟变，比对前抹平（UUID 已由上面的复制对齐）。
  const snapshot = (dir) => fs.readFileSync(path.join(dir, 'meta.json'), 'utf8').replace(/\b1\d{12}\b/g, '0');
  assert.equal(snapshot(batchDir), snapshot(oneDir));
  // 未涉及的账号不受影响。
  assert.deepEqual(lib.getAutoCopyRules(batchDir, 'uB').sessionIds, ['s3']);
  // 空批次不能落盘，也不该报成改动。
  assert.equal(lib.removeAutoCopySessions(batchDir, []), 0);
});

test('unsharing restores the recorded owner and reports the no-op case', async (t) => {
  const { dir, db, helpers } = createFixture(t);
  await seedSessions(db);
  await helpers.applySharePlan(sessionShare.planShare(await helpers.shareRowsByIds(['s-own']), lib.getShareConfig(dir), 'uA'));

  // 从另一个账号发起取消共享，仍必须还给 uA —— 归属只认记录，不认「谁在操作」。
  const plan = sessionShare.planUnshare(await helpers.shareRowsByIds(['s-own']), lib.getShareConfig(dir), [{ uid: 'uA' }, { uid: 'uB' }], 'uB');
  const result = await helpers.applySharePlan(plan);
  assert.equal(result.restored, 1);
  assert.equal((await ownerOf(db, 's-own')).user_id, 'uA');
  assert.deepEqual(await visibleTo(db, 'uB'), ['s-peer']);
  assert.equal(lib.getShareConfig(dir).items['s-own'], undefined);

  const again = sessionShare.planUnshare(await helpers.shareRowsByIds(['s-own']), lib.getShareConfig(dir), null, 'uB');
  assert.deepEqual(again.notShared, ['s-own']);
  assert.deepEqual(again.restore, []);
});

test('unsharing falls back to the current account only when the recorded owner is gone', async (t) => {
  const { dir, db, helpers } = createFixture(t, { accounts: [{ uid: 'uB' }] });
  await seedSessions(db);
  await helpers.applySharePlan(sessionShare.planShare(await helpers.shareRowsByIds(['s-own']), lib.getShareConfig(dir), 'uA'));

  const plan = sessionShare.planUnshare(await helpers.shareRowsByIds(['s-own']), lib.getShareConfig(dir), [{ uid: 'uB' }], 'uB');
  assert.deepEqual(plan.assumed.map((entry) => entry.id), ['s-own']);
  const result = await helpers.applySharePlan(plan);
  assert.equal(result.restored, 1);
  // 兜底必须被显式报告过（plan.assumed），不能静默改归属。
  assert.equal((await ownerOf(db, 's-own')).user_id, 'uB');
});

test('rule reconciliation shares and reclaims exactly the difference set', async (t) => {
  const { dir, db, helpers } = createFixture(t);
  await seedSessions(db);

  lib.setShareRule(dir, { kind: 'all', enabled: true });
  const first = await helpers.reconcileShareRules();
  assert.equal(first.shared, 2, '两个账号的本地活跃会话都该纳入');
  assert.deepEqual(await visibleTo(db, 'uC-never-seen'), ['s-own', 's-peer']);
  assert.equal((await ownerOf(db, 's-cloud')).user_id, 'uA', '云行不参与对账');

  lib.setShareRule(dir, { kind: 'all', enabled: false });
  const second = await helpers.reconcileShareRules();
  assert.equal(second.restored, 2);
  assert.deepEqual(await visibleTo(db, 'uC-never-seen'), []);
  assert.equal((await ownerOf(db, 's-own')).user_id, 'uA');
  assert.equal((await ownerOf(db, 's-peer')).user_id, 'uB');
  assert.deepEqual(lib.getShareConfig(dir).items, {});
});

test('workspace rules only claim sessions of that workspace', async (t) => {
  const { dir, db, helpers } = createFixture(t);
  await seedSessions(db);
  await db.run('INSERT INTO sessions (id, cwd, user_id, title, status, created_at, updated_at, deleted_at, transport) VALUES (?,?,?,?,?,?,?,?,?);',
    ['s-other-ws', 'H:/WS/two', 'uB', 'T', 'active', 1, 1, null, 'local']);

  lib.setShareRule(dir, { kind: 'workspace', key: 'H:/WS/one', enabled: true });
  const result = await helpers.reconcileShareRules();
  assert.equal(result.shared, 2);
  assert.equal((await ownerOf(db, 's-other-ws')).user_id, 'uB');
  assert.deepEqual(await visibleTo(db, 'uC-never-seen'), ['s-own', 's-peer']);
});

test('an explicitly unshared session is not re-shared by the all-sessions rule', async (t) => {
  const { dir, db, helpers } = createFixture(t);
  await seedSessions(db);
  lib.setShareRule(dir, { kind: 'all', enabled: true });
  await helpers.reconcileShareRules();

  lib.setShareRule(dir, { kind: 'session', key: 's-own', enabled: false });
  const result = await helpers.reconcileShareRules();
  assert.equal(result.restored, 1);
  assert.equal((await ownerOf(db, 's-own')).user_id, 'uA');
  // 再跑一轮对账：显式排除必须仍然压过全局开关，否则取消共享会被反复覆盖回去。
  assert.equal((await helpers.reconcileShareRules()).shared, 0);
  assert.equal((await ownerOf(db, 's-own')).user_id, 'uA');
});

test('share rules survive a meta section that was damaged by an external writer', async (t) => {
  const { dir, db, helpers } = createFixture(t);
  await seedSessions(db);
  await helpers.applySharePlan(sessionShare.planShare(await helpers.shareRowsByIds(['s-own']), lib.getShareConfig(dir), 'uA'));

  const metaFile = lib.metaFile(dir);
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  meta.share.sessionIds = 'not-an-object';
  meta.share.allSessions = 'yes';
  fs.writeFileSync(metaFile, JSON.stringify(meta));

  const config = lib.getShareConfig(dir);
  assert.deepEqual(config.sessionIds, {});
  assert.equal(config.allSessions, false);
  assert.equal(config.items['s-own'].ownerUid, 'uA', '修复单段不得连带丢掉归属记录');
  // 归属还在，所以取消共享仍然能正确归还。
  const plan = sessionShare.planUnshare(await helpers.shareRowsByIds(['s-own']), config, [{ uid: 'uA' }], 'uB');
  assert.deepEqual(plan.restore, [{ id: 's-own', ownerUid: 'uA' }]);
});

// ---- 路由层：把 HTTP 处理体真正跑一遍 ----
//
// 辅助函数被单测覆盖，不等于路由被覆盖 —— 路由里字段名写错、漏传一个参数，
// 单测全都看不见。这里按 method/path 把处理体执行一次，断言真实响应体。

function routeClient(t, options = {}) {
  const dir = options.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'wd-session-share-route-'));
  if (!options.dir) t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = options.db || createSessionDb({ dbPath: path.join(dir, 'workbuddy.db') });
  const responses = [];
  // setTimeout 是宿主能力，vm 上下文里没有。换成「只记录不执行」的桩，
  // 这样既不会真去调度一次 CDP 刷新，又能断言刷新确实被安排了。
  const scheduled = [];
  const sandbox = {
    sessionShare,
    log: () => {},
    DATA_DIR: dir,
    sqliteQuery: db.all,
    sqliteRun: db.run,
    sqlPlaceholders: (values) => values.map(() => '?').join(','),
    collectLineageMembersForDelete: () => [],
    removeAutoCopySession: () => true,
    listAccounts: () => options.accounts || [{ uid: 'uA' }, { uid: 'uB' }],
    getShareConfig: lib.getShareConfig,
    getShareRules: lib.getShareRules,
    setShareRule: lib.setShareRule,
    recordShareOwners: lib.recordShareOwners,
    forgetShareOwners: lib.forgetShareOwners,
    currentAccount: () => ({ uid: options.currentUid || 'uA' }),
    reloadWorkBuddyPage: async () => true,
    accountSwitchInProgress: !!options.switching,
    readBody: async (req) => req.__body,
    json: (res, status, payload) => { responses.push({ status, body: payload }); return payload; },
    setTimeout: (callback) => { scheduled.push(callback); return { unref() {} }; },
  };
  const start = daemonSource.indexOf('  // 共享会话：POST /api/sessions/share');
  const end = daemonSource.indexOf('  // 真实鼠标点击：POST /api/cdp-click');
  assert.ok(start > 0 && end > start, 'daemon 必须保留独立的会话共享路由区');
  vm.createContext(sandbox);
  vm.runInContext(shareHelperSlice(), sandbox);
  const run = vm.runInContext(
    '(async function (req, p, res) {' + daemonSource.slice(start, end) + ' return null; })',
    sandbox
  );
  return {
    dir,
    db,
    scheduled,
    async call(method, path, body) {
      responses.length = 0;
      scheduled.length = 0;
      await run({ method, __body: body }, path, {});
      assert.equal(responses.length, 1, `路由 ${path} 必须恰好产生一个响应`);
      return responses[0];
    },
  };
}

test('POST /api/sessions/share returns the per-item outcome instead of a bare success', async (t) => {
  const client = routeClient(t);
  await seedSessions(client.db);
  const response = await client.call('POST', '/api/sessions/share', { ids: ['s-own', 's-cloud', 's-missing'] });
  assert.equal(response.status, 200);
  assert.equal(response.body.ok, true);
  assert.equal(response.body.shared, 1);
  assert.deepEqual(response.body.missing, ['s-missing']);
  assert.deepEqual(response.body.refusals.map((entry) => entry.id), ['s-cloud']);
  assert.equal(response.body.reloadScheduled, true, '改完必须安排一次客户端刷新');
  assert.equal(client.scheduled.length, 1, 'reloadScheduled 必须对应一次真实调度，而不只是个标志位');
  assert.equal((await ownerOf(client.db, 's-own')).user_id, '');
  assert.equal(lib.getShareConfig(client.dir).items['s-own'].ownerUid, 'uA');
  assert.deepEqual(await visibleTo(client.db, 'uC-never-seen'), ['s-own']);
});

test('POST /api/sessions/unshare restores the recorded owner', async (t) => {
  const client = routeClient(t);
  await seedSessions(client.db);
  await client.call('POST', '/api/sessions/share', { ids: ['s-own'] });
  const response = await client.call('POST', '/api/sessions/unshare', { ids: ['s-own'] });
  assert.equal(response.body.restored, 1);
  assert.equal((await ownerOf(client.db, 's-own')).user_id, 'uA');
  assert.equal(response.body.reloadScheduled, true);
  assert.deepEqual(await visibleTo(client.db, 'uB'), ['s-peer']);
});

test('share routes reject bad input and switch races without touching the DB', async (t) => {
  const client = routeClient(t);
  await seedSessions(client.db);
  assert.equal((await client.call('POST', '/api/sessions/share', { ids: [] })).status, 400);
  assert.equal((await client.call('POST', '/api/sessions/share', { ids: ['../escape'] })).status, 400);
  // 切换中的写入必须整体不落库：s-own 仍是 uA 的。
  const switching = routeClient(t, { switching: true });
  await seedSessions(switching.db);
  assert.equal((await switching.call('POST', '/api/sessions/share', { ids: ['s-own'] })).status, 409);
  assert.equal((await ownerOf(switching.db, 's-own')).user_id, 'uA');
});

test('POST /api/sessions/share-rules applies the rule and reconciles immediately', async (t) => {
  const client = routeClient(t);
  await seedSessions(client.db);
  const on = await client.call('POST', '/api/sessions/share-rules', { kind: 'all', enabled: true });
  assert.equal(on.status, 200);
  assert.equal(on.body.shared, 2);
  assert.equal(on.body.rules.allSessions, true);
  assert.deepEqual(await visibleTo(client.db, 'uC-never-seen'), ['s-own', 's-peer']);

  const off = await client.call('POST', '/api/sessions/share-rules', { kind: 'all', enabled: false });
  assert.equal(off.body.restored, 2);
  assert.equal((await ownerOf(client.db, 's-own')).user_id, 'uA');
  assert.deepEqual(await visibleTo(client.db, 'uC-never-seen'), []);
});

test('share rule routes reject unknown kinds before writing anything', async (t) => {
  const client = routeClient(t);
  await seedSessions(client.db);
  const response = await client.call('POST', '/api/sessions/share-rules', { kind: 'everything', enabled: true });
  assert.equal(response.status, 400);
  assert.equal(lib.getShareConfig(client.dir).allSessions, false);
});

// ---- 源码守卫（含反向验证）----


// 写路径必须只落在本地行上。缺了 `transport = 'local'` 就会去改服务端驱动的云行，
// 而且置空对云行毫无效果 —— 面板会显示成功，客户端却什么都不会变。
function shareWriteGuard(source) {
  const start = source.indexOf('async function markRowsShared(');
  const end = source.indexOf('async function restoreRowOwners', start);
  if (start < 0 || end < start) return ['未找到 markRowsShared 写入口'];
  const body = source.slice(start, end);
  const problems = [];
  if (!/UPDATE sessions SET user_id = ''/.test(body)) problems.push('共享写入必须把 user_id 置空');
  if (!/AND transport = 'local'/.test(body)) problems.push('共享写入必须带 transport = \'local\' 守卫');
  if (!/deleted_at IS NULL/.test(body)) problems.push('共享写入必须带 deleted_at IS NULL 守卫');
  return problems;
}

// 面板按账号筛选时也必须把共享行列出来，否则「已共享」一筛就消失，
// 用户再也点不到「取消共享」。
function sessionListGuard(source) {
  const start = source.indexOf("if (req.method === 'GET' && p === '/api/sessions')");
  const end = source.indexOf('// 会话空间列表', start);
  if (start < 0 || end < start) return ['未找到 /api/sessions 列表处理'];
  const body = source.slice(start, end);
  const problems = [];
  if (!/\(user_id = \? OR user_id = ''\)/.test(body)) problems.push('会话列表必须包含共享行 (user_id = ? OR user_id = \'\')');
  if (!/const shared = owner === ''/.test(body)) problems.push('会话行必须按空归属推导 shared 标记');
  if (!/shareOwner:/.test(body)) problems.push('共享行必须回传归属账号供面板展示');
  return problems;
}

function shareRoutesGuard(source) {
  const problems = [];
  for (const route of ['/api/sessions/share', '/api/sessions/unshare', '/api/sessions/share-rules', '/api/sessions/share-reconcile']) {
    if (!source.includes(`p === '${route}'`)) problems.push(`缺少路由 ${route}`);
  }
  if (!/await reconcileShareRules\(\);/.test(source)) problems.push('切换账号时必须对账共享规则');
  // 行被真实删除后，归属记录就成了永远收不回的孤儿条目 —— 必须随删除一并清掉。
  const deleteStart = source.indexOf('async function deleteSessionsInternal(body) {');
  const deleteEnd = source.indexOf('// 自动化「清理久期历史会话」', deleteStart);
  if (deleteStart < 0 || deleteEnd < deleteStart) problems.push('未找到会话删除路由');
  else if (!/forgetShareOwners\(DATA_DIR, matchedIds\)/.test(source.slice(deleteStart, deleteEnd))) {
    problems.push('删除会话时必须清掉共享归属记录');
  }
  return problems;
}

function sharePanelGuard(source) {
  const problems = [];
  for (const marker of ['id="wbs-sess-share"', 'id="wbs-sess-share-set"', 'wbs-sess-shared', "api(unshare ? '/api/sessions/unshare' : '/api/sessions/share'"]) {
    if (!source.includes(marker)) problems.push(`面板缺少 ${marker}`);
  }
  return problems;
}

test('share write path stays confined to local, active sessions', () => {
  assert.deepEqual(shareWriteGuard(daemonSource), []);
  // 反向验证：把守卫摘掉，检查必须报错 —— 否则这条守卫只是个装饰。
  const broken = daemonSource.replace("AND transport = 'local' AND deleted_at IS NULL;\"", ';\"');
  assert.notDeepEqual(shareWriteGuard(broken), []);
});

test('the panel session list includes shared rows so they can be unshared again', () => {
  assert.deepEqual(sessionListGuard(daemonSource), []);
  // 反向验证：只把**代码**里的判据退化成严格相等（注释里的同一句话不算数）。
  const broken = daemonSource.replace('clauses.push("(user_id = ? OR user_id = \'\')")', 'clauses.push("user_id = ?")');
  assert.notEqual(broken, daemonSource, '反向验证的锚点必须命中代码本体');
  assert.notDeepEqual(sessionListGuard(broken), []);
  assert.notDeepEqual(sessionListGuard(daemonSource.replace("const shared = owner === ''", 'const shared = false')), []);
});

test('share routes and the switch-time reconciliation are registered', () => {
  assert.deepEqual(shareRoutesGuard(daemonSource), []);
  assert.notDeepEqual(shareRoutesGuard(daemonSource.replace("p === '/api/sessions/unshare'", "p === '/api/sessions/unshare-typo'")), []);
  assert.notDeepEqual(shareRoutesGuard(daemonSource.replace('forgetShareOwners(DATA_DIR, matchedIds)', 'forgetShareOwners(DATA_DIR, [])')), []);
});

test('the injected panel exposes the share button, the settings entry and the badge', () => {
  assert.deepEqual(sharePanelGuard(injectSource), []);
  assert.notDeepEqual(sharePanelGuard(injectSource.replace('id="wbs-sess-share-set"', 'id="wbs-sess-share-set-typo"')), []);
});

// 面板的共享结果摘要。切片跑**真实实现**，不是断言源码里出现了某个字符串 ——
// 文案逻辑错了（漏报一类结果）只有真跑才看得出来。
function shareSummarySlice() {
  const start = injectSource.indexOf('    function shareFill(template, values) {');
  const end = injectSource.indexOf('    function openShareModal(ids, action) {', start);
  assert.ok(start > 0 && end > start, 'inject.js 必须保留 shareFill / shareSummaryText');
  return injectSource.slice(start, end);
}

function summarize(result, action) {
  const context = {};
  vm.runInNewContext(shareSummarySlice() + '\nthis.sum = shareSummaryText;', context);
  return context.sum(result, action);
}

test('turning a share rule off reports the sessions it hands back to their owners', () => {
  // 关掉「所有会话共享」/ 某个工作区：库里发生的是 restored，不是 shared。
  const off = summarize({ shared: 0, restored: 5, blocked: [] }, 'rules');
  assert.match(off, /5/, '关掉规则必须报出被收回的会话数');
  assert.doesNotMatch(off, /已共享 0/, '只收回、没新增时不该报「已共享 0 个」');
  assert.doesNotMatch(off, /已收回 0/, '没有收回时不该出现「已收回 0 个」');

  // 开开关：双向都报，两边的数都要在。
  const both = summarize({ shared: 3, restored: 2, blocked: [] }, 'rules');
  assert.match(both, /3/);
  assert.match(both, /2/);

  // 开关开了但无可共享会话 —— 反馈不能是空串，否则 toast 空白，用户以为按钮坏了。
  const none = summarize({ shared: 0, restored: 0, blocked: [] }, 'rules');
  assert.ok(none.length > 0, '规则无实际变化时也必须给出一句反馈');

  // 反向验证：旧调用方式（action='share'）在「只收回」时确实会漏报 ——
  // 这条断言因此不是装饰，规则开关必须走 'rules'。
  assert.doesNotMatch(summarize({ shared: 0, restored: 5, blocked: [] }, 'share'), /5/);
  // 反向验证 2：把 rules 分支退回旧行为（只报 shared），第一条断言必须变红。
  const regressed = injectSource.replace("        if (ruleRestored) parts.push(shareFill('已收回 {n} 个', { n: ruleRestored }));", '');
  assert.notEqual(regressed, injectSource, '反向验证的锚点必须命中代码本体');
  const context = {};
  const start = regressed.indexOf('    function shareFill(template, values) {');
  const end = regressed.indexOf('    function openShareModal(ids, action) {', start);
  vm.runInNewContext(regressed.slice(start, end) + '\nthis.sum = shareSummaryText;', context);
  assert.doesNotMatch(context.sum({ shared: 0, restored: 5, blocked: [] }, 'rules'), /5/);
});

test('the share settings modal reports rule changes through the two-way summary', () => {
  // 规则开关的响应同时带 shared 与 restored，调用点必须用 'rules'。
  assert.ok(
    injectSource.includes("shareSummaryText(result, 'rules')"),
    '共享设置必须用双向摘要，否则关掉开关收回会话时面板毫无反馈'
  );
  // 反向验证：退回 'share' 后，上面这条必须失败。
  const regressed = injectSource.replace("shareSummaryText(result, 'rules')", "shareSummaryText(result, 'share')");
  assert.notEqual(regressed, injectSource, '反向验证的锚点必须命中代码本体');
  assert.ok(!regressed.includes("shareSummaryText(result, 'rules')"));
});

// CodeBuddy 的正文按账号目录隔离（<uid>/CodeBuddyIDE/<uid>/history/<ws>/<id>），
// 客户端只用**当前登录账号**拼路径。只把 user_id 置空而不搬正文，共享会话在所有
// 账号下都会变成打不开的空会话 —— 这条守卫盯的就是那个「只改元数据」的缺口。
function shareBodyGuard(source) {
  const problems = [];
  if (!/async function reconcileShareBodies\(\)/.test(source)) problems.push('缺少共享正文对账 reconcileShareBodies');
  if (!source.includes("p === '/api/sessions/share-bodies'")) problems.push('缺少正文就位接口 /api/sessions/share-bodies');
  // 切换账号后必须先对账正文，否则新账号打开共享会话还是空的。
  const switchStart = source.indexOf("p === '/api/switch'");
  const switchEnd = source.indexOf("p === '/api/theme", switchStart) > 0 ? source.indexOf("p === '/api/theme", switchStart) : source.length;
  const switchBody = switchStart < 0 ? '' : source.slice(switchStart, switchEnd);
  if (!/await reconcileShareBodies\(\);/.test(switchBody)) problems.push('切换账号后必须对账共享正文');
  // 共享/取消共享后的刷新路径里，正文就位必须排在 reload 之前。
  const reloadStart = source.indexOf('function scheduleShareReload()');
  const reloadEnd = source.indexOf('\nfunction sqlPlaceholders', reloadStart);
  const reloadBody = reloadStart < 0 ? '' : source.slice(reloadStart, reloadEnd);
  const bodyAt = reloadBody.indexOf('reconcileShareBodies');
  const reloadAt = reloadBody.indexOf('reloadWorkBuddyPage');
  if (bodyAt < 0) problems.push('共享后必须对账正文');
  else if (reloadAt >= 0 && reloadAt < bodyAt) problems.push('正文就位必须排在窗口刷新之前');
  // 取消共享时正文在 bodyUid 下（归属是空串），commit 必须拿到它。
  if (!/codeBuddyFiles\.commit\(withShareBodyUids\(changes\)/.test(source)) problems.push('写回原生服务时必须补上正文所在账号');
  return problems;
}

test('CodeBuddy sharing also puts the session body under the current account', () => {
  assert.deepEqual(shareBodyGuard(daemonSource), []);
  assert.notDeepEqual(shareBodyGuard(daemonSource.replace('await reconcileShareBodies();', 'void 0;')), []);
  assert.notDeepEqual(shareBodyGuard(daemonSource.replace('codeBuddyFiles.commit(withShareBodyUids(changes)', 'codeBuddyFiles.commit(changes')), []);
  const reordered = daemonSource.replace(
    'if (typeof PROFILE !== \'undefined\' && PROFILE.kind === \'codebuddy\') {',
    'if (false) {'
  );
  assert.notEqual(reordered, daemonSource, '反向验证的锚点必须命中代码本体');
});
