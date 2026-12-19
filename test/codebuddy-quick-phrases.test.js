'use strict';

// CodeDaddy 快捷短语守卫：
// CodeBuddy 保留 `enhance: false`（不开启暂存提示词/消息索引/用量汇总/分支），
// 但通过独立能力位 `quickPhrases` 开放「输入框下方快捷指令按钮 + 面板管理页」。
// 这些断言防止后续同步上游时把 quickPhrases 的放行分支一并回退成 enhance 门控。

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { PROFILES } = require('../scripts/profiles.js');
const inject = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'inject.js'), 'utf8');

function section(startNeedle, endNeedle) {
  const start = inject.indexOf(startNeedle);
  assert.ok(start >= 0, `missing section start: ${startNeedle}`);
  const end = inject.indexOf(endNeedle, start);
  assert.ok(end > start, `missing section end: ${endNeedle}`);
  return inject.slice(start, end);
}

test('CodeDaddy keeps composer enhancements off but enables quick phrases only', () => {
  for (const id of ['codebuddy-cn', 'codebuddy-intl']) {
    const caps = PROFILES[id].capabilities;
    assert.equal(caps.quickPhrases, true, `${id} must enable quickPhrases`);
    assert.equal(caps.enhance, false, `${id} must keep other composer enhancements off`);
    assert.equal(caps.stashPrompt, false, `${id} must keep stash prompt off`);
    assert.equal(caps.nativeComposer, true);
  }
});

test('WorkBuddy profiles do not need the quickPhrases flag because enhance stays enabled', () => {
  for (const id of ['workbuddy-cn', 'workbuddy-ai']) {
    assert.notEqual(PROFILES[id].capabilities.enhance, false);
    assert.equal(PROFILES[id].capabilities.stashPrompt, true);
  }
});

test('quick phrase composer button is not removed by the enhance gate', () => {
  // 悬浮菜单、显隐同步、操作栏监听都必须放行 quickPhrases。
  assert.match(inject, /if \(CAPS\.enhance === false && !CAPS\.quickPhrases\) \{/);
  assert.match(inject, /if \(!alive \|\| \(CAPS\.enhance === false && !CAPS\.quickPhrases\)\) return;/);
  assert.match(inject, /if \(CAPS\.enhance !== false \|\| CAPS\.quickPhrases\) \{/);
  // 挂载悬浮菜单的守卫同样要放行（上游 1.2.20 起签名多了 onClose）。
  const mount = section('function mountExplorePopover(button, popup, onClose) {', 'mountPersistentOverlay(popup);');
  assert.match(mount, /CAPS\.enhance === false && !CAPS\.quickPhrases/);
});

test('stash button stays hidden on CodeDaddy even when the stash switch defaults to on', () => {
  assert.match(inject, /if \(CAPS\.stashPrompt !== false && shouldShowStash\(\) && sessState\.stash\) \{/);
  // 「暂存不可用」的样式规则不能连带隐藏同用 wbs-stash-inline 的快捷短语按钮。
  assert.match(inject, /\.wbs-root\.wbs-no-stash \.wbs-stash-inline:not\(\.wbs-explore-inline\)\{display:none !important\}/);
  assert.doesNotMatch(inject, /\.wbs-root\.wbs-no-stash \.wbs-stash-inline\{display:none !important\}/);
});

test('CodeDaddy keeps a quick phrase management page instead of dropping the enhance tab', () => {
  const tabGate = section('if (CAPS.enhance === false) {', '// ===== 暂存提示词');
  assert.match(tabGate, /if \(CAPS\.quickPhrases && enhanceTab && enhancePane\) \{/);
  assert.match(tabGate, /enhanceLabel\.textContent = '快捷短语'/);

  const pane = section('function buildEnhancePane() {', 'if (CAPS.enhance === \'composer\') {');
  assert.match(pane, /if \(CAPS\.enhance === false && CAPS\.quickPhrases\) \{/);
  assert.match(pane, /card\.id !== 'wbs-ac-card'/);
  assert.match(pane, /row\.querySelector\('#wbs-sess-phrase'\)/);
  assert.match(pane, /wireSessionControls\(\);/);
});

test('quick phrase page reuses the shared phrase list markup and Chinese copy', () => {
  // 管理页沿用既有列表容器，确保增删改/导入导出/批量全部可用。
  assert.match(inject, /id="wbs-qp-area"/);
  assert.match(inject, /id="wbs-qp-list"/);
  assert.match(inject, /'快捷短语'/);
});
