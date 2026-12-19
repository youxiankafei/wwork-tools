'use strict';

// 跨账号定时任务共享的纯逻辑测试（scripts/automation-share.js）。
// 这里不碰文件系统、不碰 sqlite —— 只验证「规则怎么匹配、过继计划怎么算、归属怎么记」。
// 真正的写库路径在 daemon.js 的 claimSharedAutomations / /api/automations/share。

const test = require('node:test');
const assert = require('node:assert/strict');

const share = require('../scripts/automation-share.js');

function row(id, uid, extra = {}) {
  return Object.assign({ id, owner_user_id: uid, owner_status: 'confirmed', status: 'ACTIVE', deleted_at: null }, extra);
}

function config(patch = {}) {
  return Object.assign(share.ensureShareConfig({}), patch);
}

test('task IDs reject traversal, separators, over-length and oversized batches', () => {
  assert.deepEqual(share.normalizeShareIds(['a', 'b', 'a']), ['a', 'b']);
  for (const bad of ['', 'a/b', 'a\\b', 'a\0b', 'x'.repeat(129)]) {
    assert.throws(() => share.normalizeShareIds([bad]), /任务 ID/, JSON.stringify(bad));
  }
  assert.throws(() => share.normalizeShareIds('a'), /数组/);
  assert.throws(() => share.normalizeShareIds([1]), /字符串/);
  assert.throws(() => share.normalizeShareIds(Array.from({ length: share.MAX_SHARE_BATCH + 1 }, (_, i) => 'id-' + i)), /最多处理/);
});

test('share config is normalized section by section and keeps ownership records', () => {
  const created = share.ensureShareConfig(null);
  assert.equal(created.version, share.SHARE_VERSION);
  assert.equal(created.enabled, false);
  assert.equal(created.allTasks, false);
  assert.deepEqual(created.items, {});

  // 单段被写坏只修那一段：整体丢弃会连带丢掉归属记录，取消共享时就只能猜归属。
  const damaged = {
    version: share.SHARE_VERSION,
    enabled: 'yes',
    allTasks: 1,
    taskIds: { good: true, bad: 'yes' },
    excluded: null,
    items: { t1: { ownerUid: 'uid-a', sharedAt: 123 }, t2: 'oops' },
  };
  const repaired = share.ensureShareConfig(damaged);
  assert.equal(repaired.enabled, false);
  assert.equal(repaired.allTasks, false);
  assert.deepEqual(Object.keys(repaired.taskIds), ['good']);
  assert.deepEqual(repaired.excluded, {});
  assert.deepEqual(Object.keys(repaired.items), ['t1']);
  assert.equal(repaired.items.t1.ownerUid, 'uid-a');
  assert.equal(repaired.items.t1.sharedAt, 123);
});

test('explicit exclusion beats every rule so a manual unshare cannot be overridden', () => {
  const cfg = config({ allTasks: true, excluded: { t1: true } });
  assert.equal(share.shareMatch(cfg, 't1'), '');
  assert.equal(share.shareMatch(cfg, 't2'), 'all');
  assert.equal(share.isSharedTask(cfg, 't1'), false);

  const single = config({ taskIds: { t3: true } });
  assert.equal(share.shareMatch(single, 't3'), 'task');
  assert.equal(share.shareMatch(single, 't4'), '');
});

test('setShareRule clears the exclusion when a task is shared again', () => {
  const cfg = config({ excluded: { t1: true } });
  share.setShareRule(cfg, { kind: 'task', key: 't1', enabled: true });
  assert.equal(cfg.taskIds.t1, true);
  assert.equal(cfg.excluded.t1, undefined);

  share.setShareRule(cfg, { kind: 'task', key: 't1', enabled: false });
  assert.equal(cfg.taskIds.t1, undefined);
  assert.equal(cfg.excluded.t1, true);

  assert.throws(() => share.setShareRule(cfg, { kind: 'bogus', key: 'x', enabled: true }), /无效的共享规则类型/);
  assert.throws(() => share.setShareRule(cfg, { kind: 'task', key: '', enabled: true }), /缺少共享任务标识/);
});

test('planClaim hands shared tasks to the target account and records the original owner', () => {
  const cfg = config({ enabled: true, allTasks: true });
  const rows = [
    row('t1', 'uid-a'),
    row('t2', 'uid-b'),          // 已经是目标账号：不需要改
    row('t3', null),             // 归属为空：补记归属并过继
    row('t4', 'uid-a', { deleted_at: 1700000000000 }),
    row('t5', 'uid-a', { status: 'ARCHIVED' }),
  ];
  const plan = share.planClaim(rows, cfg, 'uid-b');
  assert.deepEqual(plan.claim.map((item) => item.id), ['t1', 't3']);
  // t2 已经在目标账号下，不需要改归属，但仍要补记原始归属 —— 否则取消共享时无从归还。
  assert.deepEqual(plan.adopt.map((item) => item.id), ['t1', 't2', 't3']);
  assert.deepEqual(plan.already, ['t2']);
  assert.deepEqual(plan.skipped, ['t4', 't5']);
});

