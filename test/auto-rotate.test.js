'use strict';

// 账号自动轮换（本 fork 自有功能）守卫：
// 1) 纯逻辑行为（清单解析 / 轮转顺序 / 事件窗口 / 时间记账 / 表格行）
// 2) 源码断言：daemon 侧的挂点（限流上报带会话 id、接口存在、恢复前先共享）
//    与 inject 侧的挂点（轮换页、会话恢复桥）必须一直存在。

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const autoRotate = require('../scripts/auto-rotate.js');

const root = path.join(__dirname, '..');
const daemon = fs.readFileSync(path.join(root, 'scripts', 'daemon.js'), 'utf8');
const inject = fs.readFileSync(path.join(root, 'scripts', 'inject.js'), 'utf8');
const macBuild = fs.readFileSync(path.join(root, 'scripts', 'build-mac-dmg.sh'), 'utf8');

const NOW = 1761382800000; // 固定时间，避免用例随本机时钟漂移

test('配置默认关闭，默认只认 deepseek-v4.1-flash', () => {
  const config = autoRotate.emptyConfig();
  assert.equal(config.enabled, false);
  assert.deepEqual(config.accounts, []);
  assert.deepEqual(config.triggerModels, ['deepseek-v4.1-flash']);
  // 读不到文件时同样落到「关闭 + 空清单」，绝不能默认开启。
  const normalized = autoRotate.normalizeConfig(null);
  assert.equal(normalized.enabled, false);
  assert.deepEqual(normalized.accounts, []);
});

test('配置归一化丢弃非法 uid、去重并保序', () => {
  const config = autoRotate.normalizeConfig({
    enabled: 'yes',
    accounts: ['u1', 'u1', 'bad id', '', 42, 'u2', '../evil'],
    triggerModels: ['Deepseek-V4.1-Flash', 'deepseek-v4.1-flash', '  '],
    stats: { u1: { lastInAt: 100, lastOutAt: 0 }, 'bad id': { lastInAt: 1 }, u2: { lastInAt: null, lastOutAt: null } },
  });
  assert.equal(config.enabled, false, '只有布尔 true 才算启用');
  assert.deepEqual(config.accounts, ['u1', 'u2']);
  assert.deepEqual(config.triggerModels, ['deepseek-v4.1-flash']);
  assert.deepEqual(config.stats, { u1: { lastInAt: 100, lastOutAt: null } });
});

test('账号清单按账号名或 uid 解析，匹配不到的忽略并保留输入顺序', () => {
  const accounts = [
    { uid: 'uid-a', nickname: '张三' },
    { uid: 'uid-b', nickname: '李四' },
    { uid: 'uid-c', nickname: '' },
  ];
  const result = autoRotate.resolveAccountEntries('李四, uid-c\n张三,不存在 , 李四', accounts);
  assert.deepEqual(result.resolved, [
    { uid: 'uid-b', name: '李四' },
    { uid: 'uid-c', name: 'uid-c' },
    { uid: 'uid-a', name: '张三' },
  ]);
  assert.deepEqual(result.ignored, ['不存在']);
});

test('账号清单接受数组输入，且大小写不敏感地匹配账号名', () => {
  const accounts = [{ uid: 'uid-a', nickname: 'Alice' }];
  assert.deepEqual(autoRotate.resolveAccountEntries(['alice'], accounts).resolved, [{ uid: 'uid-a', name: 'Alice' }]);
  assert.deepEqual(autoRotate.resolveAccountEntries(['ALICE'], accounts).ignored, []);
});

test('轮转顺序：按清单循环，当前账号不在清单时从第一个开始', () => {
  assert.equal(autoRotate.nextAccountUid(['a', 'b', 'c'], 'a'), 'b');
  assert.equal(autoRotate.nextAccountUid(['a', 'b', 'c'], 'c'), 'a');
  assert.equal(autoRotate.nextAccountUid(['a', 'b', 'c'], 'zzz'), 'a');
  assert.equal(autoRotate.nextAccountUid(['a'], 'a'), '', '只有一个账号时不该「切到自己」');
  assert.equal(autoRotate.nextAccountUid([], 'a'), '');
});

test('触发模型匹配：清单为空表示任意模型', () => {
  assert.equal(autoRotate.matchTriggerModel('deepseek-v4.1-flash', '', ['deepseek-v4.1-flash']), true);
  assert.equal(autoRotate.matchTriggerModel('', 'DeepSeek-V4.1-Flash', ['deepseek-v4.1-flash']), true);
  assert.equal(autoRotate.matchTriggerModel('gpt-5', '', ['deepseek-v4.1-flash']), false);
  assert.equal(autoRotate.matchTriggerModel('gpt-5', '', []), true);
});

test('事件窗口：只收最近 5 分钟、未处理、命中模型的会话，并按会话去重', () => {
  const events = [
    { uid: 'u1', conversationId: 'c1', modelId: 'deepseek-v4.1-flash', at: NOW - 60 * 1000 },
    { uid: 'u1', conversationId: 'c1', modelId: 'deepseek-v4.1-flash', at: NOW - 30 * 1000 },
    { uid: 'u1', conversationId: 'c2', modelId: 'gpt-5', at: NOW - 30 * 1000 },
    { uid: 'u1', conversationId: 'c3', modelId: 'deepseek-v4.1-flash', at: NOW - 10 * 60 * 1000 },
    { uid: 'u1', conversationId: 'c4', modelId: 'deepseek-v4.1-flash', at: NOW - 20 * 1000, handled: true },
  ];
  const pending = autoRotate.collectPending(events, { now: NOW, triggerModels: ['deepseek-v4.1-flash'] });
  assert.deepEqual(pending.map((item) => item.conversationId), ['c1']);
  assert.equal(pending[0].at, NOW - 30 * 1000, '同一会话保留最新一条');
  // 清空模型清单后 gpt-5 也会进来（但已处理/超窗口的仍然排除）。
  assert.deepEqual(
    autoRotate.collectPending(events, { now: NOW, triggerModels: [] }).map((item) => item.conversationId),
    ['c1', 'c2'],
  );
});

