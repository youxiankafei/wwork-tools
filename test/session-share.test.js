'use strict';

// 跨账号会话共享的纯逻辑测试（docs/session-share.md）。
// 这里不碰文件系统、不碰 sqlite —— 只验证「规则怎么匹配、计划怎么算、归属怎么记」。
// 真正写库的路径在 test/session-share-db.test.js。

const test = require('node:test');
const assert = require('node:assert/strict');

const share = require('../scripts/session-share.js');

function row(id, uid, extra = {}) {
  return Object.assign({ id, cwd: 'H:/WS/one', user_id: uid, transport: 'local', deleted_at: null }, extra);
}

function config(patch = {}) {
  return Object.assign(share.ensureShareConfig({}), patch);
}

test('session IDs reject traversal, separators, over-length and oversized batches', () => {
  assert.deepEqual(share.normalizeShareIds(['a', 'b', 'a']), ['a', 'b']);
  for (const bad of ['', '.', '..', 'a/b', 'a\\b', 'a\0b', 'x'.repeat(201)]) {
    assert.throws(() => share.normalizeShareIds([bad]), /会话 ID/, JSON.stringify(bad));
  }
  assert.throws(() => share.normalizeShareIds('a'), /数组/);
  assert.throws(() => share.normalizeShareIds([1]), /字符串/);
  assert.throws(() => share.normalizeShareIds(Array.from({ length: share.MAX_SHARE_BATCH + 1 }, (_, i) => 'id-' + i)), /最多处理/);
});

test('share config is created on demand and a damaged section is repaired in place', () => {
  const meta = {};
  const created = share.ensureShareConfig(meta);
  assert.equal(created.version, share.SHARE_VERSION);
  assert.equal(meta.share, created);
  assert.equal(created.allSessions, false);

  // 单段被写坏只修那一段：整体丢弃会连带丢掉归属记录，那是不可恢复的。
  const damaged = { share: { version: share.SHARE_VERSION, allSessions: 'yes', sessionIds: null, workspaces: 7, items: { a: { ownerUid: 'u1' } } } };
  const repaired = share.ensureShareConfig(damaged);
  assert.equal(repaired.allSessions, false);
  assert.deepEqual(repaired.sessionIds, {});
  assert.deepEqual(repaired.workspaces, {});
  assert.deepEqual(repaired.excluded, {});
  assert.equal(repaired.items.a.ownerUid, 'u1');
});

test('rule matching covers the three tiers and explicit exclusion wins over all of them', () => {
  const c = config({
    allSessions: false,
    sessionIds: { 's-1': true },
    workspaces: { 'H:/WS/one': true },
  });
  assert.equal(share.shareMatch(c, row('s-1', 'u1')), 'session');
  assert.equal(share.shareMatch(c, row('s-2', 'u1')), 'workspace');
  assert.equal(share.shareMatch(c, row('s-3', 'u1', { cwd: 'H:/WS/two' })), '');

  c.allSessions = true;
  assert.equal(share.shareMatch(c, row('s-3', 'u1', { cwd: 'H:/WS/two' })), 'all');

  // 开着「所有会话共享」时，显式取消共享必须仍然生效 —— 否则取消会被下一轮对账覆盖回去。
  share.setShareExcluded(c, 's-3', true);
  assert.equal(share.shareMatch(c, row('s-3', 'u1', { cwd: 'H:/WS/two' })), '');
  share.setShareExcluded(c, 's-3', false);
  assert.equal(share.shareMatch(c, row('s-3', 'u1', { cwd: 'H:/WS/two' })), 'all');
});

test('disabling a session rule records an exclusion, and re-enabling clears it', () => {
  const c = config();
  share.setShareRule(c, { kind: 'session', key: 's-1', enabled: true });
  assert.deepEqual(c.sessionIds, { 's-1': true });
  share.setShareRule(c, { kind: 'session', key: 's-1', enabled: false });
  assert.deepEqual(c.sessionIds, {});
  assert.deepEqual(c.excluded, { 's-1': true });
  share.setShareRule(c, { kind: 'session', key: 's-1', enabled: true });
  assert.deepEqual(c.excluded, {});
  assert.throws(() => share.setShareRule(c, { kind: 'nope', key: 'x', enabled: true }), /无效/);
  assert.throws(() => share.setShareRule(c, { kind: 'session', key: '', enabled: true }), /缺少/);
});