test('planClaim is inert when sharing is off or the target account is unknown', () => {
  const rows = [row('t1', 'uid-a')];
  assert.deepEqual(share.planClaim(rows, config({ enabled: false, allTasks: true }), 'uid-b').claim, []);
  assert.deepEqual(share.planClaim(rows, config({ enabled: true, allTasks: true }), '').claim, []);
});

test('planClaim only touches tasks that match a rule', () => {
  const cfg = config({ enabled: true, taskIds: { t1: true } });
  const plan = share.planClaim([row('t1', 'uid-a'), row('t2', 'uid-a')], cfg, 'uid-b');
  assert.deepEqual(plan.claim.map((item) => item.id), ['t1']);
});

test('planShare reports already shared, missing and refused tasks', () => {
  const cfg = config({ taskIds: { t2: true } });
  const rows = [row('t1', 'uid-a'), row('t2', 'uid-a'), row('t3', 'uid-a', { status: 'ARCHIVED' })];
  const plan = share.planShare(rows, cfg, ['t1', 't2', 't3', 'gone'], 'uid-a');
  assert.deepEqual(plan.share, [{ id: 't1', ownerUid: 'uid-a' }]);
  assert.deepEqual(plan.alreadyShared, ['t2']);
  assert.deepEqual(plan.refusals.map((item) => item.id), ['t3']);
  assert.deepEqual(plan.missing, ['gone']);
});

test('planUnshare restores the recorded owner and reports the fallback as assumed', () => {
  const cfg = config({
    enabled: true,
    taskIds: { t1: true, t2: true, t3: true },
    items: {
      t1: { ownerUid: 'uid-a', lastOwnerUid: 'uid-b', sharedAt: 1 },
      t2: { ownerUid: 'uid-gone', lastOwnerUid: 'uid-b', sharedAt: 1 },
      t3: { ownerUid: '', lastOwnerUid: 'uid-b', sharedAt: 1 },
    },
  });
  const rows = [row('t1', 'uid-b'), row('t2', 'uid-b'), row('t3', 'uid-b'), row('t4', 'uid-b')];
  const plan = share.planUnshare(rows, cfg, ['t1', 't2', 't3', 't4'], ['uid-a', 'uid-b'], 'uid-b');
  assert.deepEqual(plan.restore, [
    { id: 't1', ownerUid: 'uid-a' },
    { id: 't2', ownerUid: 'uid-b' },
    { id: 't3', ownerUid: 'uid-b' },
  ]);
  assert.deepEqual(plan.assumed.map((item) => item.id), ['t2', 't3']);
  assert.deepEqual(plan.notShared, ['t4']);
});

test('planUnshare refuses when there is no owner record and no signed-in account', () => {
  const cfg = config({ taskIds: { t1: true }, items: {} });
  const plan = share.planUnshare([row('t1', 'uid-b')], cfg, ['t1'], ['uid-b'], '');
  assert.deepEqual(plan.restore, []);
  assert.deepEqual(plan.refusals.map((item) => item.id), ['t1']);
});

test('recordShare keeps the first recorded owner and recordClaim tracks the latest account', () => {
  const cfg = config({});
  assert.equal(share.recordShare(cfg, 't1', 'uid-a'), true);
  // 已有归属时不再覆盖 —— 那是取消共享的唯一依据，覆盖会归还到从未拥有该任务的账号。
  assert.equal(share.recordShare(cfg, 't1', 'uid-b'), false);
  assert.equal(cfg.items.t1.ownerUid, 'uid-a');
  assert.equal(share.recordClaim(cfg, 't1', 'uid-b'), true);
  assert.equal(cfg.items.t1.lastOwnerUid, 'uid-b');
  assert.equal(share.recordClaim(cfg, 't1', 'uid-b'), false);
  assert.equal(share.recordClaim(cfg, 'unknown', 'uid-b'), false);
});

test('recordUnshare drops both the ownership record and the single-task rule', () => {
  const cfg = config({ taskIds: { t1: true }, items: { t1: { ownerUid: 'uid-a', sharedAt: 1 } } });
  assert.equal(share.recordUnshare(cfg, 't1'), true);
  assert.equal(cfg.items.t1, undefined);
  assert.equal(cfg.taskIds.t1, undefined);
  assert.equal(share.recordUnshare(cfg, 't1'), false);
});

test('describeShare only lists live tasks that still match a rule', () => {
  const cfg = config({ enabled: true, allTasks: true, items: { t1: { ownerUid: 'uid-a', sharedAt: 1 } } });
  const rows = [row('t1', 'uid-b'), row('t2', 'uid-b'), row('t3', 'uid-b', { deleted_at: 1 })];
  const summary = share.describeShare(cfg, rows);
  assert.equal(summary.enabled, true);
  assert.equal(summary.allTasks, true);
  assert.deepEqual(summary.sharedIds, ['t1', 't2']);
  assert.deepEqual(summary.owners.t1, { ownerUid: 'uid-a', currentUid: 'uid-b' });
  assert.deepEqual(summary.owners.t2, { ownerUid: '', currentUid: 'uid-b' });
  assert.deepEqual(summary.tracked, ['t1']);
});
