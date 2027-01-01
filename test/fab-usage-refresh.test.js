'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const daemon = fs.readFileSync(path.join(root, 'scripts', 'daemon.js'), 'utf8');
const inject = fs.readFileSync(path.join(root, 'scripts', 'inject.js'), 'utf8');

// 只切 creditUsageSyncTimer 回调，避免 /api/credits 里的 fetchCredits 调用造成假阳性。
function timerSource() {
  const start = daemon.indexOf('const creditUsageSyncTimer = setInterval(');
  assert.ok(start >= 0, '缺少 creditUsageSyncTimer');
  const end = daemon.indexOf('}, 60000);', start);
  assert.ok(end > start, 'creditUsageSyncTimer 未在预期收尾');
  return daemon.slice(start, end).replace(/\r\n/g, '\n');
}

test('60s 定时同步同时刷新今日用量与即将过期积分段', () => {
  const src = timerSource();
  assert.match(src, /setInterval\(\(\) =>/);
  assert.match(src, /syncCurrentCreditUsage\(uid, token\)/);
  assert.match(src, /fetchCredits\(token, account \|\| \{\}\)/);
  assert.match(src, /accountCreditCache\.set\(uid, result\)/);
});

test('积分段刷新失败不影响今日用量同步', () => {
  const src = timerSource();
  assert.match(src, /if \(result && Array\.isArray\(result\.segments\) && !result\.meterError && !result\.packageError\) accountCreditCache\.set\(uid, result\)/);
  assert.match(src, /fetchCredits\(token, account \|\| \{\}\)\.then\(/);
  assert.match(src, /\.catch\(\(error\) => log\('\[credits\] 定时刷新积分段失败: ' \+ formatFetchFailure\(error\)\)\)/);
  const usageLine = src.indexOf('syncCurrentCreditUsage(uid, token)');
  const creditLine = src.indexOf('fetchCredits(token, account');
  assert.ok(usageLine >= 0 && creditLine > usageLine);
});

test('切号中与身份过期的守卫仍在积分段刷新之前', () => {
  const src = timerSource();
  const switchGuard = src.indexOf('if (accountSwitchInProgress) return;');
  const expiredGuard = src.indexOf('if (!uid || isAccountIdentityExpired(acct)) return;');
  const creditLine = src.indexOf('fetchCredits(token, account');
  assert.ok(switchGuard >= 0 && expiredGuard > switchGuard && creditLine > expiredGuard);
});

test('daemon 行为变更后递增版本号与构建标识', () => {
  assert.match(daemon, /const DAEMON_VERSION = '1\.2\.275';/);
  assert.match(daemon, /const DAEMON_BUILD_ID = 'release-1\.2\.275-[^']*';/);
});

test('前端 60s 轮询契约不变', () => {
  assert.match(inject, /api\('\/api\/accounts'\)/);
  assert.match(inject, /setBuildInterval\(function \(\) \{ if \(!state\.open\) refreshFabUsage\(\); \}, 60000\)/);
});