test('planShare splits owned, already-shared, adoptable and refused rows', () => {
  const c = config();
  const rows = [
    row('s-own', 'uA'),
    row('s-shared', '', {}),
    row('s-cloud', 'uA', { transport: 'cloud' }),
    row('s-del', 'uA', { deleted_at: 1700000000000 }),
  ];
  c.items['s-shared'] = { ownerUid: 'uA', sharedAt: 1, via: 'session' };
  const plan = share.planShare(rows, c, 'uA');
  assert.deepEqual(plan.share, [{ id: 's-own', ownerUid: 'uA', via: 'session' }]);
  assert.deepEqual(plan.alreadyShared, ['s-shared']);
  assert.deepEqual(plan.adopt, []);
  assert.deepEqual(plan.refusals.map((r) => r.id).sort(), ['s-cloud', 's-del']);
  assert.match(plan.refusals.find((r) => r.id === 's-cloud').reason, /云会话/);

  // 已共享但没有归属记录 → 由**用户显式发起的共享**补记归属，而不是猜。
  const orphan = config();
  const adopt = share.planShare([row('s-shared', '')], orphan, 'uB');
  assert.deepEqual(adopt.adopt, [{ id: 's-shared', ownerUid: 'uB' }]);
  // 连当前账号都没有时只能拒绝，不能凭空造一个归属。
  assert.match(share.planShare([row('s-shared', '')], config(), '').refusals[0].reason, /无法确认/);
});

test('planUnshare restores the recorded owner and refuses anything it cannot attribute', () => {
  const c = config();
  c.items['s-1'] = { ownerUid: 'uA', sharedAt: 1, via: 'session' };
  const plan = share.planUnshare([row('s-1', ''), row('s-2', 'uA'), row('s-cloud', '', { transport: 'cloud' })], c, [{ uid: 'uA' }], 'uB');
  assert.deepEqual(plan.restore, [{ id: 's-1', ownerUid: 'uA' }]);
  assert.deepEqual(plan.notShared, ['s-2']);
  assert.deepEqual(plan.assumed, []);
  assert.deepEqual(plan.refusals.map((r) => r.id), ['s-cloud']);
});

test('unshare falls back to the current account only when the recorded owner is unavailable', () => {
  // 归属账号已删除：会话不能永久卡在「所有账号可见」，但兜底必须被显式报告。
  const deletedOwner = config();
  deletedOwner.items['s-1'] = { ownerUid: 'gone', sharedAt: 1, via: 'session' };
  const plan = share.planUnshare([row('s-1', '')], deletedOwner, [{ uid: 'uA' }, { uid: 'uB' }], 'uB');
  assert.deepEqual(plan.restore, [{ id: 's-1', ownerUid: 'uB' }]);
  assert.deepEqual(plan.assumed, [{ id: 's-1', ownerUid: 'uB', reason: '归属账号已不存在' }]);

  // 归属仍在：必须还给归属账号，而不是当前账号。
  const alive = config();
  alive.items['s-1'] = { ownerUid: 'uA', sharedAt: 1, via: 'session' };
  const kept = share.planUnshare([row('s-1', '')], alive, [{ uid: 'uA' }, { uid: 'uB' }], 'uB');
  assert.deepEqual(kept.restore, [{ id: 's-1', ownerUid: 'uA' }]);
  assert.deepEqual(kept.assumed, []);

  // 连归属记录都没有、又没有登录账号 → 拒绝。
  const bare = share.planUnshare([row('s-1', '')], config(), null, '');
  assert.match(bare.refusals[0].reason, /没有归属记录/);
});

