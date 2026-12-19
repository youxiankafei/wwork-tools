'use strict';
// 「账号管理」账号名过滤输入框守卫：
//   1) 源码结构 —— 输入框位于「总积分」组之后、右侧操作按钮之前；文案使用中文单语；
//      样式覆盖隐藏/空态/亮暗主题；render 重建列表后恢复过滤状态。
//   2) 行为 —— 按 nickname 子串匹配（大小写不敏感、忽略首尾空白），只改 DOM 显隐，
//      不改动 state.accounts；全部不匹配时给出空态提示。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../scripts/inject.js'), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));

const FILTER_BLOCK_START = '    // 账号名过滤：输入词存在 state.accountFilter';

// ---------- 行为沙箱：只注入过滤相关函数段 ----------
function classListStub() {
  const set = new Set();
  return {
    add() { for (const name of arguments) set.add(name); },
    remove() { for (const name of arguments) set.delete(name); },
    toggle(name, force) {
      if (force === undefined ? !set.has(name) : force) set.add(name);
      else set.delete(name);
    },
    contains(name) { return set.has(name); },
  };
}

function makeNode(tag, className) {
  const self = {
    tagName: tag,
    className: className || '',
    children: [],
    attrs: {},
    hidden: false,
    classList: classListStub(),
    setAttribute(key, value) { this.attrs[key] = value; },
    getAttribute(key) { return this.attrs[key]; },
    appendChild(child) { this.children = this.children.filter(value => value !== child); this.children.push(child); },
    insertBefore(child) { this.appendChild(child); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  Object.defineProperty(self, 'innerHTML', {
    get() { return this.html || ''; },
    set(value) { this.children = []; this.html = value; },
  });
  return self;
}

function harness(accounts) {
  const cards = accounts.map(account => {
    const card = makeNode('div', 'wbs-card');
    card.setAttribute('data-uid', account.uid);
    return card;
  });
  const list = makeNode('div', 'wbs-acct-list');
  cards.forEach(card => list.appendChild(card));
  list.querySelector = selector => (selector === '.wbs-filter-empty'
    ? (list.children.filter(child => child.className.indexOf('wbs-filter-empty') !== -1)[0] || null)
    : null);
  list.querySelectorAll = selector => (selector === '.wbs-card'
    ? list.children.filter(child => child.className.indexOf('wbs-card') === 0)
    : []);

  const accountsPane = makeNode('div', 'wbs-pane');
  accountsPane.appendChild(list);
  accountsPane.querySelector = selector => (selector === '.wbs-acct-list' ? list : null);

  const ctx = vm.createContext({
    accountsPane,
    state: { accounts: accounts.map(account => Object.assign({}, account)), accountFilter: '' },
    el: (tag, className, text) => { const node = makeNode(tag, className); node.text = text; return node; },
  });
  vm.runInContext(section(FILTER_BLOCK_START, '    function render(data)'), ctx);

  const visibleUids = () => cards
    .filter(card => !card.classList.contains('wbs-filtered-out'))
    .map(card => card.getAttribute('data-uid'));
  const emptyNode = () => list.children.filter(child => child.className.indexOf('wbs-filter-empty') !== -1)[0] || null;

  return { ctx, list, cards, visibleUids, emptyNode };
}

// ---------- 行为 ----------
test('按账号名子串过滤，只隐藏不匹配的卡片', () => {
  const h = harness([
    { uid: 'a', nickname: '张三' },
    { uid: 'b', nickname: '李四' },
    { uid: 'c', nickname: '张伟' },
  ]);
  h.ctx.state.accountFilter = '张';
  h.ctx.applyAccountFilter();
  assert.deepEqual(h.visibleUids(), ['a', 'c']);
});

test('过滤不区分大小写并忽略首尾空白', () => {
  const h = harness([
    { uid: 'a', nickname: 'Alice' },
    { uid: 'b', nickname: 'bob' },
  ]);
  h.ctx.state.accountFilter = '  ALICE  ';
  h.ctx.applyAccountFilter();
  assert.deepEqual(h.visibleUids(), ['a']);
});

test('清空过滤词后全部卡片恢复显示，空态提示收起', () => {
  const h = harness([{ uid: 'a', nickname: '张三' }, { uid: 'b', nickname: '李四' }]);
  h.ctx.state.accountFilter = '张三';
  h.ctx.applyAccountFilter();
  assert.deepEqual(h.visibleUids(), ['a']);
  h.ctx.state.accountFilter = '';
  h.ctx.applyAccountFilter();
  assert.deepEqual(h.visibleUids(), ['a', 'b']);
  assert.equal(h.emptyNode(), null, '没有过滤词时不应残留空态提示');
});

test('全部不匹配时显示空态提示，且不改动 state.accounts', () => {
  const h = harness([{ uid: 'a', nickname: '张三' }, { uid: 'b', nickname: '李四' }]);
  const before = h.ctx.state.accounts.map(account => account.uid);
  h.ctx.state.accountFilter = '不存在';
  h.ctx.applyAccountFilter();
  assert.deepEqual(h.visibleUids(), []);
  const empty = h.emptyNode();
  assert.ok(empty, '应创建空态提示节点');
  assert.ok(empty.classList.contains('is-shown'), '空态提示应处于显示状态');
  assert.deepEqual(h.ctx.state.accounts.map(account => account.uid), before, '过滤不得增删 state.accounts');
});

test('无昵称的账号不会被非空过滤词匹配', () => {
  const h = harness([{ uid: 'a', nickname: '' }, { uid: 'b', nickname: '张三' }]);
  h.ctx.state.accountFilter = '张';
  h.ctx.applyAccountFilter();
  assert.deepEqual(h.visibleUids(), ['b']);
});

test('过滤只按账号名匹配，不按手机号或 UIN 匹配', () => {
  const h = harness([{ uid: 'a', nickname: '张三', phone: '13800000000', uin: '9001' }]);
  h.ctx.state.accountFilter = '13800000000';
  h.ctx.applyAccountFilter();
  assert.deepEqual(h.visibleUids(), [], '手机号不应参与账号名过滤');
});

// ---------- 源码结构 ----------
test('过滤输入框位于「总积分」组之后、右侧操作按钮之前', () => {
  const totalIndex = source.indexOf('<strong id="wbs-acct-total">');
  const filterIndex = source.indexOf('id="wbs-acct-filter"');
  const actionsIndex = source.indexOf('<div class="wbs-acct-actions">');
  assert.ok(totalIndex > -1 && filterIndex > -1 && actionsIndex > -1, '三处锚点都必须存在');
  assert.ok(filterIndex > totalIndex, '过滤输入框必须排在「总积分」之后');
  assert.ok(filterIndex < actionsIndex, '过滤输入框属于左侧汇总区，应排在右侧操作按钮之前');
});

test('输入框是文本类型且带可访问名称与占位提示', () => {
  const block = section('        \'<span class="wbs-acct-filter">\'', '\'</div>\' +\n        \'<div class="wbs-acct-actions">\'');
  assert.match(block, /type="text"/);
  assert.match(block, /placeholder="过滤账号名"/);
  assert.match(block, /aria-label="过滤账号名"/);
  assert.match(block, /id="wbs-acct-filter"/);
  assert.match(block, /data-act="filter-clear"/);
  assert.match(block, /hidden>/);
});

test('账号页初始化时装配过滤输入框', () => {
  assert.match(source, /setupModelRateLimitPopover\(\);\s*\n\s*setupAccountNameFilter\(\);/);
  assert.match(source, /input\.addEventListener\('input'/);
  assert.match(source, /event\.stopPropagation\(\)/, '输入期间必须阻断面板键盘快捷键');
});

test('列表重建后恢复过滤状态，增量刷新不重建 DOM', () => {
  const renderBody = section('    function render(data)', '    function maskAccountName(');
  assert.match(renderBody, /applyAccountFilter/);
});

test('过滤只匹配 nickname，且不写回 state.accounts', () => {
  const matchFn = section('    function accountFilterMatches(', '    function updateAccountFilterClear(');
  assert.match(matchFn, /account\.nickname/);
  assert.ok(!/account\.phone/.test(matchFn), '不应按手机号过滤');
  assert.ok(!/account\.uin/.test(matchFn), '不应按 UIN 过滤');
  const applyFn = section('    function applyAccountFilter()', '    function setupAccountNameFilter()');
  assert.ok(!/state\.accounts\s*=/.test(applyFn), '过滤不得整体替换 state.accounts');
  assert.ok(!/state\.accounts\.(splice|push|pop|shift|unshift)/.test(applyFn), '过滤不得增删 state.accounts');
});

test('过滤样式覆盖隐藏、空态与约 10 字符宽度', () => {
  assert.ok(source.includes("'.wbs-card.wbs-filtered-out{display:none}'"), '不匹配卡片必须有隐藏样式');
  assert.ok(source.includes('.wbs-filter-empty.is-shown{display:block}'), '空态提示必须有显示样式');
  assert.match(source, /'\.wbs-acct-filter\{[^']*width:140px/, '输入框宽度应约 10 个字符');
  assert.match(source, /\.wbs-acct-filter-input:focus-visible\{outline:2px solid var\(--wb-accent-blue/);
  assert.match(source, /html\.cb-dark[^{]*\.wbs-acct-filter-input\{/, '必须有暗色主题覆盖');
});

test('过滤相关文案使用中文单语', () => {
  for (const text of ['过滤账号名', '输入内容按账号名过滤', '清除过滤', '没有匹配的账号']) {
    assert.ok(source.includes(text), '缺少文案：' + text);
  }
});

test('原有汇总区未被替换（账号数、总积分、汇总与限流按钮仍在）', () => {
  assert.ok(source.includes('id="wbs-acct-count"'), '账号数必须保留');
  assert.ok(source.includes('id="wbs-acct-total"'), '总积分必须保留');
  assert.ok(source.includes('data-act="credit-summary"'), '积分汇总按钮必须保留');
  assert.ok(source.includes('data-act="model-rate-limit-summary"'), '模型限流按钮必须保留');
});
