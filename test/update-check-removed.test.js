'use strict';

// 「检查更新」已下线守卫。
//
// 版本更新当前只走本地编译，关于页不再提供自动/手动检查入口，也不再渲染「发现新版本」提示卡。
// 这里只钉「前端不再有入口与触发点」；daemon 侧 /api/update-check 接口保留（未删），
// 便于日后恢复时只需接回前端调用。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const inject = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'inject.js'), 'utf8');
const daemon = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'daemon.js'), 'utf8');

test('about pane no longer renders any update-check entry', () => {
  const start = inject.indexOf('function buildAboutPane()');
  const end = inject.indexOf('wireClientLaunchSettings();', start);
  assert.ok(start >= 0 && end > start, 'buildAboutPane 必须存在');
  const pane = inject.slice(start, end);
  for (const id of ['wbs-update-settings-card', 'wbs-update-auto', 'wbs-update-check-btn', 'wbs-update-card']) {
    assert.equal(pane.includes(id), false, `关于页不应再渲染 #${id}`);
  }
});

test('no update check is triggered on panel open or about build', () => {
  assert.equal(inject.includes('checkForUpdate('), false, 'inject.js 不应再调用 checkForUpdate');
  assert.equal(inject.includes('wireUpdateSettings'), false, 'inject.js 不应再有 wireUpdateSettings');
});

test('daemon keeps the update-check endpoint for future reuse', () => {
  assert.match(daemon, /p === '\/api\/update-check'/);
});
