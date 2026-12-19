// 跨账号会话管理窗口（1.2.236）的源码守卫。
//
// 为什么需要它：面板会话页本来就有「全部账号」下拉，但列表仍按**空间**分组，
// 多账号有同名空间时会渲染成两块看起来一样的组，用户根本分不清哪个会话属于哪个
// 账号 —— 于是「删掉过期会话」这件事只能靠猜。这个窗口把会话按账号分组列出来。
// 下面钉住的几条都是「改坏了不会报错、只会静默失效」的点：
//   ① 入口按钮与弹窗 DOM（少了就完全打不开）；
//   ② 数据源必须是 uid 空串（漏了就等于只看当前账号，跨账号名存实亡）；
//   ③ 删除必须两步确认（跨账号批量删除不可恢复）；
//   ④ wireCrossModal 的 typeof 守卫（源码片段式测试只注入 wireSessionsPane）。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const inject = fs.readFileSync(path.join(root, 'scripts', 'inject.js'), 'utf8');
const daemon = fs.readFileSync(path.join(root, 'scripts', 'daemon.js'), 'utf8');
// 钉「某行代码存在」之前先剥行注释，否则把代码注释掉仍能骗过正则。
const injectCode = inject.replace(/^\s*\/\/.*$/gm, '');

function slice(startMarker, endMarker) {
  const from = injectCode.indexOf(startMarker);
  assert.ok(from >= 0, '找不到起始标记: ' + startMarker);
  const to = injectCode.indexOf(endMarker, from + startMarker.length);
  assert.ok(to > from, '找不到结束标记: ' + endMarker);
  return injectCode.slice(from, to);
}

// daemon.js 也要单独切片（上面的 slice 只切 inject.js）。
const daemonCode = daemon.replace(/^\s*\/\/.*$/gm, '');
function daemonSlice(startMarker, endMarker) {
  const from = daemonCode.indexOf(startMarker);
  assert.ok(from >= 0, '找不到起始标记: ' + startMarker);
  const to = daemonCode.indexOf(endMarker, from + startMarker.length);
  assert.ok(to > from, '找不到结束标记: ' + endMarker);
  return daemonCode.slice(from, to);
}

test('会话页工具栏提供跨账号管理入口，弹窗骨架齐全', () => {
  assert.match(injectCode, /id="wbs-sess-cross-open"[^>]*title="按账号列出全部会话，可直接删除过期会话"/);
  // 入口按钮与弹窗不能同 id：同 id 时 document.querySelector 先命中按钮，弹窗永远打不开。
  assert.strictEqual((injectCode.match(/id="wbs-sess-cross"/g) || []).length, 1);
  assert.match(injectCode, /<span>跨账号管理<\/span>/);
  assert.match(injectCode, /id="wbs-sess-cross-title">跨账号会话管理</);
  assert.match(injectCode, /id="wbs-sess-cross-list"/);
  assert.match(injectCode, /id="wbs-sess-cross-summary"/);
  assert.match(injectCode, /id="wbs-sess-cross-delete"[^>]*disabled/);
  assert.match(injectCode, /id="wbs-sess-cross-close"/);
  // 过期筛选的档位必须齐全（0 = 全部）
  for (const days of ['0', '30', '90', '180', '365']) {
    assert.match(injectCode, new RegExp('data-before-days="' + days + '"'), '缺少 ' + days + ' 天档位');
  }
});

test('跨账号窗口读的是全部账号，不是当前账号', () => {
  const load = slice('function loadCrossSessions()', 'function showCrossModal(');
  // uid 传空串 = daemon 侧不加 user_id 过滤；range=all 取全量，时间阈值在前端筛。
  assert.match(load, /\/api\/sessions\?range=all&uid=/);
  assert.doesNotMatch(load, /sessionsState\.uid/, '不得复用当前账号筛选，否则跨账号名存实亡');
  assert.match(load, /sessionsState\.cross\.list\s*=\s*\(d && d\.sessions\) \|\| \[\]/);
});

