'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { readWorkBuddyTarget } = require('./workbuddy-target.js');

// 注意：此处用 plat 而非 platform，避免与 getProfile 内部的 platform 字符串参数混淆
const plat = require('./platform.js');

const home = plat.home;
const IS_WIN = plat.IS_WIN;
const IS_LINUX = plat.IS_LINUX;
// 应用支持根：macOS ~/Library/Application Support / Windows %APPDATA% / Linux $XDG_CONFIG_HOME(~/.config)
const appSupport = plat.appSupport;
// 扩展数据根：登录凭据就落在 <localSupport>/CodeBuddyExtension/Data/Public/auth 下，
// 三平台同构，仅根不同（macOS 与 appSupport 相同；Windows 用 %LOCALAPPDATA%；Linux 用 $XDG_DATA_HOME）
const localSupport = plat.localSupport;
const extensionAuth = plat.extensionAuth;

// WorkBuddy 5.13.1 起官方只认 <dataRoot>/auth/<file>（存在该文件、其 .logged-out 或 .migrated 即不再读旧目录），
// 旧 CodeBuddyExtension 目录的写入客户端不读，切号会静默失效。探测失败时沿用旧路径，兼容 5.12.x。
function migratedAuthFile(dataRoot, legacyFile, fileName) {
  try {
    const dir = path.join(dataRoot, 'auth');
    const file = path.join(dir, fileName);
    if (fs.existsSync(file) || fs.existsSync(file + '.migrated')) return file;
  } catch (_) { /* 权限或路径异常时沿用旧路径 */ }
  return legacyFile;
}

// Linux 没有 .app 包，官方包把 Electron 主程序直接铺在安装目录（实测 5.5.4：
// /opt/WorkBuddy/workbuddy）。海外版常见做法是复制应用副本到 XDG 数据目录。
const LINUX_APP_KIND = {
  'WorkBuddy': 'workbuddy',
  'WorkBuddy AI': 'workbuddy-ai',
  'CodeBuddy CN': 'codebuddy-cn',
  'CodeBuddy': 'codebuddy',
};

// Windows 可执行名与安装目录名不完全一致（AI 国际版 exe 为 WorkBuddyAI.exe，无空格；
// win-launcher 进程枚举与 PR#8 实机已确认）。winExec 缺省时用安装目录同名 .exe，找不到时
// win-launcher 仍有进程/注册表兜底。
const appPath = (name, winExec, winDir) =>
  IS_WIN
    ? path.join(localSupport, 'Programs', winDir || name, winExec || `${winDir || name}.exe`)
    : IS_LINUX
      ? plat.linuxAppBinary(LINUX_APP_KIND[name] || 'workbuddy')
      : `/Applications/${name}.app`;

// Current CN builds use "CodeBuddy CN.exe" while international builds use
// "CodeBuddy.exe". Older CN builds used the international filename, so product
// metadata remains the final identity check before selecting or stopping one.
function isCodeBuddyBinary(binary, profileId) {
  if (!['codebuddy-cn','codebuddy-intl'].includes(profileId)) return false;
  try {
    const name = path.basename(binary).toLowerCase();
    const validName = profileId === 'codebuddy-cn'
      ? name === 'codebuddy cn.exe' || name === 'codebuddy.exe'
      : name === 'codebuddy.exe';
    if (!validName) return false;
    const product = JSON.parse(fs.readFileSync(path.join(path.dirname(binary),'resources','app','product.json'),'utf8'));
    return product.applicationName === (profileId === 'codebuddy-cn' ? 'buddycn' : 'buddy');
  } catch (_) { return false; }
}

function sharedDataDir() {
  return path.join(appSupport, 'WorkDaddy');
}

