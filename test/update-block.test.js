'use strict';

// 「屏蔽版本更新」守卫（账号设置 → 版本更新）。
//
// 背景：WorkBuddy / WorkBuddy AI 的更新入口在侧栏（`sidebar-update-entry`），
// CodeBuddy 的是顶部横幅（`codebuddy-update-banner`）。两者都在 renderer 里渲染，
// 因此可以在注入层隐藏；客户端主进程（Electron net.fetch 的 /v2/update）不经过
// renderer，注入层拦不到 —— 面板文案必须如实写明这一点，不能宣称「阻止检查」。
//
// 同一文件还守住「邀请卡片常驻隐藏」（`conversation-list-invite-friends`）：
// 那是会话列表底部的营销位，与版本更新无关，用户要求去掉，因此不挂开关。
//
// 反向验证：把 inject.js 里对应的屏蔽段注释掉，本文件的用例应当全红。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const inject = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'inject.js'), 'utf8');

function blockSource() {
  const start = inject.indexOf('// ---- 屏蔽版本更新（客户端的新版本提示）----');
  const end = inject.indexOf("// ---- 隐藏会话列表底部的营销卡片（邀请好友 / 做任务赢积分）----", start);
  assert.ok(start >= 0 && end > start, '屏蔽版本更新代码段必须存在');
  return inject.slice(start, end);
}

function accountSettingsSource() {
  const start = inject.indexOf('function openAccountOrderModal()');
  const end = inject.indexOf('function setupCreditSummary()', start);
  assert.ok(start >= 0 && end > start, 'openAccountOrderModal 必须存在');
  return inject.slice(start, end);
}

test('block switch lives in the account settings modal and defaults to off', () => {
  assert.match(inject, /var WBS_BLOCK_UPDATE_KEY = 'workdaddy\.ui\.blockUpdate'/);
  const pane = accountSettingsSource();
  assert.match(pane, /data-block-update/);
  assert.match(pane, /屏蔽版本更新/);
  // 默认关闭：只有显式 '1' 才算开启（与「自动检查」默认开启的语义相反）
  assert.match(inject, /localStorage\.getItem\(WBS_BLOCK_UPDATE_KEY\) === '1'/);
  // 弹窗打开时回填当前状态、保存时落盘
  assert.match(pane, /querySelector\('\[data-block-update\]'\)\.checked = getBlockUpdate\(\)/);
  assert.match(pane, /setBlockUpdate\(blockUpdate\)/);
});

test('block selectors cover both WorkBuddy sidebar entry and CodeBuddy banner', () => {
  // 选择器常量定义在初始化调用点之前（见下方 1.2.228 事故守卫），所以在全文里找
  assert.match(inject, /'\[class\*="sidebar-update-entry"\]'/);
  assert.match(inject, /'\[class\*="codebuddy-update-banner"\]'/);
  const source = blockSource();
  // 只隐藏不删除：移除节点会让客户端渲染树在下次 diff 时崩掉
  assert.match(source, /display:none !important/);
  assert.doesNotMatch(source, /\.remove\(\)\s*;[\s\S]{0,40}update-entry/);
});

