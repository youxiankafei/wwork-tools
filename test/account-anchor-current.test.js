'use strict';
// 「打开账号面板锚定当前账号」：
//   1) 源码结构 —— 三处入口（panel 打开、切回账号 tab）都走 revealCurrentAccountCardSoon；
//   2) 行为 —— 有 .wbs-card.cur 时把它滚到列表垂直居中，无卡/列表未布局/不是账号 tab 时不动 scrollTop。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../scripts/inject.js'), 'utf8');
const BLOCK_START = '    // 账号按积分到期排序，当前账号常在列表中后段';
const BLOCK_END = '    function switchTab(name) {';

function classList(active) {
  const set = new Set(active ? ['active'] : []);
  return {
    contains: name => set.has(name),
    toggle(name, force) { if (force) set.add(name); else set.delete(name); },
    add: name => set.add(name),
  };
}

function run({ hasCard = true, listHeight = 400, cardTop = 600, cardHeight = 80, pinned = false, accountActive = true }) {
  const list = {
    scrollTop: pinned ? 120 : 0,
    scrollHeight: 2000,
    clientHeight: listHeight,
    getBoundingClientRect: () => ({ top: 0, height: listHeight }),
    querySelector: sel => (sel === '.wbs-card.cur' && hasCard
      ? { getBoundingClientRect: () => ({ top: cardTop, height: cardHeight }) }
      : null),
  };
  const pane = { classList: classList(accountActive) };
  const context = {
    accountsPane: { querySelector: sel => (sel === '.wbs-acct-list' ? list : null) },
    root: { querySelector: sel => (sel === '.wbs-pane[data-pane="account"]' ? pane : null) },
    requestAnimationFrame: fn => fn(),
    setTimeout: () => {},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf(BLOCK_START), source.indexOf(BLOCK_END)), context);
  context.revealCurrentAccountCardSoon();
  return list.scrollTop;
}

test('打开面板时把当前账号卡片滚到列表垂直居中', () => {
  // delta = 600 - 0 - (400 - 80) / 2 = 440
  assert.equal(run({}), 440);
});

test('当前卡片已在视口上方时回滚到顶部而不是负数', () => {
  // delta = 100 - 0 - 160 = -60，从 0 起算夹到 0
  assert.equal(run({ cardTop: 100 }), 0);
});

test('列表里没有当前账号卡片时不动滚动位置', () => {
  assert.equal(run({ hasCard: false, pinned: true }), 120);
});

test('列表尚未布局（高度 0）时不动滚动位置', () => {
  assert.equal(run({ listHeight: 0, pinned: true }), 120);
});

test('当前不在账号 tab 时不动滚动位置', () => {
  assert.equal(run({ accountActive: false, pinned: true }), 120);
});

test('面板打开与切回账号 tab 两个入口都接入了锚定', () => {
  assert.match(source, /if \(typeof revealCurrentAccountCardSoon === 'function'\) revealCurrentAccountCardSoon\(\);/);
  assert.match(source, /if \(name === 'account' && typeof revealCurrentAccountCardSoon === 'function'\) revealCurrentAccountCardSoon\(\);/);
});
