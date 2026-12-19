#!/usr/bin/env node
/*
 * WorkBuddy 升级后 wwork-tools 是否需要同步修改 —— 自检（只读，无副作用）。
 *
 * 用法：
 *   node scripts/check-upgrade.js
 *
 * 检查：
 *   1. 本机 WorkBuddy 已装版本（versions\<ver>\WorkBuddy-app.exe 是真正的 Electron 主程序）
 *   2. daemon 状态：版本 / CDP 是否连上 / 客户端是否需要带调试参数重启
 *   3. daemon.log 里新版本日志段：注入确认成败、[cdp] 未连接、[wd-compat]、API 非 200
 *   4. 版本化取钥：用新版本 exe 实测 `--wd-compat-print-key`（升级最容易断的一环）
 *   5. 数据契约：sessions 关键列仍可查、auth 文件仍能解密
 *   6. 上游同步水位 UPSTREAM_BASE_VERSION 对比上游最新 tag
 *
 * 退出码：0 = 全部正常；1 = 有需要关注项。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = __dirname;
const DATA_DIR = process.env.WBSWITCH_DATA_DIR || path.join(os.homedir(), 'AppData', 'Roaming', 'WorkDaddy');
const WB_ROOT = process.env.WORKBUDDY_ROOT || 'D:\\Program Files\\workbuddy';
const DAEMON_JS = path.join(SCRIPTS, 'daemon.js');
const fails = [];
const step = (t) => console.log('\n==== ' + t + ' ====');
const fail = (m) => { fails.push(m); console.log('  [X] ' + m); };
const ok = (m) => console.log('  [OK] ' + m);
const warn = (m) => console.log('  [!] ' + m);

function listInstalledVersions() {
  const dir = path.join(WB_ROOT, 'versions');
  let names = [];
  try {
    names = fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && fs.existsSync(path.join(dir, e.name, 'WorkBuddy-app.exe')))
      .map((e) => e.name);
  } catch (_) {}
  const cmp = (a, b) => {
    const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d;
    }
    return 0;
  };
  return names.sort((a, b) => -cmp(a, b));
}

function readApiPort() {
  try {
    const log = fs.readFileSync(path.join(DATA_DIR, 'daemon.log'), 'utf8').slice(-400000);
    const ms = [...log.matchAll(/Web 界面: http:\/\/127\.0\.0\.1:(\d+)/g)];
    if (ms.length) return Number(ms[ms.length - 1][1]);
  } catch (_) {}
  return 47832;
}

async function readDaemonStatus(port) {
  for (const p of [...new Set([port, 47832, 47831, 47830])]) {
    try {
      const r = await fetch(`http://127.0.0.1:${p}/api/status`, { signal: AbortSignal.timeout(3000) });
      if (r.ok) return { port: p, body: await r.json() };
    } catch (_) {}
  }
  return null;
}

function inspectLog(version) {
  const file = path.join(DATA_DIR, 'daemon.log');
  let lines;
  try { lines = fs.readFileSync(file, 'utf8').split(/\r?\n/); } catch (_) { return { missing: true }; }
  const marker = `versions/${version}/`;
  let first = -1, last = -1;
  for (let i = 0; i < lines.length; i++) if (lines[i].includes(marker)) { if (first < 0) first = i; last = i; }
  if (first < 0) return { missing: true };
  // 分段：从该版本最后一次出现往前，遇到上一个版本痕迹为止
  let start = last;
  for (let i = last - 1; i >= 0; i--) {
    if (/versions\/\d+\.\d+\.\d+\//.test(lines[i]) && !lines[i].includes(marker)) { start = i + 1; break; }
  }
  const seg = lines.slice(start).join('\n');
  const confirms = seg.match(/注入结果确认[^\n]*/g) || [];
  const okConfirms = confirms.filter((l) => /root=true widget=true/.test(l)).length;
  const cdpLine = seg.lastIndexOf('注入结果确认');
  const cdpAfter = cdpLine >= 0 && /\[cdp\] 未连接/.test(seg.slice(cdpLine));
  return {
    missing: false,
    firstLine: first + 1,
    injectOk: okConfirms,
    injectBad: confirms.length - okConfirms,
    panelMounted: (seg.match(/panel mounted/g) || []).length,
    cdpNotConnected: (seg.match(/\[cdp\] 未连接/g) || []).length,
    cdpAfterConfirm: cdpAfter,
    wdCompat: (seg.match(/\[wd-compat\]/g) || []).length,
    // 401=未授权探测、404=路由不存在、400=参数校验失败（外部探测/调用错误），都不算升级回归。
    // 只看 5xx 与 403/405/409 这类「接口存在但行为变了」的响应。
    apiBad: (seg.match(/\[api\] [^\n]* [45]\d\d /g) || []).filter((l) => !/\b(400|401|404)\b/.test(l)),
  };
}