test('style element is idempotent so reinjection cannot stack duplicates', () => {
  assert.match(inject, /var UPDATE_BLOCK_STYLE_ID = 'wbs-block-update-style'/);
  const source = blockSource();
  assert.match(source, /document\.getElementById\(UPDATE_BLOCK_STYLE_ID\)/);
  assert.match(source, /if \(!style\) \{[\s\S]*?appendChild\(style\)/);
  // 关闭时清掉样式与请求补丁
  assert.match(source, /if \(style\) style\.remove\(\);/);
  assert.match(source, /removeUpdateBlockFetch\(\)/);
});

test('renderer-side version checks are answered with 204 and nothing else is touched', () => {
  const source = blockSource();
  // 只匹配 /v2/update，避免误伤同域其他接口
  assert.match(source, /\\\/v2\\\/update\(\\\?\|\$\)/);
  assert.match(source, /new Response\(null, \{ status: 204, statusText: 'No Content' \}\)/);
  // 未命中必须回落到原始 fetch
  assert.match(source, /return original\.apply\(this, arguments\)/);
});


test('block state is applied at injection time, not only when the panel opens', () => {
  // 初始化用 setBlockUpdate（而不是 applyUpdateBlock）：开关是持久化的，但 daemon 侧的
  // app-config.json 可能还没同步过（老用户升级上来），注入时要顺带推一次。
  const at = inject.indexOf('setBlockUpdate(getBlockUpdate())');
  assert.ok(at > 0, '注入时必须应用屏蔽状态');
  // 必须排在 panel-theme-controls 的沙箱片段起点之前：那段源码会被单独注入 vm 执行，
  // 段外的 applyUpdateBlock / getBlockUpdate 在沙箱里不可见（1.2.227 实测踩到过）。
  const fragmentStart = inject.indexOf("var rotationReminderKey = 'workdaddy.account.rotationReminder.'");
  assert.ok(fragmentStart > 0, '沙箱片段起点必须存在');
  assert.ok(at < fragmentStart, '屏蔽初始化必须位于沙箱片段之外');
});

test('the copy states the limit honestly instead of claiming checks are stopped', () => {
  const pane = accountSettingsSource();
  // 现在真的关掉了客户端的静默自动安装（写 startupForceAutoUpdate），所以文案可以这么说；
  // 但仍不能宣称「阻止版本检查」—— 主进程自己定时的检查依然拦不到。
  assert.match(pane, /关闭客户端的静默自动安装/);
  assert.match(pane, /客户端重启后生效/);
  assert.doesNotMatch(pane, /阻止版本检查|阻止更新检查/);
});

// ---- 邀请卡片（会话列表底部「好友加入，积分上涨」）----

function inviteSource() {
  const start = inject.indexOf('// ---- 隐藏会话列表底部的营销卡片（邀请好友 / 做任务赢积分）----');
  const end = inject.indexOf('// 关闭接管后只隐藏主题外观选项', start);
  assert.ok(start >= 0 && end > start, '营销卡片隐藏代码段必须存在');
  return inject.slice(start, end);
}

test('invite card is hidden unconditionally with the measured selector', () => {
  assert.match(inject, /var INVITE_HIDE_STYLE_ID = 'wbs-hide-invite-style'/);
  // 实测类名前缀：容器 conversation-list-invite-friends（含 __card / __title / __subtitle）
  assert.match(inject, /'\[class\*="conversation-list-invite-friends"\]'/);
  assert.match(inject, /display:none !important/);
  // 常驻生效：不读 localStorage，也不受「屏蔽版本更新」开关影响
  const source = inviteSource();
  assert.doesNotMatch(source, /localStorage/);
  assert.doesNotMatch(source, /getBlockUpdate/);
});

// 1.2.228 的真实事故：常量用 `var` 声明在函数旁边（文件后半段），初始化调用在 build() 阶段
// 就执行了 —— 函数声明会提升、`var` 的**赋值**不会，于是 `undefined.map(...)` 抛错，
// 整个 build() 被打断：面板点不开，邀请卡片也没隐藏。这条断言把赋值顺序钉死。
test('屏蔽相关常量必须在初始化调用点之前完成赋值（1.2.228 事故守卫）', () => {
  const callAt = inject.indexOf('setBlockUpdate(getBlockUpdate());');
  assert.ok(callAt > 0, '初始化调用必须存在');
  for (const name of ['UPDATE_BLOCK_STYLE_ID', 'UPDATE_BLOCK_SELECTORS',
    'UPDATE_BLOCK_CHANNELS', 'updateBlockOriginalInvoke', 'updateBlockOriginalFetch',
    'INVITE_HIDE_STYLE_ID', 'INVITE_HIDE_SELECTORS', 'PROMO_HIDE_ATTR', 'PROMO_TEXT_RE',
    'promoHideObserver', 'promoHideTimer']) {
    const decl = inject.indexOf('var ' + name + ' =');
    assert.ok(decl > 0, name + ' 必须带赋值声明');
    assert.ok(decl < callAt, name + ' 的赋值必须早于初始化调用（否则 build() 阶段读到 undefined）');
  }
  // 屏蔽初始化失败不得连累面板：两处调用都要单独 try/catch
  assert.match(inject, /try \{ setBlockUpdate\(getBlockUpdate\(\)\); \} catch/);
  assert.match(inject, /try \{ applyInviteHide\(\); \} catch/);
});

test('invite hiding is idempotent and applied at injection time', () => {
  const source = inviteSource();
  // 幂等：复用同 id 的样式元素，不重复创建
  assert.match(source, /var style = document\.getElementById\(INVITE_HIDE_STYLE_ID\)/);
  assert.match(source, /if \(!style\) \{[\s\S]*?appendChild\(style\)/);
  // 1.2.231 事故：只"存在就跳过"会让热更新后的新规则写不进去 → 必须每次同步内容
  assert.match(source, /if \(style\.textContent !== css\) style\.textContent = css;/);
  const callAt = inject.indexOf('applyInviteHide();');
  assert.ok(callAt > 0, '注入时必须调用 applyInviteHide');
  // 与 applyUpdateBlock 同处一个初始化点，且都在 panel-theme-controls 沙箱片段之外
  const fragmentStart = inject.indexOf("var rotationReminderKey = 'workdaddy.account.rotationReminder.'");
  assert.ok(callAt < fragmentStart, '邀请卡片隐藏必须位于沙箱片段之外');
});

test('update-block style also resyncs its content on reinjection', () => {
  const source = blockSource();
  assert.match(source, /var css = updateBlockCss\(\);/);
  assert.match(source, /if \(style\.textContent !== css\) style\.textContent = css;/);
});

// 国内版的营销位是「做任务赢积分好礼」，文案由服务端下发、类名不保证与邀请卡片一致，
// 所以除了按类名隐藏，还必须有按文案兜底的一层。
test('promo cards are hidden by copy as a fallback (covers server-driven campaigns)', () => {
  assert.match(inject, /var PROMO_HIDE_ATTR = 'data-wbs-promo-hidden'/);
  assert.match(inject, /做任务赢积分/);
  assert.match(inject, /完成任务领/);
  // 2026-11 新增的新模型推广卡（国内版「Hy4 正式发布 / Agent 能力大幅跃升！限时免费体验」）
  assert.match(inject, /Hy4 正式发布/);
  assert.match(inject, /限时免费体验/);
  const source = inviteSource();
  // 只扫 conversation-list 的直接子级：会话正文在 cr-document，不会被误伤
  assert.match(source, /document\.querySelectorAll\('\[class\*="conversation-list"\]'\)/);
  assert.match(source, /children\[j\]/);
  // 长度上限把"整个列表容器"排除在外
  assert.match(source, /text\.length > 120/);
  // 活动卡由服务端下发到 wb-slot 插槽，不一定挂在 conversation-list 下，必须一并扫
  assert.match(source, /document\.querySelectorAll\('\[class\*="wb-slot"\]'\)/);
  assert.match(source, /slotText\.length > 300/);
  // 异步渲染的卡片要跟着 DOM 变化补扫，且必须节流
  assert.match(source, /MutationObserver/);
  assert.match(source, /promoHideTimer/);
  // 兜底样式与类名样式共用一张表
  assert.match(source, /display:none !important/);
});

// ---- 真正生效的一层：写客户端 app-config.json 的 startupForceAutoUpdate ----
//
// 2026-11-17 实测：客户端日志里出现
//   [early-silent-startup-update] enabled=true source=hardcoded-fallback
//   [early-silent-startup-update] ready update restored before window, quitting to install version=5.11.4
// 说明「静默安装已下载的更新」由客户端启动流程直接执行，renderer 的 fetch 补丁与 CSS
// 都拦不住；唯一有效手段是把它自己的这个开关显式写成 false。

const os = require('node:os');
const { createUpdateBlock, CONFIG_FILE, CLIENT_APP_CONFIG } = require('../scripts/update-block');
const macList = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'build-mac-dmg.sh'), 'utf8');
const daemonSource = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'daemon.js'), 'utf8');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wbs-update-block-'));
}