test('pushEvent 去重同分钟同会话的重复上报，并回收过期事件', () => {
  let events = autoRotate.pushEvent([], { uid: 'u1', conversationId: 'c1', modelId: 'm', at: NOW }, { now: NOW });
  events = autoRotate.pushEvent(events, { uid: 'u1', conversationId: 'c1', modelId: 'm', at: NOW }, { now: NOW });
  assert.equal(events.length, 1);
  events = autoRotate.pushEvent(events, { uid: 'u1', conversationId: 'c1', modelId: 'm', at: NOW + 61000 }, { now: NOW + 61000 });
  assert.equal(events.length, 2, '超过一分钟的再次限流是新事件');
  // 没有会话 id 的事件不入队（无法定位要恢复哪个会话）。
  assert.equal(autoRotate.pushEvent(events, { uid: 'u1', conversationId: '', at: NOW }, { now: NOW }).length, 2);
  const stale = autoRotate.pushEvent(
    [{ uid: 'u1', conversationId: 'old', modelId: 'm', at: NOW - 60 * 60 * 1000 }],
    { uid: 'u1', conversationId: 'new', modelId: 'm', at: NOW },
    { now: NOW },
  );
  assert.deepEqual(stale.map((item) => item.conversationId), ['new']);
});

test('markHandled 只标记指定会话，其余事件保持不变', () => {
  const events = [
    { uid: 'u1', conversationId: 'c1', modelId: 'm', at: NOW },
    { uid: 'u1', conversationId: 'c2', modelId: 'm', at: NOW },
  ];
  const next = autoRotate.markHandled(events, ['c1'], NOW);
  assert.equal(next.find((item) => item.conversationId === 'c1').handled, true);
  assert.equal(next.find((item) => item.conversationId === 'c2').handled, false);
});

test('切换记账：切走方记 lastOutAt，切入方记 lastInAt', () => {
  const stats = autoRotate.recordSwitch({ u1: { lastInAt: 10, lastOutAt: null } }, 'u1', 'u2', NOW);
  assert.equal(stats.u1.lastInAt, 10, '旧的上次切到时间不能被覆盖');
  assert.equal(stats.u1.lastOutAt, NOW);
  assert.equal(stats.u2.lastInAt, NOW);
  assert.equal(stats.u2.lastOutAt, null);
  // 非法 uid 不写脏数据
  const dirty = autoRotate.recordSwitch({}, 'bad id', '', NOW);
  assert.deepEqual(dirty, {});
});

test('表格行：顺序、剩余积分、最近到期、上次切到/切走', () => {
  const accounts = [
    { uid: 'u1', nickname: '张三', credits: 12.5, creditSegments: [
      { remaining: 5, expiresAt: NOW + 3 * 86400000 },
      { remaining: 7.5, expiresAt: NOW + 86400000 },
      { remaining: 0, expiresAt: NOW + 1000 },
    ] },
    { uid: 'u2', nickname: '李四', creditUnlimited: true, credits: null, creditSegments: [] },
  ];
  const config = {
    accounts: ['u1', 'u2', 'gone'],
    stats: { u1: { lastInAt: NOW - 1000, lastOutAt: NOW } },
  };
  const rows = autoRotate.describeRows(config, accounts, { currentUid: 'u2' });
  assert.deepEqual(rows.map((row) => row.order), [1, 2, 3]);
  assert.equal(rows[0].name, '张三');
  assert.equal(rows[0].credits, 12.5);
  assert.equal(rows[0].nearestExpiry, NOW + 86400000, '取剩余量大于 0 且最近到期的一段');
  assert.equal(rows[0].lastInAt, NOW - 1000);
  assert.equal(rows[0].lastOutAt, NOW);
  assert.equal(rows[0].isCurrent, false);
  assert.equal(rows[1].unlimited, true);
  assert.equal(rows[1].isCurrent, true);
  assert.equal(rows[2].available, false, '账号已删除也要占一行，让用户看见');
  assert.equal(rows[2].name, 'gone');
});

test('daemon：限流上报带会话 id 与解封时间，并同时挂在去重分支上', () => {
  assert.match(inject, /conversationId: String\(snapshot\.conversationId \|\| ''\)/, 'inject 上报必须带会话 id');
  const route = daemon.slice(daemon.indexOf("p === '/api/model-rate-limit'"));
  // 窗口 4000：上游 1.2.20 给这条路由加了拒绝日志与 6000/6004 分支，整段比 1.2.18 长约 500 字符。
  assert.match(route.slice(0, 4000), /noteAutoRotateRateLimit\(\{ uid, conversationId, modelId, modelName, resetAt \}\)/, '正常分支要记录轮换事件（含解封时间，签名去重要用）');
  assert.match(route.slice(0, 4000), /duplicate-across-accounts[\s\S]{0,400}noteAutoRotateRateLimit/, '跨账号去重分支同样要记录，否则多级轮换会停住');
});

test('daemon：轮换页接口存在，且保存只保留真实账号', () => {
  assert.match(daemon, /p === '\/api\/auto-rotate'/);
  assert.match(daemon, /autoRotate\.resolveAccountEntries\(inputs, accounts\)/);
  assert.match(daemon, /autoRotate\.writeConfig\(DATA_DIR, next\)/);
});

