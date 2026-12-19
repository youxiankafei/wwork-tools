'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const lib = require('../scripts/lib.js');
const autoRotate = require('../scripts/auto-rotate.js');

function tempDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'workdaddy-legacy-'));
}

function readSource(relative) {
  return fs.readFileSync(path.join(__dirname, '..', 'scripts', relative), 'utf8');
}

test('treats legacy as a placeholder uid, not an account', () => {
  assert.equal(lib.isPlaceholderAuthUid('legacy'), true);
  assert.equal(lib.isPlaceholderAuthUid(' legacy '), true);
  assert.equal(lib.isPlaceholderAuthUid('legacy-two'), false);
  assert.equal(lib.isPlaceholderAuthUid('90b9bc07-fe83-4e34-ab73-1266668db162'), false);
  assert.equal(lib.isPlaceholderAuthUid(''), false);
  assert.equal(lib.isPlaceholderAuthUid(null), false);
  assert.equal(lib.isPlaceholderAuthUid(undefined), false);
});

test('updateMeta refuses to write the placeholder into meta.json', (t) => {
  const dir = tempDataDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  lib.updateMeta(dir, { accountId: 'legacy', uid: 'legacy', nickname: 'legacy' });
  const metaFile = path.join(dir, 'meta.json');
  const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : {};
  assert.equal(Object.prototype.hasOwnProperty.call(meta.accounts || {}, 'legacy'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(meta.accountIdentities || {}, 'legacy'), false);

  lib.updateMeta(dir, { accountId: 'u-real', uid: 'u-real', nickname: 'Real' });
  const after = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  assert.equal(after.accounts['u-real'].nickname, 'Real');
});

test('listAccounts hides a leftover legacy.info backup', (t) => {
  const dir = tempDataDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const accounts = lib.accountsDir(dir);
  fs.mkdirSync(accounts, { recursive: true });
  fs.writeFileSync(path.join(accounts, 'legacy.info'), '{"account":{"uid":"legacy"}}');
  fs.writeFileSync(path.join(accounts, 'a-real-uid.info'), '{"account":{"uid":"a-real-uid"}}');

  const uids = lib.listAccounts(dir).map((item) => item.uid);
  assert.deepEqual(uids, ['a-real-uid']);
});

test('recordSwitch never records the placeholder uid', () => {
  const stats = autoRotate.recordSwitch({}, 'legacy', 'target-uid', 1000);
  assert.equal(Object.prototype.hasOwnProperty.call(stats, 'legacy'), false);
  assert.equal(stats['target-uid'].lastInAt, 1000);

  const reverse = autoRotate.recordSwitch(stats, 'target-uid', 'legacy', 2000);
  assert.equal(Object.prototype.hasOwnProperty.call(reverse, 'legacy'), false);
  assert.equal(reverse['target-uid'].lastOutAt, 2000);
});

test('backupCurrent skips placeholder records before writing any backup', () => {
  const source = readSource('lib.js');
  const body = source.slice(source.indexOf('function backupCurrent('), source.indexOf('function resolveAuthTarget('));
  assert.match(body, /if \(isPlaceholderAuthUid\(record\.accountId \|\| record\.uid\)\) continue;/);
  assert.match(body, /if \(!info\) continue;/);
});

test('key lookup failure names the candidate paths instead of a generic message', () => {
  const source = readSource('lib.js');
  assert.match(source, /所有取钥候选路径均不存在: /);
  assert.doesNotMatch(source, /let lastErr = '未找到 WorkBuddy 可执行文件';/);
  // 每个失败周期最多 4 条逐字段解密失败日志
  assert.match(source, /WD_COMPAT\.decFail <= 4/);
});

test('daemon treats the placeholder as logged out', () => {
  const source = readSource('daemon.js');
  const body = source.slice(source.indexOf('function currentAccount('), source.indexOf('function readCurrentAutomations('));
  assert.match(body, /isPlaceholderAuthUid\(c\.accountId \|\| c\.uid\)\) return null;/);
  assert.match(source, /if \(!info\.backedUp\)/);
});