function probeKey(version) {
  const exe = path.join(WB_ROOT, 'versions', version, 'WorkBuddy-app.exe');
  if (!fs.existsSync(exe)) return { ok: false, msg: 'exe 不存在' };
  const r = spawnSync(exe, [path.join(SCRIPTS, 'lib.js'), '--wd-compat-print-key'], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    timeout: 15000, encoding: 'utf8',
  });
  if (/WD_COMPAT_KEY [A-Za-z0-9+/=]+/.test(r.stdout || '')) return { ok: true };
  return { ok: false, msg: (r.stderr || '').trim().slice(0, 120) || ('exit=' + r.status) };
}

function probeDataContract() {
  const home = os.homedir();
  const out = { sessions: null, auth: null };
  let SQL;
  try { SQL = require('node:sqlite').DatabaseSync; } catch (_) { SQL = null; }
  if (SQL) {
    try {
      const db = new SQL(path.join(home, '.workbuddy', 'workbuddy.db'), { readOnly: true });
      const cols = db.prepare('pragma table_info(sessions)').all().map((c) => c.name);
      const need = ['id', 'cwd', 'user_id', 'transport', 'title', 'custom_title', 'status', 'created_at', 'updated_at', 'last_activity_at', 'deleted_at', 'is_background_automation'];
      out.sessions = { missingCols: need.filter((c) => !cols.includes(c)), rows: db.prepare('select count(*) c from sessions').get().c };
      db.close();
    } catch (e) { out.sessions = { error: e.message }; }
  }
  try {
    const lib = require(path.join(SCRIPTS, 'lib.js'));
    const authFile = path.join(home, '.workbuddy', 'auth', 'workbuddy-desktop.info');
    if (fs.existsSync(authFile)) {
      const j = lib.wdCompatDecryptAuthJson(JSON.parse(fs.readFileSync(authFile, 'utf8')));
      out.auth = { decrypted: typeof (j.auth && j.auth.accessToken) === 'string' && j.auth.accessToken.length > 0 };
    } else out.auth = { missingFile: true };
  } catch (e) { out.auth = { error: e.message }; }
  return out;
}

async function upstreamLatest() {
  for (const [src, u] of [
    ['gitee', 'https://gitee.com/api/v5/repos/babygoton/WorkDaddy/releases/latest'],
    ['github', 'https://api.github.com/repos/babygoton/WorkDaddy/releases/latest'],
  ]) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': 'wwork-tools-check' }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) continue;
      const j = await r.json();
      if (j && j.tag_name) return { source: src, tag: String(j.tag_name).replace(/^v/i, '') };
    } catch (_) {}
  }
  return null;
}

