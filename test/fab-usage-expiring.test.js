'use strict';

// 浮球用量徽标守卫：显示「24小时即将过期 / 今日已使用 / 全账号即将过期」三值（spec 044 + 048）。
//
// 反向验证：把 setFabUsageText 改回只显示 todayUsage.used，本文件用例应当全红。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const inject = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'inject.js'), 'utf8');

// 函数体按缩进收尾（`\n    }`）切片：inject.js 是 CRLF，match 前先归一。
function fnSource(name) {
  const text = inject.replace(/\r\n/g, '\n');
  const start = text.indexOf('function ' + name + '(');
  assert.ok(start >= 0, `缺少 ${name}`);
  const rest = text.slice(start);
  const end = rest.search(/\n {4}\}/);
  assert.ok(end > 0, `${name} 未在预期缩进收尾`);
  return rest.slice(0, end + 6);
}

test('expiringSoonCredits 只累计未过期且 24 小时内到期的剩余积分', () => {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(fnSource('expiringSoonCredits'), sandbox);
  const f = sandbox.expiringSoonCredits;
  const now = Date.now();
  assert.equal(f([
    { remaining: 10.5, expiresAt: now + 3600 * 1000 },
    { remaining: 2.25, expiresAt: now + 23 * 3600 * 1000 },
    { remaining: 99, expiresAt: now + 25 * 3600 * 1000 },
    { remaining: 88, expiresAt: now - 1000 },
    { remaining: 0, expiresAt: now + 1000 },
  ]), 12.75);
  assert.equal(f([]), 0);
  assert.equal(f(null), 0);
});

test('totalExpiringSoon 汇总所有账号 24h 即将过期积分', () => {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(fnSource('expiringSoonCredits'), sandbox);
  vm.runInContext(fnSource('totalExpiringSoon'), sandbox);
  const f = sandbox.totalExpiringSoon;
  const now = Date.now();
  const acc = (segments) => ({ creditSegments: segments });
  assert.equal(f([
    acc([{ remaining: 10.5, expiresAt: now + 3600 * 1000 }]),
    acc([{ remaining: 2.25, expiresAt: now + 23 * 3600 * 1000 }]),
    acc([{ remaining: 99, expiresAt: now + 25 * 3600 * 1000 }]),
    acc([{ remaining: 88, expiresAt: now - 1000 }]),
  ]), 12.75);
  assert.equal(f([]), 0);
  assert.equal(f(null), 0);
  assert.equal(f([null, {}, acc(null)]), 0);
});

test('浮球徽标三段：即将过期 / 今日使用 / 全账号即将过期', () => {
  const src = fnSource('setFabUsageText').replace(/\r\n/g, '\n');
  assert.match(src, /function setFabUsageText\(account, accounts\)/);
  assert.match(src, /expiringSoonCredits\(account\.creditSegments\)/);
  assert.match(src, /totalExpiringSoon\(accounts\)/);
  assert.ok(src.includes(`node.innerHTML = '<span class="wbs-fab-usage-soon">' + soonText + '</span> / <span class="wbs-fab-usage-used">' + usedText + '</span> / <span class="wbs-fab-usage-total">' + totalText + '</span>'`));
  assert.match(inject, /\.wbs-fab-usage-soon\{color:#fff\}/);
  assert.match(inject, /\.wbs-fab-usage-used\{color:#ffd166\}/);
  assert.match(inject, /\.wbs-fab-usage-total\{color:#4ee98a\}/);
  assert.match(inject, /\.wbs-fab-usage\{position:absolute;left:50%;transform:translateX\(-50%\);/);
  assert.ok(src.includes("var soonText = expiring > 0 ? String(Math.round(expiring)) : '0'"));
  assert.ok(src.includes("var usedText = isFinite(used) ? String(Math.round(used)) : '0'"));
  assert.ok(src.includes("var totalText = expiringAll > 0 ? String(Math.round(expiringAll)) : '0'"));
  assert.match(src, /usage\.synced === true \? Number\(usage\.used\) : NaN/);
  // 任一段无数据记 0，整块不隐藏
  assert.match(src, /node\.hidden = false/);
});

test('三处调用点把全量 accounts 传给 setFabUsageText', () => {
  assert.match(inject, /setFabUsageText\(accounts\[i\], accounts\)/);
  assert.match(inject, /setFabUsageText\(null, accounts\)/);
  assert.match(inject, /setFabUsageText\(account, state\.accounts\)/);
  assert.equal(inject.includes('setFabUsageText(accounts[i].todayUsage)'), false);
  assert.equal(inject.includes('setFabUsageText(account && account.todayUsage)'), false);
});

test('fab title 说明三段含义', () => {
  assert.match(inject, /fab\.setAttribute\('title', WBS_BRAND \+/);
  assert.match(inject, /当前账号24小时即将过期/);
  assert.match(inject, /今日已使用/);
  assert.match(inject, /全部账号24小时即将过期/);
});