test('按账号分组渲染，组头显示账号名、会话数与体积', () => {
  const render = slice('function renderCrossSessions()', 'function loadCrossSessions(');
  assert.match(render, /crossGroups\(rows\)/);
  // 组头类型标签：普通账号用「账号」，user_id 为空的共享会话用「共享」。
  assert.match(render, /wbs-sess-group-type">' \+ \(group\.uid \? '账号' : '共享'\)/);
  assert.match(render, /crossOwnerName\(group\.uid\)/);
  assert.match(render, /data-cross-group="/);
  assert.match(render, /data-cross-id="/);
  // 已共享会话的 user_id 是空串，必须单独成组，不能混进某个账号
  assert.match(injectCode, /if \(!uid\) return '已共享（所有账号可见）';/);
  // 体积全未知时显示「—」，不能把 null 累加成误导性的 0 B
  assert.match(render, /sessionCopySizeText\(knownBytes \? totalBytes : null\)/);
  assert.match(render, /sessionCopySizeText\(known \? bytes : null\)/);
});

test('删除复用 /api/sessions/delete 且必须两步确认', () => {
  const del = slice('function deleteCrossSelected()', 'function wireCrossModal(');
  assert.match(del, /\/api\/sessions\/delete/);
  assert.match(del, /JSON\.stringify\(\{ ids: ids \}\)/);
  // 第一次点击只进入待确认态并给出提示，第二次才真正发请求。
  assert.match(del, /if \(!sessionsState\.cross\.confirmAt\) \{/);
  assert.match(del, /sessionsState\.cross\.confirmAt = Date\.now\(\)/);
  assert.match(del, /再点一次确认/);
  // 待确认态必须能自动过期，否则误点后长时间挂着红色确认按钮。
  assert.match(del, /sessionsState\.cross\.confirmAt = 0;\s*\n\s*updateCrossDeleteButton\(\);\s*\n\s*\}, 6000\)/);
});

test('wireCrossModal 调用带 typeof 守卫（源码片段式测试只注入 wireSessionsPane）', () => {
  assert.match(injectCode, /if \(typeof wireCrossModal === 'function'\) wireCrossModal\(\);/);
});

test('新文案使用中文单语', () => {
  const keys = [
    '跨账号管理', '跨账号会话管理', '按最后活动时间筛选',
    '30 天前', '90 天前', '180 天前', '1 年前',
    '已共享（所有账号可见）', '{a} 个账号 · {n} 个会话',
    '选择 {name} 的全部会话', '选择会话 {title}',
    '删除选中', '删除选中（{n}）', '确认删除 {n} 个',
    '将永久删除 {n} 个会话（含同源副本），再点一次确认', '已删除 {n} 个会话',
  ];
  for (const key of keys) {
    assert.ok(inject.includes(key), '缺少文案: ' + key);
  }
});

test('daemon 版本已递增到 1.2.251', () => {
  const version = /const DAEMON_VERSION = '(\d+)\.(\d+)\.(\d+)'/.exec(daemon);
  assert.ok(version, 'DAEMON_VERSION 必须存在');
  assert.ok(Number(version[1]) * 1000000 + Number(version[2]) * 1000 + Number(version[3]) >= 1002251, 'DAEMON_VERSION 必须 >= 1.2.251');
  assert.ok(daemon.includes("const DAEMON_BUILD_ID = 'release-" + version[1] + '.' + version[2] + '.' + version[3] + '-'), 'DAEMON_BUILD_ID 必须与 DAEMON_VERSION 同版本');
});

// ---- 1.2.238：复位按钮必须能被 hidden 藏住 ----
// 作者样式里的 display 会盖掉 UA 的 [hidden]{display:none}，`.wbs-sess-bbtn` 自带
// display:inline-flex —— 只写 button.hidden = true 等于没隐藏（实测非卡死态按钮仍显示）。
test('复位按钮带 [hidden] 兜底样式，避免「该藏却显示」', () => {
  assert.match(injectCode, /\.wbs-sess-cross-reset\[hidden\]\{display:none\}/);
  // 同一个坑的既有写法：提示条容器也必须有 [hidden] 规则。
  assert.match(injectCode, /\.wbs-sess-cross-stuck\[hidden\]\{display:none\}/);
});

// ---- 1.2.237 会话状态卡死兜底 ----
// 客户端崩溃/强制刷新会让 status 永远停在 Working，而 assertSessionSyncIdle 见到
// Working 就整体拒绝（同步、共享、删除全挂），官方 UI 又没有复位入口 —— 这是死锁，
// 只能由增强层兜底。下面几条钉住「只改状态、走官方写入通道、必须用户点」。
const native = fs.readFileSync(path.join(root, 'scripts', 'codebuddy-native.js'), 'utf8');

test('daemon 提供卡死检测与复位路由，且只对 codebuddy 生效', () => {
  const stuckRoute = daemonSlice("p === '/api/sessions/stuck'", "p === '/api/sessions/reset-stuck'");
  assert.match(stuckRoute, /PROFILE\.kind !== 'codebuddy'/);
  // 源码片段沙箱测试只注入共享辅助区，codeBuddyNative 在段外不可见。
  assert.match(stuckRoute, /typeof codeBuddyNative === 'undefined'/);
  assert.match(stuckRoute, /stale: idleMs >= STUCK_SESSION_IDLE_MS/);
  const resetRoute = daemonSlice("p === '/api/sessions/reset-stuck'", "p === '/api/sessions/delete'");
  assert.match(resetRoute, /codeBuddyNative\.resetStuck\(ids\)/);
  // 不带 ids 时只复位超过阈值的僵尸会话，不能把正在跑的会话一起复位。
  assert.match(resetRoute, /now - updated < STUCK_SESSION_IDLE_MS/);
});

test('复位只改 status/updatedAt，并走官方写入通道', () => {
  const fn = native.slice(native.indexOf('async function resetStuckSessions'), native.indexOf('function createCodeBuddyNative'));
  assert.match(fn, /status: 'Terminated'/);
  assert.match(fn, /updatedAt: Date\.now\(\)/);
  // 必须递增 revision 并广播，否则客户端 UI 与其它窗口看到的还是旧状态。
  assert.match(fn, /nextV2Revision/);
  assert.match(fn, /broadcastV2/);
  assert.match(fn, /notifyAgentManager/);
  // 只允许改这两个字段：正文、标题、归属一律不动。
  assert.doesNotMatch(fn, /title:/);
  assert.doesNotMatch(fn, /userId:/);
  assert.doesNotMatch(fn, /cwd:/);
  assert.match(native, /resetStuck:ids=>call\(resetStuckSessions,\[ids\],'sessions'\)/);
});

test('面板只提示不自动复位，复位按钮由用户点', () => {
  assert.match(injectCode, /id="wbs-sess-cross-stuck"[^>]*hidden/);
  assert.match(injectCode, /id="wbs-sess-cross-reset"/);
  const loadStuck = slice('function loadCrossStuck()', 'function resetCrossStuck(');
  // 检测只渲染提示，不能顺手发复位请求。
  assert.doesNotMatch(loadStuck, /reset-stuck/);
  assert.match(loadStuck, /var stale = stuck\.filter\(function \(s\) \{ return !!s\.stale; \}\);/);
  const resetFn = slice('function resetCrossStuck()', 'function wireCrossModal(');
  assert.match(resetFn, /\/api\/sessions\/reset-stuck/);
});