function blockHarness() {
  const dataDir = tempDir();
  const clientRoot = tempDir();
  const instance = createUpdateBlock({
    dataDir,
    clientDataRoot: clientRoot,
    log: () => {},
    now: () => '2026-11-17T00:00:00.000Z',
  });
  return { instance, dataDir, clientRoot, cleanup: () => {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(clientRoot, { recursive: true, force: true });
  } };
}

function writeClientConfig(clientRoot, value) {
  const file = path.join(clientRoot, CLIENT_APP_CONFIG);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
  return file;
}

test('update-block 模块导出与路径常量稳定', () => {
  assert.equal(typeof createUpdateBlock, 'function');
  assert.equal(CONFIG_FILE, 'update-block.json');
  assert.equal(CLIENT_APP_CONFIG, path.join('app', 'app-config.json'));
});

test('开关缺省时按关闭处理', () => {
  const h = blockHarness();
  try {
    assert.deepEqual(h.instance.readConfig(), { enabled: false, updatedAt: '' });
    assert.equal(h.instance.configPath(), path.join(h.dataDir, 'update-block.json'));
  } finally { h.cleanup(); }
});

test('写开关后可读回，带 updatedAt', () => {
  const h = blockHarness();
  try {
    const saved = h.instance.writeConfig(true);
    assert.equal(saved.enabled, true);
    assert.equal(saved.updatedAt, '2026-11-17T00:00:00.000Z');
    assert.deepEqual(h.instance.readConfig(), { enabled: true, updatedAt: '2026-11-17T00:00:00.000Z' });
  } finally { h.cleanup(); }
});

