'use strict';
// 「按切换顺序」排序方式 + 账号卡片「上一次切换」时间 守卫。
//   1) 行为 —— lib.recordAccountSwitch 的顺序轮转（新账号排第一、上一个被切换的移到末尾、
//      其余保持相对顺序）与 lastSwitchAt 记录；非 recent 模式不重排；未知账号不落盘。
//   2) 源码结构 —— lib 暴露 recent 模式与 recordAccountSwitch；daemon 在切换成功后记录；
//      inject 账号设置含该选项、卡片在「有效期至」之后显示「上一次切换」、文案使用中文单语。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const lib = require('../scripts/lib.js');

const normalizeEol = (text) => text.replace(/\r\n/g, '\n');
const inject = normalizeEol(fs.readFileSync(path.join(__dirname, '../scripts/inject.js'), 'utf8'));
const daemon = normalizeEol(fs.readFileSync(path.join(__dirname, '../scripts/daemon.js'), 'utf8'));
const libSource = normalizeEol(fs.readFileSync(path.join(__dirname, '../scripts/lib.js'), 'utf8'));

function fixture(t, uids) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-switch-order-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(lib.accountsDir(dir), { recursive: true });
  for (const uid of uids) fs.writeFileSync(path.join(lib.accountsDir(dir), uid + '.info'), '{}');
  return dir;
}

// 面板的展示顺序：有 sort 的按 sort 升序，无 sort 的排在末尾（与 inject 的排序分支一致）。
const orderOf = (dir) => lib.listAccounts(dir)
  .slice()
  .sort((a, b) => {
    const left = a.sort > 0 ? a.sort : Infinity;
    const right = b.sort > 0 ? b.sort : Infinity;
    return left === right ? 0 : left - right;
  })
  .map((account) => account.uid);

// ---------- 行为 ----------
test('按切换顺序：新切换的账号排第一，上一个被切换的账号移到末尾', (t) => {
  const dir = fixture(t, ['x', 'y', 'z', 'a', 'b', 'c']);
  lib.setAccountOrder(dir, { mode: 'recent', uids: ['x', 'y', 'z', 'a', 'b', 'c'] });
  assert.deepEqual(orderOf(dir), ['x', 'y', 'z', 'a', 'b', 'c']);

  lib.recordAccountSwitch(dir, 'a');
  assert.deepEqual(orderOf(dir), ['a', 'x', 'y', 'z', 'b', 'c'], '第一次切换只把 A 提到第一');

  lib.recordAccountSwitch(dir, 'b');
  assert.deepEqual(orderOf(dir), ['b', 'x', 'y', 'z', 'c', 'a'], 'B 排第一，A 移到末尾');

  lib.recordAccountSwitch(dir, 'c');
  const finalOrder = orderOf(dir);
  assert.deepEqual(finalOrder, ['c', 'x', 'y', 'z', 'a', 'b'], 'C 排第一，B 移到末尾');
  assert.equal(finalOrder[finalOrder.length - 2], 'a', 'A 应变成倒数第二位');
});

test('每次切换都刷新该账号的「上一次切换」时间', (t) => {
  const dir = fixture(t, ['a', 'b']);
  lib.setAccountOrder(dir, { mode: 'expiry', uids: ['a', 'b'] });
  const before = Date.now();
  const first = lib.recordAccountSwitch(dir, 'a');
  assert.ok(first && Number.isFinite(first.lastSwitchAt), '应返回切换时间戳');
  assert.ok(first.lastSwitchAt >= before);
  const listed = lib.listAccounts(dir);
  assert.equal(listed.find((account) => account.uid === 'a').lastSwitchAt, first.lastSwitchAt);
  assert.equal(listed.find((account) => account.uid === 'b').lastSwitchAt, null, '未切换过的账号没有时间');
});

test('expiry / fixed 模式下切换只记录时间，不重排顺序', (t) => {
  const dir = fixture(t, ['x', 'y', 'z']);
  for (const mode of ['expiry', 'fixed']) {
    lib.setAccountOrder(dir, { mode, uids: ['x', 'y', 'z'] });
    lib.recordAccountSwitch(dir, 'z');
    assert.deepEqual(orderOf(dir), ['x', 'y', 'z'], mode + ' 模式不得重排');
    assert.ok(lib.listAccounts(dir).find((account) => account.uid === 'z').lastSwitchAt > 0);
  }
});