test('daemon：轮换必须「先共享再切号」，并逐个恢复会话', () => {
  const body = daemon.slice(daemon.indexOf('async function runAutoRotate'), daemon.indexOf('function scheduleAutoRotate'));
  assert.match(body, /shareSessionsForAutoRotate\(result\.conversations\)/, '切号前必须共享中断会话');
  assert.ok(body.indexOf('shareSessionsForAutoRotate') < body.indexOf('switchAccountForProfile'), '共享要排在切号之前');
  assert.match(body, /reloadWorkBuddyPage\(\{ waitForInjection: false, account: switched \}\)/);
  assert.match(body, /resumeInterruptedSessions\(result\.conversations\)/);
  assert.match(daemon, /await acSendPhrase\(autoRotate\.RESUME_MESSAGE\)/, '恢复会话必须发「继续执行」');
  assert.match(daemon, /autoRotate\.recordSwitch\(/, '切换后要记上次切到/切走时间');
});

test('daemon：默认 1 分钟延迟、5 分钟窗口，且调度器不重复排队', () => {
  assert.equal(autoRotate.DEFAULT_DELAY_MS, 60 * 1000);
  assert.equal(autoRotate.DEFAULT_WINDOW_MS, 5 * 60 * 1000);
  const body = daemon.slice(daemon.indexOf('function scheduleAutoRotate'), daemon.indexOf('function resumeAutoRotateOnStartup'));
  assert.match(body, /autoRotateState\.running \|\| autoRotateState\.timer/, '已有定时器/正在跑时不再排队');
  assert.match(daemon, /resumeAutoRotateOnStartup\(\)/, 'daemon 重启后要接着处理未完成的限流事件');
});

test('inject：轮换页存在、只做配置（没有手动切换入口）、并暴露会话恢复桥', () => {
  assert.match(inject, /data-tab="rotate"/);
  assert.match(inject, /data-pane="rotate"/);
  assert.match(inject, /function buildRotatePane\(/);
  assert.match(inject, /window\.__wbsResumeSession = resumeSessionForAutoRotate/);
  assert.match(inject, /delete window\.__wbsResumeSession/, '重注入时必须能清掉旧桥');
  const pane = inject.slice(inject.indexOf('function buildRotatePane('), inject.indexOf('function buildPcPane('));
  assert.ok(!/data-act="rotate-switch-account"/.test(pane), '本页不提供「立即切换」按钮');
  // 表格必须展示需求里的五列
  for (const column of ['账号名', '剩余积分', '积分最近到期', '上次切到', '上次切走']) {
    assert.ok(pane.indexOf(column) >= 0, `表格缺少列：${column}`);
  }
});

test('inject：默认不勾选启用，且不支持账号的客户端会移除该页', () => {
  const pane = inject.slice(inject.indexOf('function buildRotatePane('), inject.indexOf('function buildPcPane('));
  assert.ok(!/id="wbs-rotate-switch"[^>]*checked/.test(pane), '启用开关默认不勾选');
  assert.match(inject, /var rotateTab = root\.querySelector\('\[data-tab="rotate"\]'\)/);
});

test('inject：轮换页提供「全部加入」，按账号页顺序去重追加', () => {
  const pane = inject.slice(inject.indexOf('function buildRotatePane('), inject.indexOf('function buildPcPane('));
  assert.match(pane, /data-act="rotate-add-all"/, '必须有「全部加入」按钮');
  assert.match(pane, /全部加入/);
  const wire = pane.slice(pane.indexOf('function wireRotatePane('));
  assert.match(wire, /function appendAccountRow\(account\)/, '单行追加与全部加入要复用同一份去重逻辑');
  assert.match(wire, /function allAccountPool\(\)/);
  assert.match(wire, /\(state\.accounts \|\| \[\]\)\.forEach\(push\)/, '优先用账号页已加载的顺序');
  assert.match(wire, /\(rotateState\.accounts \|\| \[\]\)\.forEach\(push\)/, '没加载过账号页时回退到接口账号池');
  assert.match(wire, /addAllButton\.addEventListener\('click', addAllAccounts\)/);
  assert.match(wire, /'已全部加入清单'/, '全部已在清单时也要有反馈');
});

test('inject：轮换表格的三列日期要装得下完整时间', () => {
  const dateCol = inject.match(/'\.wbs-rotate-col-date\{width:(\d+)px\}/);
  assert.ok(dateCol, '日期列必须显式声明宽度（table-layout:fixed 下不声明就会挤成一团）');
  assert.ok(Number(dateCol[1]) >= 86,
    `日期列宽 ${dateCol[1]}px 装不下「MM-DD HH:mm」，会显示成「11-06 03…」`);
  const table = inject.match(/'\.wbs-rotate-table\{[^']*min-width:(\d+)px/);
  assert.ok(table, '表格必须有 min-width');
  assert.ok(Number(table[1]) >= 480,
    `表格 min-width ${table && table[1]}px 太小，三列日期会被压缩而不是横向滚动`);
  // 数值列也不能太窄（四位数带两位小数）
  const numCol = inject.match(/'\.wbs-rotate-col-num\{width:(\d+)px/);
  assert.ok(numCol && Number(numCol[1]) >= 70, '剩余积分列要装得下「1,234.56」');
});

test('限流签名不含账号：同一次限流换个账号上报也算同一条', () => {
  const resetAt = NOW + 3600000;
  const fromA = { uid: 'uid-a', conversationId: 'c1', modelId: 'deepseek-v4.1-flash', resetAt, at: NOW };
  const fromB = { uid: 'uid-b', conversationId: 'c1', modelId: 'deepseek-v4.1-flash', resetAt, at: NOW + 98000 };
  assert.equal(autoRotate.eventSignature(fromA), autoRotate.eventSignature(fromB),
    '切号刷新后同一会话会被新账号重新上报，签名必须一致才能挡住重复切号');
  // 解封时间变了 = 新一次限流，应该重新触发
  const later = { ...fromA, resetAt: resetAt + 60000 };
  assert.notEqual(autoRotate.eventSignature(fromA), autoRotate.eventSignature(later));
  // 没有解封时间（小时限额）按小时桶，避免把会话永久拉黑
  const hourly = { uid: 'uid-a', conversationId: 'c1', modelId: 'm', resetAt: null, at: NOW };
  assert.notEqual(autoRotate.eventSignature(hourly),
    autoRotate.eventSignature({ ...hourly, at: NOW + 2 * 3600000 }));
  assert.equal(autoRotate.eventSignature(hourly),
    autoRotate.eventSignature({ ...hourly, at: NOW + 60000 }), '同一小时内只算一条');
});

test('签名表按时间淘汰最旧的，且能累加', () => {
  let signatures = {};
  for (let i = 0; i < autoRotate.MAX_SIGNATURES + 10; i++) {
    signatures = autoRotate.withSignatures({ signatures }, ['sig-' + i], NOW + i);
  }
  const keys = Object.keys(signatures);
  assert.equal(keys.length, autoRotate.MAX_SIGNATURES);
  assert.ok(!keys.includes('sig-0'), '最旧的签名要被淘汰');
  assert.ok(keys.includes('sig-' + (autoRotate.MAX_SIGNATURES + 9)), '最新的签名要保留');
});

test('切号失败会累加尝试次数，达到上限后放弃', () => {
  let events = autoRotate.pushEvent([], { uid: 'u1', conversationId: 'c1', modelId: 'm', at: NOW }, { now: NOW });
  for (let i = 1; i <= autoRotate.MAX_EVENT_ATTEMPTS; i++) {
    events = autoRotate.bumpAttempts(events, ['c1'], NOW);
    assert.equal(events[0].attempts, i);
    assert.equal(events[0].handled, i >= autoRotate.MAX_EVENT_ATTEMPTS);
  }
  // 达到上限后 collectPending 不再返回它，避免每分钟切一次账号
  assert.deepEqual(autoRotate.collectPending(events, { now: NOW, triggerModels: ['m'] }), []);
});

test('daemon：切号刷新后重复上报的限流不会再次触发轮换', () => {
  const note = daemon.slice(daemon.indexOf('function noteModelRateLimitEvent('), daemon.indexOf('function noteAutoRotateRateLimit('));
  assert.match(note, /autoRotate\.eventSignature\(candidate\)/, '入队前必须算签名');
  assert.match(note, /isAutoRotateSignatureHandled\(signature, config, candidate\)/, '签名已记录就不入队');
  assert.match(note, /already-handled/);
  // 1.2.212 及更早只标 handled、没有签名表，升级后靠队列里的历史记录兜住
  const helper = daemon.slice(daemon.indexOf('function isAutoRotateSignatureHandled('), daemon.indexOf('function noteModelRateLimitEvent('));
  assert.match(helper, /config\.signatures\[signature\]/);
  assert.match(helper, /autoRotate\.eventSignature\(normalized\) === signature/);
  assert.match(helper, /normalized\.resetAt === null && !!session/, '旧格式事件没有 resetAt，要按会话+模型宽松匹配');
  const run = daemon.slice(daemon.indexOf('async function runAutoRotate'), daemon.indexOf('function scheduleAutoRotate'));
  assert.match(run, /baseUpdate\.signatures = autoRotate\.withSignatures\(/, '切号成功后要记签名');
  assert.match(run, /let switchedAccount = false/, '要区分「切号前失败」与「切号后失败」');
  assert.match(run, /if \(!switchedAccount\)[\s\S]{0,200}autoRotate\.bumpAttempts/, '切号失败要累加尝试次数');
});

test('inject：会话恢复桥在列表未加载完时继续重试，并返回结构化原因', () => {
  const bridge = inject.slice(inject.indexOf('function resumeSessionForAutoRotate('), inject.indexOf('window.__wbsResumeSession = resumeSessionForAutoRotate'));
  assert.ok(bridge.length > 800, '恢复桥片段定位失败');
  assert.match(bridge, /return wait\(700\)\.then\(attempt\)/, 'hasSession 为 false 时不能直接放弃（切号刚刷新时列表还没 hydrate）');
  assert.match(bridge, /var deadline = startedAt \+ 25000/, '必须给足重试窗口');
  assert.match(bridge, /'not-in-list'/, '失败要返回可读原因');
  assert.match(bridge, /'activate-failed'/);
  assert.match(bridge, /'timeout'/);
  assert.doesNotMatch(bridge, /if \(found === false\) return false/, '1.2.209 的直接放弃写法不能再出现');
  const daemonSide = daemon.slice(daemon.indexOf('const AUTO_ROTATE_RESUME_REASONS'), daemon.indexOf('async function resumeInterruptedSessions'));
  assert.match(daemonSide, /'not-in-list': '会话不在当前账号的列表里/, 'daemon 要能把原因翻译成人话');
  const resume = daemon.slice(daemon.indexOf('async function resumeInterruptedSessions'), daemon.indexOf('async function runAutoRotate'));
  assert.match(resume, /AUTO_ROTATE_LIST_SETTLE_MS/, '桥就绪后要等会话列表拉一次');
  assert.match(resume, /attempt < 2 && !sent/, '发送失败要重试一次');
});

test('inject：激活判据以正文挂载为准，导航优先官方 SDK', () => {
  const active = inject.slice(inject.indexOf('function rotateSessionIsActive('), inject.indexOf('function resumeSessionForAutoRotate('));
  assert.ok(active.length > 200, '激活判据片段定位失败');
  // 正文挂载是必要条件：只看 currentId 会把「导航已派发、正文没加载」误判成成功
  assert.match(active, /if \(rotateMountedSessionId\(\) !== want\) return false;/, '正文没挂载就必须判未激活');
  assert.ok(active.indexOf('rotateMountedSessionId()') < active.indexOf('acActiveConversationId'),
    '先查正文挂载，再拿 currentId 排除别的会话');
  const bridge = inject.slice(inject.indexOf('function resumeSessionForAutoRotate('), inject.indexOf('window.__wbsResumeSession = resumeSessionForAutoRotate'));
  // 官方 SDK 路由优先，避免 handler 参数不匹配时触发「新建任务」
  assert.match(bridge, /conversations\.navigateToSession\.call\(conversations, id, \{ ensureLoaded: true \}\)/);
  assert.ok(bridge.indexOf('navigateToSession') < bridge.indexOf('activationApi.activate(id)'),
    'SDK 导航要排在 handler 之前');
  assert.match(bridge, /return \{ ok: true, via: /, '成功要带上导航方式，便于排查走了 SDK 还是 handler');
  assert.match(bridge, /return activationApi\.activate\(id\) \? 'handler' : false/);
  assert.match(bridge, /function fail\(reason\) \{ return \{ ok: false, reason: reason, diag: diag\(\) \}; \}/);
  assert.match(inject, /window\.__wbsIsSessionActive = rotateSessionIsActive/);
});

test('daemon：发送「继续执行」前再校验一次会话，不通过就不发', () => {
  const resume = daemon.slice(daemon.indexOf('async function resumeInterruptedSessions'), daemon.indexOf('async function runAutoRotate'));
  assert.match(resume, /window\.__wbsIsSessionActive/, '发送前要问一次当前是否还停在该会话上');
  assert.match(resume, /if \(activeNow === false\) throw new Error\('发送前校验失败/);
  assert.ok(resume.indexOf('__wbsIsSessionActive') < resume.indexOf('acSendPhrase'),
    '校验必须排在发送之前');
  assert.match(resume, /const resumed = value === true \|\| !\!\(value && typeof value === 'object' && value\.ok === true\)/);
});

test('daemon：保存界面配置不会清掉签名表', () => {
  const save = daemon.slice(daemon.indexOf('function saveAutoRotateConfig('), daemon.indexOf('function shareSessionsForAutoRotate('));
  assert.ok(save.length > 300, '保存配置片段定位失败');
  assert.match(save, /signatures: previous\.signatures/,
    '签名表是运行时状态，保存账号清单/开关时必须原样带过去');
  assert.match(save, /stats: previous\.stats/);
});

test('daemon：共享没真正生效就中止轮换（不白切一次）', () => {
  const fn = daemon.slice(daemon.indexOf('async function verifyAutoRotateShare('), daemon.indexOf('async function runAutoRotate('));
  assert.ok(fn.length > 300, '共享校验函数定位失败');
  assert.match(fn, /SELECT id, user_id, transport FROM sessions WHERE id IN/);
  assert.match(fn, /String\(row\.user_id \|\| ''\)\.trim\(\) !== ''/);
  assert.match(fn, /String\(row\.transport \|\| ''\) !== 'local'/);
  const run = daemon.slice(daemon.indexOf('async function runAutoRotate'), daemon.indexOf('function scheduleAutoRotate'));
  assert.match(run, /await verifyAutoRotateShare\(result\.conversations\)/, '切号前必须回查共享是否生效');
  assert.ok(run.indexOf('verifyAutoRotateShare') < run.indexOf('switchAccountForProfile'),
    '共享校验要排在切号之前');
  assert.match(run, /会话共享未生效，已停止本次轮换/);
});

test('inject：hasSession 长时间查不到时直接尝试激活（不只靠等缓存）', () => {
  const bridge = inject.slice(inject.indexOf('function resumeSessionForAutoRotate('), inject.indexOf('window.__wbsResumeSession = resumeSessionForAutoRotate'));
  assert.match(bridge, /Date\.now\(\) - startedAt < 8000/, '8 秒内继续等列表');
  assert.match(bridge, /found = null; \/\/ 查不到也试一次导航/, '8 秒后要兜底导航');
  assert.match(bridge, /var startedAt = Date\.now\(\)/);
});

test('旧格式兜底匹配必须带时间窗口，不能把会话永久拉黑', () => {
  assert.match(daemon, /const AUTO_ROTATE_LEGACY_SIGNATURE_MS = 10 \* 60 \* 1000/);
  const helper = daemon.slice(daemon.indexOf('function isAutoRotateSignatureHandled('), daemon.indexOf('function noteModelRateLimitEvent('));
  assert.match(helper, /normalized\.at >= now - AUTO_ROTATE_LEGACY_SIGNATURE_MS/,
    '1.2.213 少了这个窗口，一条旧记录会让该会话以后每次限流都被跳过');
  // 启动时要清掉过期事件，避免队列里长期堆着几天前的记录
  const startup = daemon.slice(daemon.indexOf('function resumeAutoRotateOnStartup('), daemon.indexOf('async function selectAutomationModelById'));
  assert.match(startup, /autoRotate\.DEFAULT_WINDOW_MS \* 4/, '启动清理超过 20 分钟的事件');
  assert.match(startup, /启动清理 .* 条历史限流事件/);
});

test('会话冷却按「会话|账号」算：同账号重复上报挡住，换账号继续切', () => {
  const keyA = autoRotate.cooldownKey('c1', 'uid-a');
  const keyB = autoRotate.cooldownKey('c1', 'uid-b');
  assert.equal(keyA, 'c1|uid-a');
  assert.notEqual(keyA, keyB, '冷却键必须带账号，否则换账号继续切会被一起挡住');
  let cooldowns = autoRotate.withCooldowns({}, [keyA], NOW);
  assert.equal(autoRotate.inCooldown(cooldowns, keyA, NOW + 1000), true, '同一账号刚切过要冷却');
  assert.equal(autoRotate.inCooldown(cooldowns, keyA, NOW + autoRotate.SESSION_COOLDOWN_MS + 1), false, '过了冷却期可以再切');
  assert.equal(autoRotate.inCooldown(cooldowns, keyB, NOW), false, '换到新账号产生的限流不该被冷却挡住');
  // 冷却记录只保留 24 小时
  cooldowns = autoRotate.withCooldowns({ old: NOW - 25 * 3600 * 1000 }, ['c3|uid-c'], NOW);
  assert.equal('old' in cooldowns, false, '超过 24 小时的冷却记录要淘汰');
  assert.ok('c3|uid-c' in cooldowns);
});

test('会话轮换次数上限：切到 2 个账号都失败就停', () => {
  let rotations = autoRotate.withSessionRotation({}, ['c1'], NOW);
  assert.equal(autoRotate.sessionRotationCount(rotations, 'c1'), 1);
  rotations = autoRotate.withSessionRotation(rotations, ['c1'], NOW);
  assert.equal(autoRotate.sessionRotationCount(rotations, 'c1'), autoRotate.MAX_SESSION_ROTATIONS);
  assert.equal(autoRotate.MAX_SESSION_ROTATIONS, 2, '3 次太多，用户实测 1 分钟连切 3 个号');
  assert.equal(autoRotate.sessionRotationCount(rotations, 'c2'), 0);
});

test('刚切完号 3 分钟内不再切（重试走事件队列，绕过上报入口的静默窗口）', () => {
  const run = daemon.slice(daemon.indexOf('async function runAutoRotate'), daemon.indexOf('function scheduleAutoRotate'));
  assert.match(run, /const lastInAt = Number\(\(config\.stats && config\.stats\[currentUid\]/);
  assert.match(run, /const settleLeft = lastInAt \? AUTO_ROTATE_SETTLE_AFTER_SWITCH_MS - \(now - lastInAt\) : 0/);
  assert.match(run, /if \(settleLeft > 0 && !options\.manual\) \{/);
  assert.match(run, /async function runAutoRotate\(options = \{\}\)/);
  assert.match(run, /秒前刚切过号，\$\{Math\.ceil\(settleLeft \/ 1000\)\} 秒后再看（不连续切号）/);
  assert.match(run, /scheduleAutoRotate\(settleLeft \+ 3000\)/, '窗口内要延迟到窗口结束再看，不能直接丢');
  assert.match(run, /return \{ ok: true, skipped: 'settle' \}/);
  // 必须排在收集事件之前，否则还会走到切号
  assert.ok(run.indexOf('settleLeft') < run.indexOf('collectPending'), '静默窗口要在收集事件之前判断');
});

test('发送失败后重试要退避，不能 60 秒切一个号', () => {
  const finallyPart = daemon.slice(daemon.indexOf('这里补排一次'), daemon.indexOf('这里补排一次') + 500);
  assert.match(finallyPart, /scheduleAutoRotate\(result\.ok \? undefined : autoRotate\.DEFAULT_DELAY_MS \* 2\)/,
    '失败后退避一倍');
});

test('没发出去时把事件归属改到新账号，下一轮才会被重新选中', () => {
  const events = autoRotate.pushEvent([], { uid: 'uid-old', conversationId: 'c1', modelId: 'm', at: NOW - 60000 }, { now: NOW });
  const next = autoRotate.reassignEvents(events, ['c1'], 'uid-new', NOW);
  assert.equal(next[0].uid, 'uid-new', '归属要改成刚切过去的账号');
  assert.equal(next[0].at, NOW, 'at 要刷新，否则会被窗口裁掉');
  assert.equal(next[0].handled, false, '不能标成已处理');
  const other = autoRotate.reassignEvents(events, ['c9'], 'uid-new', NOW);
  assert.equal(other[0].uid, 'uid-old', '不相关的事件原样保留');
});

test('daemon：只对「当前账号 + 未冷却 + 限流未解除」的事件自动切号', () => {
  const run = daemon.slice(daemon.indexOf('async function runAutoRotate'), daemon.indexOf('function scheduleAutoRotate'));
  assert.match(run, /const currentUid = String\(\(currentAccount\(\) \|\| \{\}\)\.uid \|\| ''\)/,
    '当前账号要在过滤之前取到');
  assert.match(run, /if \(item\.uid && currentUid && item\.uid !== currentUid\) \{ skippedUid\+\+; return false; \}/, '账号已换过就不该再切');
  assert.match(run, /item\.resetAt <= now\) \{ skippedExpired\+\+; return false; \}/, '限流已解除就不再切');
  assert.match(run, /autoRotate\.sessionRotationCount\(config\.sessionRotations, item\.conversationId\) >= autoRotate\.MAX_SESSION_ROTATIONS/,
    '同一会话轮换次数要封顶');
  assert.match(run, /账号已换过 \$\{skippedUid\} \/ 限流已解除 \$\{skippedExpired\} \/ 轮换次数用尽 \$\{skippedExhausted\} \/ 不是你正在用的会话 \$\{skippedInactive\}/,
    '跳过原因要分别记日志，否则「该切没切」没法排查');
  assert.match(run, /cooldowns: autoRotate\.withCooldowns\(/, '切号后要记冷却');
  assert.ok(run.indexOf('collectPending') < run.indexOf('activeSessionId && item.conversationId'), '先收集再过滤');
  const save = daemon.slice(daemon.indexOf('function saveAutoRotateConfig('), daemon.indexOf('async function shareSessionsForAutoRotate('));
  assert.match(save, /cooldowns: previous\.cooldowns/, '保存配置要保留冷却表');
  assert.match(save, /sessionRotations: previous\.sessionRotations/, '保存配置要保留轮换计数');
});

test('daemon：发送失败不标已处理，保留事件继续切下一个账号', () => {
  const run = daemon.slice(daemon.indexOf('async function runAutoRotate'), daemon.indexOf('function scheduleAutoRotate'));
  const okBranch = run.slice(run.indexOf('if (result.ok) {'), run.indexOf('} else {'));
  assert.match(okBranch, /markHandled/, '成功才标已处理');
  assert.match(okBranch, /baseUpdate\.signatures = autoRotate\.withSignatures/, '成功才记签名');
  const failBranch = run.slice(run.indexOf('} else {'), run.indexOf('autoRotate.writeConfig(DATA_DIR, Object.assign({}, latestConfig, baseUpdate))'));
  assert.ok(failBranch.length > 100, '失败分支定位失败');
  assert.match(failBranch, /autoRotate\.reassignEvents\(/, '失败要把归属改到新账号');
  assert.doesNotMatch(failBranch, /markHandled/, '失败绝不能标已处理');
  assert.doesNotMatch(failBranch, /withSignatures/, '失败不写签名，否则下次被挡');
  assert.match(failBranch, /目标账号没能发出「继续执行」/);
  assert.ok(run.indexOf('resumeInterruptedSessions') < run.indexOf('if (result.ok) {'),
    '必须先恢复，再按结果决定是否标已处理');
});

test('启动时只清理不补处理：重开客户端不该因为历史限流切号', () => {
  const startup = daemon.slice(daemon.indexOf('function resumeAutoRotateOnStartup('), daemon.indexOf('async function selectAutomationModelById'));
  assert.ok(startup.length > 400, '启动清理片段定位失败');
  assert.doesNotMatch(startup, /scheduleAutoRotate\(/, '启动时不能再排队轮换（用户实测重开就被切号）');
  assert.doesNotMatch(startup, /collectPending\(/, '启动时不再收集待处理事件');
  assert.match(startup, /if \(!normalized\.handled\) \{ dropped\+\+; continue; \}/, '遗留未处理事件要丢弃');
  assert.match(startup, /不补处理：只有运行期间新产生的限流才会触发轮换/);
});

test('daemon：恢复前把会话归属到当前账号（否则报 Session already exists）', () => {
  const fn = daemon.slice(daemon.indexOf('async function claimSessionsForAutoRotate('), daemon.indexOf('/** 真正的轮换'));
  assert.ok(fn.length > 200, '认领函数定位失败');
  assert.match(fn, /UPDATE sessions SET user_id = \? WHERE id IN/);
  const run = daemon.slice(daemon.indexOf('async function runAutoRotate'), daemon.indexOf('function scheduleAutoRotate'));
  assert.match(run, /await claimSessionsForAutoRotate\(result\.conversations, targetUid\)/);
  // 必须排在 reconcileShareRules 之后（对账会重新置空）、刷新页面之前
  assert.ok(run.indexOf('reconcileShareRules') < run.indexOf('claimSessionsForAutoRotate'),
    '认领要排在共享对账之后');
  assert.ok(run.indexOf('claimSessionsForAutoRotate') < run.indexOf('reloadWorkBuddyPage'),
    '认领要排在刷新页面之前');
});

test('历史限流错误不触发切号（切号后会话历史被一起恢复）', () => {
  assert.match(daemon, /const AUTO_ROTATE_STALE_MESSAGE_MS = 10 \* 60 \* 1000/);
  const note = daemon.slice(daemon.indexOf('function noteModelRateLimitEvent('), daemon.indexOf('function noteAutoRotateRateLimit('));
  assert.match(note, /const messageAtRaw = Number\(payload\.messageAt\)/);
  assert.match(note, /if \(messageAt !== null && now - messageAt > AUTO_ROTATE_STALE_MESSAGE_MS\)/,
    '超过 10 分钟的报错要当历史，不能切号');
  assert.match(note, /return \{ recorded: false, reason: 'stale-message' \}/);
  assert.match(note, /忽略历史限流错误/);
  // inject 上报时要带 messageAt
  assert.match(inject, /messageAt: typeof acMessageTime === 'function'/, '上报要带消息时间；片段沙箱测试要求带 typeof 守卫');
  assert.match(inject, /function acMessageTime\(message\)/);
});

test('只处理用户当前正在看的会话', () => {
  assert.match(inject, /window\.__wbsActiveSessionId = rotateMountedSessionId/);
  const run = daemon.slice(daemon.indexOf('async function runAutoRotate'), daemon.indexOf('function scheduleAutoRotate'));
  assert.match(run, /const activeSessionId = await readAutoRotateActiveSessionId\(\)/);
  assert.match(run, /if \(activeSessionId && item\.conversationId !== activeSessionId\) \{ skippedInactive\+\+; return false; \}/,
    '后台/历史会话的限流不该把用户从正在用的账号上踢走');
  assert.match(run, /不是你正在用的会话 \$\{skippedInactive\}/, '跳过原因要能看出来');
});

test('选账号时跳过「这个会话已试过」的账号', () => {
  const fn = daemon.slice(daemon.indexOf('function pickAutoRotateTarget('), daemon.indexOf('async function resumeInterruptedSessions'));
  assert.ok(fn.length > 300, '选账号函数定位失败');
  assert.match(fn, /autoRotate\.inCooldown\(config\.cooldowns, autoRotate\.cooldownKey\(id, uid\), now\)/);
  assert.match(fn, /if \(!tried\(candidate\)\) return candidate;/);
  const run = daemon.slice(daemon.indexOf('async function runAutoRotate'), daemon.indexOf('function scheduleAutoRotate'));
  assert.match(run, /pickAutoRotateTarget\(config, currentUid, result\.conversations, now\)/,
    '必须用它选账号，不能用 nextAccountUid（会命中自己的冷却）');
});

test('6003「本小时用量已达上限」要识别为小时限流', () => {
  assert.match(inject, /var HOURLY_LIMIT_CODES = \{ 6003: true, 14012: true, 14019: true \}/,
    '6003 是官方「本小时用量已达上限」横幅的码，只靠文案匹配会漏');
  // 这类横幅只在 errorView 里，sessionStore.error 是空的
  assert.match(inject, /\[state\.error, state\.warning, viewState\]\.forEach/);
  assert.match(inject, /normalizeAutoContinueError\(error \|\| warning \|\| errorView\)/);
});

test('切一次要恢复所有受影响的会话，不只是触发切号的那一个', () => {
  const run = daemon.slice(daemon.indexOf('async function runAutoRotate'), daemon.indexOf('function scheduleAutoRotate'));
  // validPending 决定恢复列表，pending（当前会话）只决定是否切号
  assert.match(run, /const validPending = rawPending\.filter\(/, '第一层：事件是否有效');
  assert.match(run, /const pending = validPending\.filter\(/, '第二层：是不是当前会话（只决定切不切）');
  assert.match(run, /const resumeIds = Array\.from\(new Set\(validPending\.map\(\(item\) => item\.conversationId\)\)\)/,
    '恢复列表必须用 validPending');
  assert.match(run, /conversations: resumeIds/, 'result 用完整恢复列表');
  assert.match(run, /本次将恢复 \$\{resumeIds\.length\} 个会话/);
  assert.ok(run.indexOf('const validPending = rawPending.filter') < run.indexOf('const resumeIds'), '先算有效事件再算恢复列表');
});

test('切换提示：daemon 只摆状态，等用户确认才切', () => {
  const snap = daemon.slice(daemon.indexOf('function autoRotateSnapshot('), daemon.indexOf('function saveAutoRotateConfig('));
  assert.ok(snap.length > 400, '快照函数定位失败');
  assert.match(snap, /pendingConfirm: pendingEvents\.length \? \{/, '要有待确认状态');
  assert.match(snap, /count: pendingEvents\.length/);
  assert.match(snap, /pickAutoRotateTarget\(config, currentUid/, '目标账号按真实选号逻辑算');
  // 上报后不再自动排期
  const note = daemon.slice(daemon.indexOf('function noteModelRateLimitEvent('), daemon.indexOf('function noteAutoRotateRateLimit('));
  assert.doesNotMatch(note, /scheduleAutoRotate\(\)/, '记录限流后不能自动排期切号');
  assert.match(note, /等待你在界面确认切换/);
  // 确认与忽略接口
  assert.match(daemon, /p === '\/api\/auto-rotate\/confirm'/);
  assert.match(daemon, /runAutoRotate\(\{ manual: true \}\)/, '手动确认要跳过静默窗口');
  assert.match(daemon, /p === '\/api\/auto-rotate\/dismiss'/);
  assert.match(daemon, /你在界面忽略了本次限流提示/);
});

test('切换提示：inject 通知条带「切换」「忽略」两个按钮', () => {
  assert.match(inject, /\.wbs-rotate-toast\{position:fixed;right:24px;bottom:96px/,
    '固定在右下角、面板按钮上方');
  assert.match(inject, /html\.cb-dark \.wbs-rotate-toast,html\[data-theme="dark"\] \.wbs-rotate-toast/,
    '深色主题必须有对应样式');
  assert.match(inject, /\.wbs-rotate-toast-go\{/, '主按钮样式');
  assert.match(inject, /function showRotateToast\(target, count\)/);
  assert.match(inject, /'检测到限流，切换到 '/);
  assert.match(inject, /api\('\/api\/auto-rotate\/confirm', \{ method: 'POST' \}\)/, '「切换」按钮');
  assert.match(inject, /api\('\/api\/auto-rotate\/dismiss', \{ method: 'POST' \}\)/, '「忽略」按钮');
  assert.doesNotMatch(inject, /rotateToastTicker/, '不再有本地倒计时');
  assert.match(inject, /if \(!confirm \|\| !confirm\.count\) \{ hideRotateToast\(\); return; \}/, '没有待确认就收起');
});

test('手动切号也要刷新「轮换」页的切入/切出时间', () => {
  const sw = daemon.slice(daemon.indexOf("p === '/api/switch'"), daemon.indexOf("p === '/api/switch'") + 4000);
  assert.match(sw, /autoRotate\.recordSwitch\(rotateConfig\.stats, sourceUid, uid, Date\.now\(\)\)/,
    '手动切号必须写 stats，否则时间一直是旧的');
  assert.match(sw, /手动切号记账失败/);
});

test('切号后 3 分钟静默窗口：刚切过去时页面里的报错是残留，不入队', () => {
  assert.match(daemon, /const AUTO_ROTATE_SETTLE_AFTER_SWITCH_MS = 3 \* 60 \* 1000/);
  const note = daemon.slice(daemon.indexOf('function noteModelRateLimitEvent('), daemon.indexOf('function noteAutoRotateRateLimit('));
  assert.match(note, /const reportUid = String\(payload\.uid \|\| ''\)\.trim\(\)/);
  assert.match(note, /if \(reportUid && config\.stats && config\.stats\[reportUid\]\)/);
  assert.match(note, /if \(lastInAt && now - lastInAt < AUTO_ROTATE_SETTLE_AFTER_SWITCH_MS\)/,
    '刚切到这个账号的报错不能入队（切号刷新后内存去重表清空，旧横幅会被重新扫到）');
  assert.match(note, /return \{ recorded: false, reason: 'just-switched' \}/);
  assert.match(note, /秒前刚切到这个账号，页面里的报错是切换前的残留/);
  // 静默窗口要在 messageAt 判断之前（先挡掉明显的残留）
  assert.ok(note.indexOf('AUTO_ROTATE_SETTLE_AFTER_SWITCH_MS') < note.indexOf('AUTO_ROTATE_STALE_MESSAGE_MS'),
    '先判断静默窗口，再看消息时间');
});

test('上报优先用错误对象自己的时间', () => {
  assert.match(inject, /errorAt: typeof acMessageTime === 'function' \? acMessageTime\(error \|\| warning \|\| errorView\) : null/);
  assert.match(inject, /Number\(snapshot\.errorAt\) \|\| acMessageTime\(snapshot\.assistant\) \|\| null/,
    '错误对象的时间比最新回复的时间准');
});

test('macOS 打包清单包含 auto-rotate.js（新增 daemon 顶层依赖）', () => {
  assert.match(macBuild, /auto-rotate\.js/);
});