test('写客户端配置：只改 startupForceAutoUpdate，其余键原样保留', () => {
  const h = blockHarness();
  try {
    writeClientConfig(h.clientRoot, {
      locale: 'zh-CN',
      personalization: { toneStyle: 'professional', customPrompt: '规则' },
      disableAgentTeams: false,
      sandboxSafetyEnabled: false,
    });
    const result = h.instance.setClientStartupForceAutoUpdate(true);
    assert.equal(result.ok, true);
    assert.equal(result.changed, true);
    assert.equal(result.value, true);

    const written = JSON.parse(fs.readFileSync(path.join(h.clientRoot, CLIENT_APP_CONFIG), 'utf8'));
    assert.equal(written.startupForceAutoUpdate, true, '应写入 true');
    assert.equal(written.locale, 'zh-CN', 'locale 不能被破坏');
    assert.equal(written.disableAgentTeams, false);
    assert.equal(written.sandboxSafetyEnabled, false);
    assert.deepEqual(written.personalization, { toneStyle: 'professional', customPrompt: '规则' },
      '嵌套对象必须原样保留');
  } finally { h.cleanup(); }
});

test('值未变化时 changed=false，不重复写盘', () => {
  const h = blockHarness();
  try {
    writeClientConfig(h.clientRoot, { startupForceAutoUpdate: false, locale: 'zh-CN' });
    const first = h.instance.setClientStartupForceAutoUpdate(false);
    assert.equal(first.ok, true);
    assert.equal(first.changed, false, '已是目标值就不该报变更');
  } finally { h.cleanup(); }
});

test('客户端配置不存在时能创建目录并写入', () => {
  const h = blockHarness();
  try {
    const result = h.instance.setClientStartupForceAutoUpdate(false);
    assert.equal(result.ok, true);
    assert.equal(result.changed, true);
    const written = JSON.parse(fs.readFileSync(path.join(h.clientRoot, CLIENT_APP_CONFIG), 'utf8'));
    assert.equal(written.startupForceAutoUpdate, false);
  } finally { h.cleanup(); }
});

test('没有数据根目录时安全失败', () => {
  const instance = createUpdateBlock({ dataDir: '', clientDataRoot: '', log: () => {} });
  const result = instance.setClientStartupForceAutoUpdate(true);
  assert.equal(result.ok, false);
  assert.match(result.error, /数据根目录/);
  assert.deepEqual(instance.readClientAppConfig(), {});
});

test('启动同步：开关开启时把客户端设为 false（阻止静默安装的关键）', () => {
  const h = blockHarness();
  try {
    writeClientConfig(h.clientRoot, { startupForceAutoUpdate: true, locale: 'zh-CN' });
    h.instance.writeConfig(true);
    const result = h.instance.syncOnStartup();
    assert.equal(result.ok, true);
    assert.equal(result.changed, true);
    const written = JSON.parse(fs.readFileSync(path.join(h.clientRoot, CLIENT_APP_CONFIG), 'utf8'));
    assert.equal(written.startupForceAutoUpdate, false, '开关开启时必须关掉客户端的自动更新');
    assert.equal(written.locale, 'zh-CN');
  } finally { h.cleanup(); }
});