test('连续切换到同一账号不会打乱其余顺序', (t) => {
  const dir = fixture(t, ['x', 'y', 'z']);
  lib.setAccountOrder(dir, { mode: 'recent', uids: ['x', 'y', 'z'] });
  lib.recordAccountSwitch(dir, 'y');
  assert.deepEqual(orderOf(dir), ['y', 'x', 'z']);
  lib.recordAccountSwitch(dir, 'y');
  assert.deepEqual(orderOf(dir), ['y', 'x', 'z'], '重复切换同一账号应保持稳定');
});

test('不存在的账号不会被记录，也不会污染元数据', (t) => {
  const dir = fixture(t, ['x', 'y']);
  lib.setAccountOrder(dir, { mode: 'recent', uids: ['x', 'y'] });
  assert.equal(lib.recordAccountSwitch(dir, 'ghost'), null);
  assert.equal(lib.recordAccountSwitch(dir, ''), null);
  assert.deepEqual(orderOf(dir), ['x', 'y']);
  const meta = JSON.parse(fs.readFileSync(lib.metaFile(dir), 'utf8'));
  assert.ok(!meta.accounts.ghost, '不得为未知账号写入元数据');
});

test('三种排序方式共用同一份 sort 元数据，可自由来回切换', (t) => {
  const dir = fixture(t, ['a', 'b', 'c']);
  lib.setAccountOrder(dir, { mode: 'fixed', uids: ['c', 'b', 'a'] });
  assert.deepEqual(orderOf(dir), ['c', 'b', 'a']);
  lib.setAccountOrder(dir, { mode: 'recent', uids: orderOf(dir) });
  lib.recordAccountSwitch(dir, 'b');
  assert.deepEqual(orderOf(dir), ['b', 'c', 'a']);
  lib.setAccountOrder(dir, { mode: 'expiry', uids: orderOf(dir) });
  assert.equal(lib.getAccountOrder(dir).mode, 'expiry');
  assert.deepEqual(orderOf(dir), ['b', 'c', 'a'], '切到按积分到期时间不应丢失已保存的 sort');
  assert.throws(() => lib.setAccountOrder(dir, { mode: 'recent', uids: ['a', 'a'] }), /排序/);
});

test('登录备份刷新（updateMeta）不得抹掉「上一次切换」时间', (t) => {
  const dir = fixture(t, ['a', 'b']);
  lib.setAccountOrder(dir, { mode: 'recent', uids: ['a', 'b'] });
  const at = lib.recordAccountSwitch(dir, 'a').lastSwitchAt;
  assert.ok(at > 0);
  // backupCurrent / backupAuthFile 每次登录文件变化（含页面刷新、切换账号）都会走 updateMeta，
  // 而 updateMeta 是按白名单重建条目的 —— lastSwitchAt 必须原样保留，否则卡片永远显示不出时间。
  lib.updateMeta(dir, { uid: 'a', nickname: 'refreshed' }, { preserveBinding: true });
  assert.equal(lib.listAccounts(dir).find((x) => x.uid === 'a').lastSwitchAt, at, 'preserveBinding 刷新后时间被抹掉了');
  lib.updateMeta(dir, { uid: 'a', nickname: 'refreshed-again' });
  assert.equal(lib.listAccounts(dir).find((x) => x.uid === 'a').lastSwitchAt, at, '普通刷新后时间被抹掉了');
  assert.deepEqual(orderOf(dir), ['a', 'b'], '顺序也要活下来');
});

test('完整切换链路（记录 → 备份刷新）后每个账号的时间都还在', (t) => {
  const dir = fixture(t, ['x', 'y', 'z']);
  lib.setAccountOrder(dir, { mode: 'recent', uids: ['x', 'y', 'z'] });
  for (const uid of ['x', 'y', 'z']) {
    lib.recordAccountSwitch(dir, uid);
    lib.updateMeta(dir, { uid, nickname: uid }, { preserveBinding: true });
  }
  const listed = lib.listAccounts(dir);
  for (const uid of ['x', 'y', 'z']) {
    assert.ok(listed.find((account) => account.uid === uid).lastSwitchAt > 0, uid + ' 的「上一次切换」时间被抹掉了');
  }
  assert.deepEqual(orderOf(dir), ['z', 'x', 'y']);
});