test('reconciliation computes both difference sets and never reassigns ownership on its own', () => {
  const c = config();
  // s-new 命中规则但还没共享 → 应共享；s-stale 已共享但规则已关 → 应收回；
  // s-orphan 已共享、规则也已关、却没有归属记录 → 只报告，不擅自改归属。
  c.sessionIds = { 's-new': true };
  c.items['s-stale'] = { ownerUid: 'uA', sharedAt: 1, via: 'all' };
  const rows = [
    row('s-new', 'uA'),
    row('s-stale', ''),
    row('s-orphan', ''),
    row('s-cloud', 'uA', { transport: 'cloud' }),
    row('s-del', 'uA', { deleted_at: 1 }),
  ];
  const plan = share.planReconcile(rows, c, { accounts: [{ uid: 'uA' }] });
  assert.deepEqual(plan.share.map((e) => e.id), ['s-new']);
  assert.deepEqual(plan.restore, [{ id: 's-stale', ownerUid: 'uA' }]);
  assert.deepEqual(plan.blocked.map((e) => e.id), ['s-orphan']);
  assert.match(plan.blocked[0].reason, /无法确认/);
  // 云行与已删除行既不该被共享，也不该被收回 —— 它们根本不是本地活跃行。
  assert.deepEqual(plan.share.concat(plan.restore).map((e) => e.id).sort(), ['s-new', 's-stale']);
});

test('ownership records are written once and never silently dropped', () => {
  const c = config();
  assert.equal(share.recordShare(c, 's-1', 'uA', 'session'), true);
  assert.equal(c.items['s-1'].ownerUid, 'uA');
  // 二次记录保留原 sharedAt，但归属以新值为准（旧记录可能是脏的）。
  const first = c.items['s-1'].sharedAt;
  assert.equal(share.recordShare(c, 's-1', 'uB', 'session'), true);
  assert.equal(c.items['s-1'].ownerUid, 'uB');
  assert.equal(c.items['s-1'].sharedAt, first);
  // 归属为空时保留旧值，不让一次异常写把归属抹掉。
  assert.equal(share.recordShare(c, 's-1', '', 'session'), false);
  assert.equal(c.items['s-1'].ownerUid, 'uB');
  assert.equal(share.recordUnshare(c, 's-1'), true);
  assert.equal(c.items['s-1'], undefined);
  assert.equal(share.recordUnshare(c, 's-1'), false);
});

test('describeShare derives the shared set from rows, so lazy items never fake a shared session', () => {
  const c = config();
  // 写入顺序刻意允许「已写归属但行还没置空」的中间态；把它当成已共享就是谎报。
  c.items['s-pending'] = { ownerUid: 'uA', sharedAt: 1, via: 'session' };
  const described = share.describeShare(c, [row('s-real', ''), row('s-own', 'uA')]);
  assert.deepEqual(described.sharedIds, ['s-real']);
  assert.deepEqual(described.owners, { 's-real': '' });
  assert.deepEqual(share.describeShare(c, []).sharedIds, []);
  assert.deepEqual(share.describeShare(c, []).owners, {});
});

test('a shared row is recognised regardless of surrounding whitespace in user_id', () => {
  assert.equal(share.isSharedRow({ id: 'x', user_id: '' }), true);
  assert.equal(share.isSharedRow({ id: 'x', user_id: '  ' }), true);
  assert.equal(share.isSharedRow({ id: 'x', user_id: 'u1' }), false);
  assert.equal(share.isSharedRow({ id: 'x' }), true);
});

// CodeBuddy 的正文按账号目录隔离，所以归属之外还要单独记「正文在哪个账号」。
// 归属是空串时它不能拿来拼路径，只有这一项能。
test('the body owner is recorded beside the ownership and updated independently', () => {
  const c = config();
  assert.equal(share.recordShare(c, 's-body', 'uA', 'session', 'uA'), true);
  assert.equal(c.items['s-body'].ownerUid, 'uA');
  assert.equal(c.items['s-body'].bodyUid, 'uA');
  // 正文被搬到当前账号后只改这一项，归属与共享时间一字不动。
  const sharedAt = c.items['s-body'].sharedAt;
  assert.equal(share.recordShareBody(c, 's-body', 'uB'), true);
  assert.equal(c.items['s-body'].bodyUid, 'uB');
  assert.equal(c.items['s-body'].ownerUid, 'uA');
  assert.equal(c.items['s-body'].sharedAt, sharedAt);
  assert.equal(share.recordShareBody(c, 's-body', 'uB'), false, '重复写入同一账号不算变化');
  // 重新共享不得把已记录的正文位置抹成空。
  assert.equal(share.recordShare(c, 's-body', 'uA', 'session'), true);
  assert.equal(c.items['s-body'].bodyUid, 'uB');
  // 没有归属记录时不擅自创建 —— 归属只能由共享那一刻显式写。
  assert.equal(share.recordShareBody(c, 's-missing', 'uB'), false);
  assert.equal(c.items['s-missing'], undefined);
});