(async () => {
  console.log('数据目录:', DATA_DIR);
  console.log('WorkBuddy 根:', WB_ROOT);

  step('1. 本机 WorkBuddy 版本');
  const versions = listInstalledVersions();
  if (!versions.length) fail(`${path.join(WB_ROOT, 'versions')} 下没有 WorkBuddy-app.exe`);
  else { ok('已安装: ' + versions.join(', ')); }
  const newest = versions[0];

  step('2. daemon 状态');
  const apiPort = readApiPort();
  const st = await readDaemonStatus(apiPort);
  if (!st) fail('读不到 /api/status（daemon 未运行或端口不对）');
  else {
    ok(`v${st.body.version} (${st.body.buildId})  api=${st.port}`);
    console.log('  CDP 已连接:', st.body.cdp.connected, ' cdp.port=' + st.body.cdp.port, ' error=' + st.body.cdp.error);
    const c = st.body.client || {};
    console.log('  客户端运行:', c.running, ' CDP可达:', c.cdpReachable, ' 需带调试参数重启:', c.needsDebugRelaunch, ' 原因:', c.debugRelaunchReason);
    if (!st.body.cdp.connected) fail('CDP 未连接 —— 注入不会发生');
    if (c.needsDebugRelaunch) fail('客户端需要带调试参数重启');
  }

  step('3. daemon.log 新版本日志段');
  if (!newest) fail('无版本可查日志');
  else {
    const L = inspectLog(newest);
    if (L.missing) fail(`daemon.log 里还没出现 versions/${newest}/ —— WorkBuddy 还没用新版本重启过`);
    else {
      console.log(`  versions/${newest} 首见第 ${L.firstLine} 行`);
      console.log(`  注入确认 ok=${L.injectOk}  失败=${L.injectBad}  面板挂载=${L.panelMounted}`);
      console.log(`  [cdp] 未连接=${L.cdpNotConnected}（最后一次注入确认之后=${L.cdpAfterConfirm}）  [wd-compat]=${L.wdCompat}  API非200=${L.apiBad.length}`);
      if (L.apiBad.length) console.log('  非200样本: ' + L.apiBad.slice(0, 4).map((s) => s.trim().slice(0, 80)).join(' | '));
      if (L.injectBad > 0) fail('注入确认有失败');
      if (L.cdpAfterConfirm) fail('[cdp] 未连接 出现在最后一次注入确认之后');
      if (L.wdCompat > 0) fail('[wd-compat] 出现 —— 取钥/解密可能失败');
      // 非 200 不直接判失败：区分「上游接口 / 第三方失败」（瞬时）与面板本机 API 异常。
      // 本机 API 异常才是 daemon 侧与 5.13.2 不兼容的信号。
      const upstreamBad = L.apiBad.filter((l) => /growth\/today-active|\/api\/growth\//.test(l));
      const localBad = L.apiBad.filter((l) => !/\/api\/growth\//.test(l));
      if (localBad.length) fail(`本机 API 非 200（${localBad.length} 条）：` + localBad.slice(0, 3).map((s) => s.trim().slice(0, 60)).join(' | '));
      else if (upstreamBad.length) warn(`上游接口失败 ${upstreamBad.length} 条（瞬时，非升级问题）：` + upstreamBad.slice(0, 2).map((s) => s.trim().slice(0, 60)).join(' | '));
      if (!L.injectBad && !L.cdpAfterConfirm && !L.wdCompat && !localBad.length) ok('注入/接口/解密日志正常（仅上游瞬时失败不影响结论）');
    }
  }

  step('4. 取钥测试（版本化 exe）');
  if (newest) {
    const r = probeKey(newest);
    if (r.ok) ok(`WorkBuddy-app.exe (${newest}) 取钥成功`);
    else fail(`取钥失败: ${r.msg}`);
  }

  step('5. 数据契约（5.13.2 实测）');
  const dc = probeDataContract();
  if (dc.sessions && dc.sessions.missingCols) {
    if (dc.sessions.missingCols.length) fail('sessions 表缺列: ' + dc.sessions.missingCols.join(','));
    else ok(`sessions 表可查（${dc.sessions.rows} 行，关键列齐全）`);
  } else if (dc.sessions && dc.sessions.error) fail('sessions 表读取失败: ' + dc.sessions.error);
  if (dc.auth && dc.auth.decrypted) ok('auth/workbuddy-desktop.info 可解密（字段信封格式未变）');
  else if (dc.auth && dc.auth.missingFile) warn('未找到 ~/.workbuddy/auth/workbuddy-desktop.info');
  else if (dc.auth && dc.auth.error) fail('auth 解密失败: ' + dc.auth.error);
  else if (dc.auth) fail('auth 解密后无 accessToken —— 字段信封格式可能变了');

  step('6. 上游版本 / 同步水位');
  const daemonSrc = fs.readFileSync(DAEMON_JS, 'utf8');
  const m = daemonSrc.match(/const UPSTREAM_BASE_VERSION = '([^']+)'/);
  const base = m ? m[1] : '(未找到)';
  console.log('  UPSTREAM_BASE_VERSION:', base);
  const up = await upstreamLatest();
  if (!up) warn('上游版本查询失败（gitee 403 / github 404 都可能），看面板「关于」或 /api/update-check');
  else {
    console.log(`  上游最新: ${up.tag} (${up.source})`);
    const cmp = (a, b) => {
      const pa = a.split(/[^0-9]+/).filter(Boolean).map(Number), pb = b.split(/[^0-9]+/).filter(Boolean).map(Number);
      for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
      return 0;
    };
    if (cmp(up.tag, base) > 0) warn(`上游有更新 ${base} -> ${up.tag}：按 FORK.md 第 5 节增量移植（不要 merge）`);
    else ok('上游无新版本，水位无需同步');
  }

  console.log('');
  if (fails.length) { console.log(`结论: 有 ${fails.length} 项需要关注：`); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
  console.log('结论: 未发现需要同步修改的迹象');
})();