// ---------- 源码结构 ----------
test('lib：排序模式含 recent，切换记录会轮转顺序并透出 lastSwitchAt', () => {
  assert.match(libSource, /const ACCOUNT_ORDER_MODES = \['expiry', 'fixed', 'recent'\]/);
  assert.match(libSource, /function recordAccountSwitch\(dataDir, uid\)/);
  assert.match(libSource, /\n  recordAccountSwitch,/);
  assert.match(libSource, /function applyRecentSwitchOrder\(meta, dataDir, uid\)/);
  assert.match(libSource, /lastSwitchAt: Number\.isFinite\(savedSwitchAt\) \? savedSwitchAt : null/);
});

test('lib：updateMeta 的白名单重建必须保留 lastSwitchAt', () => {
  const updateMetaBody = libSource.slice(
    libSource.indexOf('function updateMeta(dataDir, info'),
    libSource.indexOf('function backupAuthFile(dataDir, file')
  );
  // 先剥掉行注释：把保留行注释掉不算数（行为用例 7/8 也会同时报红）。
  const code = updateMetaBody.replace(/^\s*\/\/.*$/gm, '');
  assert.match(code, /if \(Number\.isFinite\(prev\.lastSwitchAt\)\) next\.lastSwitchAt = prev\.lastSwitchAt;/);
  // 上游 1.2.20 起 meta.accounts 的 key 改为 accountId（id），写回语句随之变化。
  assert.ok(code.indexOf('next.lastSwitchAt = prev.lastSwitchAt') < code.indexOf('meta.accounts[id] = next'),
    '保留动作必须发生在条目写回之前');
});

test('daemon：切换成功后记录，且 DAEMON_VERSION 已递增', () => {
  assert.match(daemon, /function noteAccountSwitch\(uid\)/);
  assert.match(daemon, /recordAccountSwitch,\n\} = require\('\.\/lib\.js'\)/);
  const switches = daemon.match(/noteAccountSwitch\(uid\);/g) || [];
  assert.ok(switches.length >= 2, '原生切换与文件切换两条路径都要记录（实际 ' + switches.length + ' 处）');
  const version = /const DAEMON_VERSION = '(\d+)\.(\d+)\.(\d+)'/.exec(daemon);
  assert.ok(version, 'DAEMON_VERSION 必须存在');
  const numeric = Number(version[2]) * 1000 + Number(version[3]);
  assert.ok(numeric >= 2198, 'DAEMON_VERSION 必须 >= 1.2.198（实际 ' + version[0] + '）');
  // BUILD_ID 必须跟着 DAEMON_VERSION 走 —— 否则 launcher 判定不出新旧，不会替换旧 daemon。
  assert.ok(daemon.includes("const DAEMON_BUILD_ID = 'release-" + version[1] + '.' + version[2] + '.' + version[3] + '-'),
    'DAEMON_BUILD_ID 必须与 DAEMON_VERSION 同版本');
});

test('inject：账号设置含「按切换顺序」选项，且排序分支支持 recent', () => {
  assert.match(inject, /name="wbs-account-order" value="recent">按切换顺序</);
  assert.match(inject, /var savedOrderMode = state\.accountOrder && state\.accountOrder\.mode;/);
  const branches = inject.match(/orderMode === 'fixed' \|\| orderMode === 'recent'/g) || [];
  assert.ok(branches.length >= 2, '账号列表与会话账号下拉都要支持 recent（实际 ' + branches.length + ' 处）');
});

test('inject：卡片在「有效期至」之后新增「上一次切换」行', () => {
  assert.match(inject, /class="wbs-mi wbs-switch-row"><span class="wbs-lbl">上一次切换<\/span><span class="wbs-val">/);
  const tokenIndex = inject.indexOf('有效期至</span>');
  const switchIndex = inject.indexOf('wbs-switch-row');
  assert.ok(tokenIndex > -1 && switchIndex > -1, '两处锚点都必须存在');
  assert.ok(switchIndex > tokenIndex, '「上一次切换」必须排在「有效期至」之后');
  assert.match(inject, /typeof fmtDateTime === 'function' \? fmtDateTime\(a\.lastSwitchAt\) : '-'/);
  assert.match(inject, /a\.lastSwitchAt \|\| 0/, '切换时间变化需要触发卡片重建');
  assert.match(inject, /\.wbs-switch-row\{margin-bottom:8px\}/);
});

test('inject：新增文案使用中文单语', () => {
  assert.ok(inject.includes('按切换顺序'), '缺少「按切换顺序」');
  assert.ok(inject.includes('上一次切换'), '缺少「上一次切换」');
});
