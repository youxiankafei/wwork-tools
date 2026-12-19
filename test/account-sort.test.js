'use strict';

// 账号页排序契约：当前账号不再置顶；先按「24 小时内即将过期积分」降序，同额再按最近到期升序。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const inject = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'inject.js'), 'utf8');

test('account list sorts by credit expiry without pinning the current account', () => {
  // sortAccountsByCreditExpiry：置顶条件必须移除，只保留到期时间 + 稳定序
  const start = inject.indexOf('function sortAccountsByCreditExpiry(preserveOrder)');
  assert.ok(start >= 0, 'sortAccountsByCreditExpiry must exist');
  const body = inject.slice(start, inject.indexOf('function reorderAccountCards', start));
  assert.ok(body.indexOf('a.isCurrent ? -1 : 1') === -1,
    'current account must not be pinned to the top');
  assert.match(body, /soon: typeof expiringSoonCredits === 'function' && account && Array\.isArray\(account\.creditSegments\) \? expiringSoonCredits\(account\.creditSegments\) : 0/,
    '24h 即将过期合计必须在 map 阶段预计算（段外符号要 typeof 守卫，沙箱切片里可见）');
  assert.ok(body.indexOf('b.soon - a.soon') >= 0 && body.indexOf('b.soon - a.soon') < body.indexOf('a.expiresAt - b.expiresAt'),
    '24 小时内即将过期积分多的排在最近到期时间之前');
  assert.match(body, /a\.expiresAt - b\.expiresAt/, 'must sort by nearest credit expiry ascending');
  // render()：去置顶，按到期时间
  const renderStart = inject.indexOf('function render(data)');
  const renderBody = inject.slice(renderStart, inject.indexOf('state.creditRemaining', renderStart));
  assert.ok(renderBody.indexOf('leftIsCurrent ? -1 : 1') === -1, 'render must not pin current account');
  assert.match(renderBody, /if \(!previous\.length \|\| !state\.open \|\| currentChanged\) sortAccountsByCreditExpiry\(\)/,
    'initial or hidden render sorts by expiry; visible cached rows retain their order');
});