const PROFILES = {
  'workbuddy-cn': {
    id: 'workbuddy-cn', name: 'WorkBuddy', appName: 'WorkDaddy', packageName: 'WorkDaddy', region: 'cn', kind: 'workbuddy', mode: 'agents',
    appPath: appPath('WorkBuddy'),
    dataRoot: path.join(home, '.workbuddy'),
    authFile: migratedAuthFile(path.join(home, '.workbuddy'),
      path.join(extensionAuth, 'workbuddy-desktop.info'), 'workbuddy-desktop.info'),
    sessionDb: path.join(home, '.workbuddy', 'workbuddy.db'),
    modelsFile: path.join(home, '.workbuddy', 'models.json'),
    // billing/积分/签到/无感登录 API host（与 auth.domain 一致；国际版为 www.workbuddy.ai）
    apiHost: 'https://www.codebuddy.cn',
    capabilities: { accounts: true, sessions: true, models: true, stashPrompt: true, theme: true, checkin: true, growthDaily: true },
    targetHints: ['workbuddy'],
  },
  'workbuddy-ai': {
    id: 'workbuddy-ai', name: 'WorkBuddy AI', appName: 'WorkDaddy AI', packageName: 'WorkDaddy-AI', region: 'intl', kind: 'workbuddy', mode: 'agents',
    // Windows 安装目录无空格：%LOCALAPPDATA%\Programs\WorkBuddyAI\WorkBuddyAI.exe（PR#8 实机确认）
    appPath: appPath('WorkBuddy AI', 'WorkBuddyAI.exe', 'WorkBuddyAI'),
    dataRoot: path.join(home, '.workbuddy-ai'),
    authFile: migratedAuthFile(path.join(home, '.workbuddy-ai'),
      path.join(extensionAuth, 'workbuddy-desktop-ai.info'), 'workbuddy-desktop-ai.info'),
    sessionDb: path.join(home, '.workbuddy-ai', 'workbuddy.db'),
    // 模型配置文件：国际版用 ~/.workbuddy-ai/models.json，国内版用 ~/.workbuddy/models.json，
    // 两者独立（勿改共用）。“从 XX 导入”即把另一端文件中的模型合并进本端文件。
    modelsFile: path.join(home, '.workbuddy-ai', 'models.json'),
    apiHost: 'https://www.workbuddy.ai',
    capabilities: { accounts: true, sessions: true, models: true, stashPrompt: true, theme: true, checkin: true, growthDaily: false, builtinAutomations: false },
    targetHints: ['workbuddy ai', 'workbuddy'],
  },
  'codebuddy-cn': {
    id: 'codebuddy-cn', name: 'CodeBuddy CN', appName: 'CodeDaddy CN', packageName: 'CodeDaddy-CN', nativeDebugPort: 9244, oauthPlatform:'ide', authApiHost:'https://copilot.tencent.com', region: 'cn', kind: 'codebuddy', mode: 'auto',
    appPath: appPath('CodeBuddy CN', 'CodeBuddy CN.exe'),
    binaryNames: ['CodeBuddy CN.exe', 'CodeBuddy.exe'],
    historyRoot: path.dirname(path.dirname(extensionAuth)),
    userDataRoot: path.join(appSupport, 'CodeBuddy CN'),
    dataRoot: path.join(home, '.codebuddy'),
    authFile: path.join(sharedDataDir(), 'profiles', 'codebuddy-cn', 'native-current.info'),
    sessionDb: path.join(appSupport, 'CodeBuddy CN', 'codebuddy-sessions.vscdb'),
    // CodeBuddy 的自定义模型配置由 Electron 主进程写入用户目录；
    // User/globalStorage/state.vscdb 只保存 VS Code 状态，不是模型配置。
    modelsFile: path.join(home, '.codebuddy', 'models.json'),
    apiHost: 'https://www.codebuddy.cn',
    // quickPhrases：CodeBuddy 只开放「快捷短语」（输入框下方快捷指令按钮 + 面板管理页），
    // 其余 composer 增强（暂存提示词、消息索引、用量汇总、分支）保持关闭。
    capabilities: { accounts: true, sessions: true, models: true, stashPrompt: false, quickPhrases: true, nativeComposer: true, theme: true, themeTakeover: false, enhance: false, panelAppearance: 'native', robotStyle: 'black', apiTransport: 'cdp', checkin: true, growthDaily: true },
    targetHints: ['codebuddy cn'],
  },
  'codebuddy-intl': {
    id: 'codebuddy-intl', name: 'CodeBuddy', appName: 'CodeDaddy', packageName: 'CodeDaddy', nativeDebugPort: 9245, oauthPlatform:'ide', authApiHost:'https://www.codebuddy.ai', region: 'intl', kind: 'codebuddy', mode: 'auto',
    appPath: appPath('CodeBuddy'),
    binaryNames: ['CodeBuddy.exe'],
    historyRoot: path.dirname(path.dirname(extensionAuth)),
    userDataRoot: path.join(appSupport, 'CodeBuddy'),
    dataRoot: path.join(home, '.codebuddy'),
    authFile: path.join(sharedDataDir(), 'profiles', 'codebuddy-intl', 'native-current.info'),
    sessionDb: path.join(appSupport, 'CodeBuddy', 'codebuddy-sessions.vscdb'),
    modelsFile: path.join(home, '.codebuddy', 'models.json'),
    apiHost: 'https://www.codebuddy.ai',
    capabilities: { accounts: true, sessions: true, models: true, stashPrompt: false, quickPhrases: true, nativeComposer: true, theme: true, themeTakeover: false, enhance: false, panelAppearance: 'native', robotStyle: 'black', apiTransport: 'cdp', checkin: false, builtinAutomations: false },
    targetHints: ['codebuddy'],
  },
};