test('启动同步：开关关闭时恢复客户端默认（true）', () => {
  const h = blockHarness();
  try {
    writeClientConfig(h.clientRoot, { startupForceAutoUpdate: false });
    h.instance.writeConfig(false);
    h.instance.syncOnStartup();
    const written = JSON.parse(fs.readFileSync(path.join(h.clientRoot, CLIENT_APP_CONFIG), 'utf8'));
    assert.equal(written.startupForceAutoUpdate, true);
  } finally { h.cleanup(); }
});

test('status 同时反映我们的开关与客户端当前值', () => {
  const h = blockHarness();
  try {
    writeClientConfig(h.clientRoot, { startupForceAutoUpdate: true });
    h.instance.writeConfig(true);
    const status = h.instance.status();
    assert.equal(status.enabled, true, '我们的开关');
    assert.equal(status.clientStartupForceAutoUpdate, true, '客户端当前值（尚未重启，所以还是 true）');
    assert.equal(status.appConfigPath, path.join(h.clientRoot, CLIENT_APP_CONFIG));
  } finally { h.cleanup(); }
});

test('daemon 接线：require、懒加载实例、启动同步、两个路由', () => {
  assert.match(daemonSource, /require\('\.\/update-block\.js'\)/);
  assert.match(daemonSource, /let updateBlock = null;/);
  assert.match(daemonSource, /function getUpdateBlock\(\)/);
  assert.match(daemonSource, /function syncUpdateBlockOnStartup\(\)/);
  assert.match(daemonSource, /try \{ syncUpdateBlockOnStartup\(\); \}/, 'daemon 启动时必须同步');
  assert.match(daemonSource, /p === '\/api\/update-block'/, '必须有状态/切换路由');
  assert.match(daemonSource, /getUpdateBlock\(\)\.status\(\)/);
  assert.match(daemonSource, /needsClientRestart: applied\.changed === true/, '必须告诉面板要重启客户端');
});

