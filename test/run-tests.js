'use strict';

// 本机 WorkBuddy 通过 NODE_OPTIONS 预载 node-language-shim.cjs，把 TEMP/TMP 重定向到
// <真实数据目录>/client-tmp/<profile>。直接 `node --test` 时用例里的 mkdtempSync(os.tmpdir())
// 会落进真实数据目录，fixture 账号被 daemon 当成当前登录身份，表现为「一跑测试就被切号」。
// 这里做两件事：把临时目录挪到隔离目录并清掉 NODE_OPTIONS；跑完对比真实登录态快照，
// 一旦发现 uid 变了或账号目录多了文件，立即报警并给出撤销指引（不静默继续）。

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const repoRoot = path.join(__dirname, '..');
const testDir = __dirname;
const isolatedRoot = path.join(process.env.LOCALAPPDATA || os.homedir(), 'WorkDaddyTestTmp');
const isolatedTmp = path.join(isolatedRoot, 'tmp');
const isolatedHome = path.join(isolatedRoot, 'home');
const isolatedAppData = path.join(isolatedRoot, 'AppData', 'Roaming');
const isolatedLocalAppData = path.join(isolatedRoot, 'AppData', 'Local');

// 真实登录态：auth 文件决定「当前账号」，accounts 目录决定「账号列表」。
// 只比 uid 与文件名，不比全文——daemon 正常刷新 token 也会改文件内容。
const realAuthFile = path.join(os.homedir(), '.workbuddy', 'auth', 'workbuddy-desktop.info');
const realDataDir = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'WorkDaddy');
const realAccountsDir = path.join(realDataDir, 'accounts');

function snapshotLogin() {
  const snap = { authUid: null, accounts: [], metaAccounts: [] };
  try {
    const json = JSON.parse(fs.readFileSync(realAuthFile, 'utf8'));
    snap.authUid = (json && json.account && json.account.uid) || null;
  } catch (_) {}
  try {
    snap.accounts = fs.readdirSync(realAccountsDir).filter((name) => name.endsWith('.info')).sort();
  } catch (_) {}
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(realDataDir, 'meta.json'), 'utf8'));
    snap.metaAccounts = Object.keys((meta && meta.accounts) || {}).sort();
  } catch (_) {}
  return snap;
}

function diffLogin(before, after) {
  const problems = [];
  if (before.authUid && after.authUid !== before.authUid) {
    problems.push(`当前登录 uid 被改写: ${before.authUid} -> ${after.authUid}`);
  }
  const newFiles = after.accounts.filter((name) => !before.accounts.includes(name));
  if (newFiles.length) problems.push('账号目录新增文件: ' + newFiles.join(', '));
  const newMeta = after.metaAccounts.filter((uid) => !before.metaAccounts.includes(uid));
  if (newMeta.length) problems.push('meta.json 新增账号: ' + newMeta.join(', '));
  return problems;
}

function testFiles(argv) {
  if (argv.length) return argv;
  return fs.readdirSync(testDir)
    .filter((name) => name.endsWith('.test.js'))
    .sort()
    .map((name) => path.join(testDir, name));
}

fs.mkdirSync(isolatedTmp, { recursive: true });
fs.mkdirSync(isolatedHome, { recursive: true });
fs.mkdirSync(isolatedAppData, { recursive: true });
fs.mkdirSync(isolatedLocalAppData, { recursive: true });

const env = { ...process.env };
delete env.NODE_OPTIONS;
env.TEMP = isolatedTmp;
env.TMP = isolatedTmp;
env.TMPDIR = isolatedTmp;
env.WORKDADDY_TEST_TMP = isolatedTmp;
// platform.js 的 home = os.homedir()，Windows 上取 USERPROFILE（HOME 不生效），
// 登录凭据目录挂在它下面；不隔离这一项，漏传 dir 的用例会直接写用户真实凭据。
env.USERPROFILE = isolatedHome;
env.HOME = isolatedHome;
// platform.js 在 Windows 用 APPDATA 定数据目录、LOCALAPPDATA 定登录凭据目录。
// 不隔离这两个，任何漏传 dir 的用例都会直接写到用户真实账号上。
env.APPDATA = isolatedAppData;
env.LOCALAPPDATA = isolatedLocalAppData;

const before = snapshotLogin();
console.log(`[run-tests] 隔离临时目录: ${isolatedTmp}`);
console.log(`[run-tests] 保护中的登录态: uid=${before.authUid || '?'} 账号数=${before.accounts.length}`);

const child = spawn(process.execPath, ['--test', ...testFiles(process.argv.slice(2))], {
  cwd: repoRoot,
  env,
  stdio: 'inherit',
  windowsHide: true,
});

child.on('exit', (code, signal) => {
  const problems = diffLogin(before, snapshotLogin());
  if (problems.length) {
    console.error('\n[run-tests] 真实登录态被污染（隔离未覆盖到）:');
    problems.forEach((line) => console.error('  - ' + line));
    console.error('[run-tests] 处理建议: 面板切回原账号；新增的 accounts/*.info 移入回收站；meta.json 删除对应 accounts/accountIdentities 键。');
  } else {
    console.log('\n[run-tests] 真实登录态未变化');
  }
  if (signal) {
    console.error('测试进程被信号中断: ' + signal);
    process.exit(1);
  }
  process.exit((code === null ? 1 : code) || (problems.length ? 2 : 0));
});
