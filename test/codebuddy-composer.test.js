'use strict';

// 1.2.204：CodeDaddy 的聊天输入框在 vscode-webview:// 的 iframe#active-frame 内，
// 与 workbench 页面跨源，inject.js 在主页面永远找不到它 —— 1.2.203 的按钮因此不显示。
// 本文件守卫「webview 桥接」这条独立链路，防止后续改动把它悄悄改回主页面查找。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const composer = require('../scripts/codebuddy-composer.js');

test('桥接模块导出工厂与注入源码', () => {
  assert.strictEqual(typeof composer.createCodeBuddyComposerBridge, 'function');
  assert.strictEqual(typeof composer.BRIDGE_SOURCE, 'string');
  assert.ok(composer.BRIDGE_SOURCE.length > 4000, '注入源码长度异常，疑似被截断');
});

test('注入源码是合法脚本（模板字面量转义未吃掉反斜杠）', () => {
  assert.doesNotThrow(() => new Function(composer.BRIDGE_SOURCE));
  // 曾经的坑：模板字面量里的 \d / \s 会被吞成 d / s，正则静默失效。
  assert.match(composer.BRIDGE_SOURCE, /\/rgba\?\\\(\(\\d\+\)/);
  assert.match(composer.BRIDGE_SOURCE, /\[\\uFEFF\\u200B\\u00A0\\s\]/);
});

test('桥接在 webview 的 active-frame 里定位输入框，而不是主页面', () => {
  const src = composer.BRIDGE_SOURCE;
  assert.match(src, /iframe#active-frame/);
  assert.match(src, /contentDocument/);
  assert.match(src, /_inputBottom_/);
  assert.match(src, /data-slate-editor/);
});

test('按钮插入到工具栏右侧图标组的最左侧（发送按钮之前）', () => {
  const src = composer.BRIDGE_SOURCE;
  assert.match(src, /var BTN_ID = 'wbs-cq-btn'/);
  // 上溯到工具栏直接子级后再插到该组首位，避免插进按钮包装层或落到 space-between 中间
  assert.match(src, /while \(anchor && anchor\.parentNode && anchor\.parentNode !== toolbar\) anchor = anchor\.parentNode/);
  assert.match(src, /anchor\.insertBefore\(wrap, anchor\.firstChild\)/);
  assert.match(src, /toolbar\.insertBefore\(wrap, anchor\)/);
});

test('悬浮菜单带「点击后发送 / 编辑 →」并支持点外部关闭', () => {
  const src = composer.BRIDGE_SOURCE;
  assert.match(src, /点击后发送/);
  assert.match(src, /编辑 →/);
  assert.match(src, /wbs-cq-open-phrases/);
  assert.match(src, /function onDocPointerDown/);
  assert.match(src, /addEventListener\('pointerdown', onDocPointerDown, true\)/);
});

test('发送链路：setInputText 写稿 → 等发送按钮可用 → 点官方按钮', () => {
  const src = composer.BRIDGE_SOURCE;
  assert.match(src, /typeof cur\.setInputText === 'function'/);
  assert.match(src, /api\.setInput\.setInputText\(text\)/);
  assert.match(src, /function clickButton\(/);
  assert.match(src, /button\.click\(\)/);
  // 回复中按钮会变「停止」，必须靠处理器特征排除，避免误中断生成
  assert.match(src, /handleStop\|stopGenerat\|stopRespond\|abort/);
  assert.match(src, /_disabled_/);
});

test('桥接幂等：重复注入先销毁旧实例，MutationObserver 负责重插', () => {
  const src = composer.BRIDGE_SOURCE;
  assert.match(src, /if \(prior && typeof prior\.destroy === 'function'\)/);
  assert.match(src, /new MutationObserver/);
  assert.match(src, /destroy: destroy/);
});

test('短语只能由 daemon 推送（webview 的 CSP 拦 connect-src，不能直连 127.0.0.1）', () => {
  const src = composer.BRIDGE_SOURCE;
  assert.doesNotMatch(src, /fetch\(/);
  assert.doesNotMatch(src, /XMLHttpRequest/);
  assert.match(src, /setPhrases: function \(list, enabled\)/);
});

test('daemon 只在 CodeBuddy + quickPhrases 的 profile 上启用桥接', () => {
  const daemon = read('scripts/daemon.js');
  assert.match(daemon, /const \{ createCodeBuddyComposerBridge \} = require\('\.\/codebuddy-composer\.js'\)/);
  assert.match(daemon, /const codeBuddyComposer = \(PROFILE\.kind === 'codebuddy' &&/);
  assert.match(daemon, /PROFILE\.capabilities\.quickPhrases === true\)/);
  assert.match(daemon, /getPort: \(\) => cdp\.port/);
});

test('daemon 在连接后启动、断线后停止、短语变更后推送', () => {
  const daemon = read('scripts/daemon.js');
  assert.match(daemon, /try \{ syncCodeBuddyComposerPhrases\(\); \} catch \(_\) \{\}/);
  assert.match(daemon, /codeBuddyComposer\.start\(\);/);
  assert.match(daemon, /if \(codeBuddyComposer\) codeBuddyComposer\.stop\(\);/);
  // writeSessionState 会被「源码片段沙箱测试」单独抽出来执行，那里没有这个辅助函数，
  // 必须走 typeof 守卫，否则 theme-restore-stability 直接 ReferenceError。
  assert.match(daemon, /if \(typeof syncCodeBuddyComposerPhrases === 'function'\) \{/);
  assert.match(daemon, /phrases: s\.wbs\[SESS_NS\]\.phrases,/);
  assert.match(daemon, /phraseEnabled: s\.wbs\[SESS_NS\]\.state\.phraseEnabled,/);
});

test('acSendPhrase 优先走 webview 桥接，失败再回退到主页面链路', () => {
  const daemon = read('scripts/daemon.js');
  const fn = daemon.slice(daemon.indexOf('async function acSendPhrase'), daemon.indexOf('async function selectAutomationModelById'));
  // 同样为沙箱测试加 typeof 守卫（acSendPhrase 也可能被单独抽取执行）
  assert.match(fn, /if \(typeof codeBuddyComposer !== 'undefined' && codeBuddyComposer && codeBuddyComposer\.available\(\)\)/);
  assert.match(fn, /mode: 'webview-bridge'/);
  assert.ok(fn.indexOf('codeBuddyComposer.sendPhrase') < fn.indexOf('sendStashToComposer'), '必须先尝试桥接');
  assert.match(fn, /return sendStashToComposer\(/);
});

test('面板侧接收「编辑 →」的 postMessage 并切到快捷短语页签', () => {
  const inject = read('scripts/inject.js');
  assert.match(inject, /if \(CAPS\.quickPhrases\) \{/);
  assert.match(inject, /data\.type !== 'wbs-cq-open-phrases'/);
  assert.match(inject, /switchTab\('enhance'\)/);
});

test('版本号已递增到 1.2.245', () => {
  const daemon = read('scripts/daemon.js');
  const version = /const DAEMON_VERSION = '(\d+)\.(\d+)\.(\d+)'/.exec(daemon);
  assert.ok(version, 'DAEMON_VERSION 必须存在');
  assert.ok(Number(version[1]) * 1000000 + Number(version[2]) * 1000 + Number(version[3]) >= 1002245, 'DAEMON_VERSION 必须 >= 1.2.245');
  assert.ok(daemon.includes("const DAEMON_BUILD_ID = 'release-" + version[1] + '.' + version[2] + '.' + version[3] + '-'), 'DAEMON_BUILD_ID 必须与 DAEMON_VERSION 同版本');
});

// 1.2.204 的真实事故：桥接代码全对，但启动点挂在 connectCdp() 的 ws.onopen 里。
// CodeDaddy 没有 agentManager 目标，connectCdp() 每轮都在 getPageTarget() 静默
// 返回 null（不打任何日志），onopen 从未触发 —— 装完新版按钮照样不显示，而
// daemon.log 里除了 [cdp-ide] 注入成功之外没有任何线索。以下三条断言把启停
// 钉死在 CodeDaddy 实际走的那条 IDE 路径上。
test('桥接启停挂在 CodeDaddy 实际使用的 IDE 路径上（1.2.204 事故守卫）', () => {
  const daemon = read('scripts/daemon.js');

  // ① 启动点必须在 ideInjectPage 内部，而不是只挂在 connectCdp
  const injectFn = daemon.slice(daemon.indexOf('function ideInjectPage('), daemon.indexOf('function ideConnectPage('));
  assert.ok(injectFn.length > 500, 'ideInjectPage 片段定位失败');
  assert.match(injectFn, /codeBuddyComposer\.start\(\);/, 'ideInjectPage 必须启动桥接');
  assert.match(injectFn, /if \(mounted\) \{/, '启动必须发生在注入确认成功后');

  // ② 端口回填：ideSyncScan 是 CodeDaddy 唯一的 cdp.port 来源
  const scanFn = daemon.slice(daemon.indexOf('async function ideSyncScan('), daemon.indexOf('// [CodeBuddy 会话同步] 手动同步'));
  assert.ok(scanFn.length > 300, 'ideSyncScan 片段定位失败');
  assert.match(scanFn, /cdp\.port = port;/, 'ideSyncScan 必须把端口回填给桥接的 getPort()');

  // ③ 停止点：IDE 页面连接关闭且没有剩余窗口
  const connectFn = daemon.slice(daemon.indexOf('function ideConnectPage('), daemon.indexOf('async function ideSyncScan('));
  assert.ok(connectFn.length > 800, 'ideConnectPage 片段定位失败');
  assert.match(connectFn, /codeBuddyComposer\.stop\(\);/);
  assert.match(connectFn, /idePages\.size === 0/);
});