test('inject 接线：开关同步到 daemon、拦客户端更新 IPC', () => {
  assert.match(inject, /api\('\/api\/update-block'/, 'setBlockUpdate 必须同步到 daemon');
  for (const channel of ['update:check', 'update:download', 'update:quitAndInstall']) {
    assert.ok(inject.includes(`'${channel}'`), `必须拦 ${channel}`);
  }
  assert.match(inject, /function installUpdateBlockIpc\(/, '安装函数必须存在（带重试参数）');
  assert.match(inject, /function removeUpdateBlockIpc\(\)/);
  // 注入时 window.wb 可能还没挂载，必须重试而不是直接放弃（实测踩过：只装一次永远装不上）
  assert.match(inject, /updateBlockIpcRetry = setTimeout\(function \(\) \{ installUpdateBlockIpc\(tries \+ 1\); \}, 500\)/);
  // applyUpdateBlock 必须同时装上 IPC 拦截
  const source = blockSource();
  assert.match(source, /installUpdateBlockIpc\(\)/);
  assert.match(source, /removeUpdateBlockIpc\(\)/);
});

test('macOS 打包清单包含 update-block.js', () => {
  assert.ok(macList.includes(' update-block.js '), 'build-mac-dmg.sh 暂存清单缺少 update-block.js');
});

// ---- 059: 版本钉住（备份 / 还原 / 启动前应用）与 updater 缓存清理 ----

const {
  normalizePinnedVersion, pickLaunchBinary, ensurePinnedVersionBackup,
  restorePinnedVersion, cleanupUpdaterCache, pinBackupDir, pinVersionDir,
} = require('../scripts/update-block');

function makeInstallRoot() {
  const root = tempDir();
  fs.mkdirSync(path.join(root, 'versions', '5.13.2'), { recursive: true });
  fs.writeFileSync(path.join(root, 'versions', '5.13.2', 'WorkBuddy-app.exe'), 'old');
  return root;
}

test('pinnedVersion 只接受合法版本号，非法值归一化为空', () => {
  assert.equal(normalizePinnedVersion('5.13.2'), '5.13.2');
  assert.equal(normalizePinnedVersion(' 5.13.2 '), '5.13.2');
  assert.equal(normalizePinnedVersion('v5.13.2'), '');
  assert.equal(normalizePinnedVersion('../5.13.2'), '');
  assert.equal(normalizePinnedVersion(''), '');
  assert.equal(normalizePinnedVersion(null), '');
});

test('备份钉住版本到 versions/.workdaddy-pin-<ver>，重复调用不重拷', () => {
  const root = makeInstallRoot();
  try {
    const first = ensurePinnedVersionBackup(root, '5.13.2');
    assert.equal(first.ok, true);
    assert.equal(first.backedUp, true);
    assert.ok(fs.existsSync(path.join(pinBackupDir(root, '5.13.2'), 'WorkBuddy-app.exe')));
    const second = ensurePinnedVersionBackup(root, '5.13.2');
    assert.equal(second.backedUp, false, '已存在备份不得重复复制');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('版本目录不存在时备份安全失败', () => {
  const root = tempDir();
  try {
    const result = ensurePinnedVersionBackup(root, '9.9.9');
    assert.equal(result.ok, false);
    assert.equal(result.error, 'version-missing');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('还原：目标被删后从备份复制回 versions/<pinned>', () => {
  const root = makeInstallRoot();
  try {
    ensurePinnedVersionBackup(root, '5.13.2');
    fs.rmSync(pinVersionDir(root, '5.13.2'), { recursive: true, force: true });
    const result = restorePinnedVersion(root, '5.13.2');
    assert.equal(result.ok, true);
    assert.equal(result.restored, true);
    assert.ok(fs.existsSync(path.join(pinVersionDir(root, '5.13.2'), 'WorkBuddy-app.exe')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('还原：目标已存在时不动它，也不误报', () => {
  const root = makeInstallRoot();
  try {
    ensurePinnedVersionBackup(root, '5.13.2');
    const result = restorePinnedVersion(root, '5.13.2');
    assert.equal(result.ok, true);
    assert.equal(result.restored, false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('还原：备份缺失返回 pin-backup-missing，不抛错', () => {
  const root = makeInstallRoot();
  try {
    fs.rmSync(pinVersionDir(root, '5.13.2'), { recursive: true, force: true });
    const result = restorePinnedVersion(root, '5.13.2');
    assert.equal(result.ok, false);
    assert.equal(result.error, 'pin-backup-missing');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('pickLaunchBinary：钉住版本存在时选它，而不是最高版本', () => {
  const root = tempDir();
  try {
    fs.mkdirSync(path.join(root, 'versions', '5.13.2'), { recursive: true });
    fs.writeFileSync(path.join(root, 'versions', '5.13.2', 'WorkBuddy-app.exe'), 'old');
    fs.mkdirSync(path.join(root, 'versions', '5.14.1'), { recursive: true });
    fs.writeFileSync(path.join(root, 'versions', '5.14.1', 'WorkBuddy-app.exe'), 'new');
    const fallback = path.join(root, 'versions', '5.14.1', 'WorkBuddy-app.exe');
    const picked = pickLaunchBinary(fallback, root, '5.13.2');
    assert.equal(picked, path.join(root, 'versions', '5.13.2', 'WorkBuddy-app.exe'));
    assert.equal(pickLaunchBinary(fallback, root, ''), fallback);
    assert.equal(pickLaunchBinary(fallback, root, '9.9.9'), fallback);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('cleanupUpdaterCache 只删 workbuddy-update* 条目，其余保留', () => {
  const temp = tempDir();
  try {
    fs.mkdirSync(path.join(temp, 'workbuddy-update-x64-workbuddy'), { recursive: true });
    fs.writeFileSync(path.join(temp, 'workbuddy-update-x64-workbuddy', 'a.exe'), 'x');
    fs.writeFileSync(path.join(temp, 'workbuddy-update-x64-workbuddy.tmp'), 'x');
    fs.writeFileSync(path.join(temp, 'other.txt'), 'keep');
    const result = cleanupUpdaterCache(temp);
    assert.equal(result.ok, true);
    assert.equal(result.removed.length, 2);
    assert.equal(fs.existsSync(path.join(temp, 'workbuddy-update-x64-workbuddy')), false);
    assert.equal(fs.existsSync(path.join(temp, 'other.txt')), true);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test('writePinnedVersion：保留 enabled，写入 pinnedVersion', () => {
  const h = blockHarness();
  try {
    h.instance.writeConfig(true);
    const result = h.instance.writePinnedVersion('5.13.2');
    assert.equal(result.ok, true);
    const config = h.instance.readConfig();
    assert.equal(config.enabled, true);
    assert.equal(config.pinnedVersion, '5.13.2');
    const raw = JSON.parse(fs.readFileSync(h.instance.configPath(), 'utf8'));
    assert.equal(raw.pinnedVersion, '5.13.2');
  } finally { h.cleanup(); }
});

test('writeConfig 重写开关时保留已记录的 pinnedVersion', () => {
  const h = blockHarness();
  try {
    h.instance.writePinnedVersion('5.13.2');
    h.instance.writeConfig(false);
    assert.equal(h.instance.readConfig().pinnedVersion, '5.13.2');
    assert.equal(h.instance.readConfig().enabled, false);
  } finally { h.cleanup(); }
});

test('applyUpdateBlockAtLaunch：开关关闭时 no-op，不碰任何文件', () => {
  const root = makeInstallRoot();
  const h = blockHarness();
  try {
    const instance = createUpdateBlock({
      dataDir: h.dataDir, clientDataRoot: h.clientRoot, installRoot: root, log: () => {},
    });
    fs.rmSync(pinVersionDir(root, '5.13.2'), { recursive: true, force: true });
    const result = instance.applyUpdateBlockAtLaunch();
    assert.equal(result.skipped, true);
    assert.equal(fs.existsSync(pinVersionDir(root, '5.13.2')), false, '开关关闭不得还原');
  } finally { h.cleanup(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('applyUpdateBlockAtLaunch：开关开启时还原版本并清理缓存', () => {
  const root = makeInstallRoot();
  const h = blockHarness();
  try {
    const instance = createUpdateBlock({
      dataDir: h.dataDir, clientDataRoot: h.clientRoot, installRoot: root, log: () => {},
    });
    instance.writeConfig(true);
    instance.writePinnedVersion('5.13.2');
    ensurePinnedVersionBackup(root, '5.13.2');
    fs.rmSync(pinVersionDir(root, '5.13.2'), { recursive: true, force: true });
    const tempDir2 = path.join(h.clientRoot, 'client-tmp', 'workbuddy-cn');
    fs.mkdirSync(path.join(tempDir2, 'workbuddy-update-x64-workbuddy'), { recursive: true });
    const result = instance.applyUpdateBlockAtLaunch();
    assert.equal(result.skipped, false);
    assert.equal(result.restored, true);
    assert.ok(fs.existsSync(path.join(pinVersionDir(root, '5.13.2'), 'WorkBuddy-app.exe')));
    assert.deepEqual(result.removed, ['workbuddy-update-x64-workbuddy']);
  } finally { h.cleanup(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('status 暴露 pinnedVersion / pinBackupPresent / installRoot', () => {
  const root = makeInstallRoot();
  const h = blockHarness();
  try {
    const instance = createUpdateBlock({
      dataDir: h.dataDir, clientDataRoot: h.clientRoot, installRoot: root, log: () => {},
    });
    instance.writeConfig(true);
    instance.writePinnedVersion('5.13.2');
    ensurePinnedVersionBackup(root, '5.13.2');
    const status = instance.status();
    assert.equal(status.pinnedVersion, '5.13.2');
    assert.equal(status.pinBackupPresent, true);
    assert.equal(status.installRoot, root);
  } finally { h.cleanup(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('syncOnStartup：开启且无 pinnedVersion 时自动钉住并备份当前版本', () => {
  const root = makeInstallRoot();
  const h = blockHarness();
  try {
    const instance = createUpdateBlock({
      dataDir: h.dataDir, clientDataRoot: h.clientRoot, installRoot: root, log: () => {},
    });
    instance.writeConfig(true);
    const result = instance.syncOnStartup();
    assert.equal(result.ok, true);
    assert.equal(instance.readConfig().pinnedVersion, '5.13.2');
    assert.ok(fs.existsSync(path.join(pinBackupDir(root, '5.13.2'), 'WorkBuddy-app.exe')));
  } finally { h.cleanup(); fs.rmSync(root, { recursive: true, force: true }); }
});