function compareVersions(a, b) {
  const left = String(a || '').split(/[^0-9]+/).filter(Boolean).map(Number);
  const right = String(b || '').split(/[^0-9]+/).filter(Boolean).map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const diff = (left[index] || 0) - (right[index] || 0);
    if (diff) return diff;
  }
  return 0;
}

// WorkBuddy 5.12+ 版本化目录：根目录 exe 是启动器 stub，真主程序在 versions\<ver>\<stem>-app.exe。
function resolveWorkBuddyVersionedRuntime(binary, platform = process.platform) {
  if (platform !== 'win32') return null;
  const pathApi = path.win32;
  const launcher = String(binary || '').trim();
  if (!launcher) return null;
  const dir = pathApi.dirname(launcher);
  const base = pathApi.basename(launcher);
  const parentName = pathApi.basename(pathApi.dirname(dir)).toLowerCase();
  if (parentName === 'versions' && /-app\.exe$/i.test(base)) {
    const version = pathApi.basename(dir);
    if (!/^\d+(?:\.\d+){1,3}$/.test(version)) return null;
    const installRoot = pathApi.dirname(pathApi.dirname(dir));
    return {
      version,
      appExe: launcher,
      installRoot,
      launcher: pathApi.join(installRoot, base.replace(/-app\.exe$/i, '') + '.exe'),
    };
  }
  const appName = `${base.replace(/\.exe$/i, '')}-app.exe`;
  const versionsDir = pathApi.join(dir, 'versions');
  let entries = [];
  try {
    entries = fs.readdirSync(versionsDir, { withFileTypes: true });
  } catch (_) {
    return null;
  }
  let best = null;
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d+(?:\.\d+){1,3}$/.test(entry.name)) continue;
    const appExe = pathApi.join(versionsDir, entry.name, appName);
    try {
      if (!fs.statSync(appExe).isFile()) continue;
    } catch (_) {
      continue;
    }
    if (!best || compareVersions(entry.name, best.version) > 0) {
      best = { version: entry.name, appExe, installRoot: pathApi.normalize(dir), launcher };
    }
  }
  return best;
}

function workBuddyDevAuthFile(profile) {
  if (!profile || !profile.authFile) return profile && profile.authFile;
  const dir = profile.dataRoot ? path.join(profile.dataRoot, 'auth') : path.dirname(profile.authFile);
  const name = path.basename(profile.authFile);
  const devName = /\.info$/i.test(name) ? name.replace(/(?:-dev)?\.info$/i, '-dev.info') : `${name}-dev`;
  return path.join(dir, devName);
}

// NODE_ENV=development 时 WorkBuddy 读写 <dataRoot>/auth/<id>-dev.info；
// 仅在全新隔离目标尚无任何状态时从现有登录文件复制一次，避免覆盖用户真实退出/切换结果。
function ensureWorkBuddyDevAuth(profile) {
  if (!profile || !profile.remoteDebugDevMode) return false;
  const target = profile.authFile;
  const source = profile.authFileSource;
  if (!target || !source || path.resolve(target) === path.resolve(source)) return false;
  if (fs.existsSync(target) || fs.existsSync(`${target}.migrated`) || fs.existsSync(`${target}.logged-out`)) return false;
  if (!fs.existsSync(source) || fs.existsSync(`${source}.logged-out`)) return false;
  try {
    if (!fs.statSync(source).isFile()) return false;
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    const temporary = `${target}.wbs-tmp-${process.pid}-${Date.now()}`;
    fs.copyFileSync(source, temporary);
    try { fs.chmodSync(temporary, 0o600); } catch (_) {}
    try {
      fs.renameSync(temporary, target);
    } catch (error) {
      try { fs.unlinkSync(temporary); } catch (_) {}
      if (error && ['EEXIST', 'EPERM'].includes(error.code) && fs.existsSync(target)) return false;
      return false;
    }
    try {
      fs.writeFileSync(`${target}.migrated`, JSON.stringify({
        version: 1,
        result: 'copied',
        migratedAt: new Date().toISOString(),
      }), { mode: 0o600 });
    } catch (_) { /* 标记只防未来重复迁移，写失败不影响已有登录文件 */ }
    return true;
  } catch (_) {
    return false;
  }
}

function applyWorkBuddyRuntimeCompat(profile, options = {}) {
  if (!profile || profile.kind !== 'workbuddy' || profile.customTarget) return profile;
  const platform = options.platform || process.platform;
  const runtime = resolveWorkBuddyVersionedRuntime(profile.appPath, platform);
  if (!runtime) return profile;
  const names = Array.from(new Set([
    ...(profile.binaryNames || []),
    path.win32.basename(runtime.appExe),
  ]));
  const compatible = { ...profile, binaryNames: names, versionedRuntime: runtime };
  // 5.14.1 打包版会剥离 --remote-debugging-port，只认 NODE_ENV=development + WORKBUDDY_REMOTE_DEBUGGING_PORT。
  if (compareVersions(runtime.version, '5.14.1') >= 0) {
    compatible.cdp = { ...(profile.cdp || {}), mode: 'environment' };
    compatible.remoteDebugDevMode = true;
    compatible.authFileSource = profile.authFileSource || profile.authFile;
    compatible.authFile = workBuddyDevAuthFile(profile);
  }
  return compatible;
}

function applyWorkBuddyTarget(profile, target) {
  if (!target || !target.configured || !target.binary) return profile;
  if (target.clientType === 'official') {
    // target 只记录安装根 exe 名，profile 的版本化别名（WorkBuddy-app.exe）不能丢。
    const names = Array.from(new Set([
      ...(target.processNames || [path.basename(target.binary)]),
      ...(profile.binaryNames || []),
    ]));
    return {
      ...profile,
      appPath: target.binary,
      binaryNames: names,
      cdp: target.cdp || { mode: 'argument' },
      configuredTarget: true,
      customTarget: false,
      targetVersion: target.version || '',
      lockTargetVersion: false,
    };
  }
  return {
    ...profile,
    appPath: target.binary,
    ...(target.dataRoot ? { dataRoot: target.dataRoot } : {}),
    authFile: target.authFile || null,
    ...(target.sessionDb ? { sessionDb: target.sessionDb } : {}),
    ...(target.modelsFile ? { modelsFile: target.modelsFile } : {}),
    apiHost: target.apiHost || '',
    capabilities: { ...profile.capabilities, ...(target.capabilities || {}) },
    targetHints: [...(target.targetHints || [])],
    binaryNames: target.processNames || [target.processName || path.basename(target.binary)],
    cdp: target.cdp || { mode: 'argument' },
    configuredTarget: true,
    customTarget: true,
    targetVersion: target.version || '',
    lockTargetVersion: false,
  };
}

function getProfile(id = process.env.WBSWITCH_PROFILE || 'workbuddy-cn', options = {}) {
  const key = String(id || '').trim().toLowerCase();
  if (PROFILES[key]) {
    const base = PROFILES[key];
    if (base.kind !== 'workbuddy') return base;
    const platform = options.platform || process.platform;
    const env = options.env || process.env;
    const dataDir = options.dataDir || env.WBSWITCH_DATA_DIR || profileDataDir(base);
    const target = readWorkBuddyTarget({ dataDir, profileId: key, env, platform });
    return applyWorkBuddyRuntimeCompat(applyWorkBuddyTarget(base, target), { platform, env });
  }
  throw new Error(`未知客户端 profile: ${id}`);
}

function listProfiles() { return Object.values(PROFILES).map((p) => ({ ...p, capabilities: { ...p.capabilities }, targetHints: [...p.targetHints] })); }

function listInstalledModelSources(activeId) {
  const active = PROFILES[activeId];
  return Object.keys(PROFILES)
    .filter((id) => id !== activeId)
    .map((id) => PROFILES[id])
    .map((profile) => {
      const installed = fs.existsSync(profile.appPath);
      const available = fs.existsSync(profile.modelsFile);
      // 防御：仅当两端模型文件实际指向同一路径时才视为共享（正常情况
      // CN/AI 各用各的 models.json，可互相导入；若未来某端路径缺失需容错）
      const shared = !!(active && active.modelsFile && profile.modelsFile &&
        path.resolve(active.modelsFile) === path.resolve(profile.modelsFile));
      return {
        profileId: profile.id,
        name: profile.name,
        modelsFile: profile.modelsFile,
        installed,
        available,
        shared,
      };
    });
}

function profileDataDir(profile, configured) {
  if (configured) return configured;
  if (profile.id === 'workbuddy-cn') return sharedDataDir();
  return path.join(sharedDataDir(), 'profiles', profile.id);
}

module.exports = {
  applyWorkBuddyRuntimeCompat,
  applyWorkBuddyTarget,
  compareVersions,
  ensureWorkBuddyDevAuth,
  getProfile,
  isCodeBuddyBinary,
  listInstalledModelSources,
  listProfiles,
  profileDataDir,
  PROFILES,
  resolveWorkBuddyVersionedRuntime,
  sharedDataDir,
  workBuddyDevAuthFile,
};
