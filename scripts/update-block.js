'use strict';

// 屏蔽客户端自动更新。
//
// 为什么必须做到这一层（2026-11-17 实测）：
//   客户端启动时会读 `<dataRoot>/app/app-config.json` 的 `startupForceAutoUpdate`，
//   决定是否「把已下载的更新静默装掉」，日志形如：
//     [early-silent-startup-update] enabled=true source=hardcoded-fallback
//     [early-silent-startup-update] ready update restored before window, quitting to install version=5.11.4
//   该字段缺省时落到 hardcoded-fallback = true —— 这就是「启用了屏蔽却仍被自动更新」的真正原因。
//
// 之前那三层为什么都不够：
//   1. renderer 的 `window.fetch` 补丁拦不到主进程的 `electron.net.fetch('/v2/update')`；
//   2. 静默安装由启动流程 `tryEarlySilentStartupUpdate` 触发，完全不经过 renderer；
//   3. CSS 只能隐藏更新入口，拦不住已经发生的下载与安装。
// 只有写客户端自己的这个官方开关才能真正阻止「版本被悄悄换掉」；CSS 与 IPC 拦截只做 UI 收尾。
//
// 约束：
//   - 只改 `startupForceAutoUpdate` 一个键，其余键原样保留；
//   - 原子写（tmp + rename），失败不影响原文件；
//   - 客户端只在**启动时**读这个字段，因此改动需要重启客户端才生效。

const fs = require('fs');
const path = require('path');
const { resolveWorkBuddyVersionedRuntime } = require('./profiles.js');

const CONFIG_FILE = 'update-block.json';
const CLIENT_APP_CONFIG = path.join('app', 'app-config.json');
const PIN_DIR_PREFIX = '.workdaddy-pin-';
const VERSION_RE = /^\d+(?:\.\d+){1,3}$/;
const CLIENT_TEMP_DIR = path.join('client-tmp', 'workbuddy-cn');
const UPDATER_CACHE_RE = /^workbuddy-update(?:-|$)/i;

function normalizePinnedVersion(value) {
  const version = String(value || '').trim();
  return VERSION_RE.test(version) ? version : '';
}

// 「已钉住版本」的备份副本放在 versions/.workdaddy-pin-<ver>。官方 VersionsGC 只扫
// 纯数字目录名（^\d+(?:\.\d+){1,3}$），点号前缀目录它不认识，因此不会被 GC 删掉。
function pinBackupDir(installRoot, pinned) {
  return path.join(installRoot, 'versions', `${PIN_DIR_PREFIX}${pinned}`);
}

function pinVersionDir(installRoot, pinned) {
  return path.join(installRoot, 'versions', pinned);
}

function binaryStem(binary) {
  return path.basename(String(binary || '')).replace(/\.exe$/i, '');
}

// 版本化安装的 exe 命名是 `<stem>-app.exe`（如 WorkBuddy-app.exe）；传入的 binary 可能是
// 根目录 stub `WorkBuddy.exe`，也可能是 `versions/<v>/WorkBuddy-app.exe`，两种都要兼容。
function versionedAppExe(installRoot, pinned, binary) {
  const stem = binaryStem(binary).replace(/-app$/i, '') || 'workbuddy';
  return path.join(pinVersionDir(installRoot, pinned), `${stem}-app.exe`);
}

// 开关打开且钉住版本可用时，启动器选 pinned 而不是「最高版本」——
// 官方把指针切到新版本后，这里负责把它拉回来。
function pickLaunchBinary(binary, installRoot, pinned) {
  const version = normalizePinnedVersion(pinned);
  if (!version || !installRoot) return binary;
  const appExe = versionedAppExe(installRoot, version, binary);
  try {
    return fs.statSync(appExe).isFile() ? appExe : binary;
  } catch (_) {
    return binary;
  }
}

function ensurePinnedVersionBackup(installRoot, pinned) {
  const version = normalizePinnedVersion(pinned);
  if (!installRoot || !version) return { ok: false, error: 'version-invalid' };
  const source = pinVersionDir(installRoot, version);
  const backup = pinBackupDir(installRoot, version);
  try {
    if (!fs.existsSync(source)) return { ok: false, error: 'version-missing' };
    if (!fs.statSync(source).isDirectory()) return { ok: false, error: 'version-missing' };
    if (fs.existsSync(backup)) return { ok: true, backedUp: false, backupPath: backup };
    fs.cpSync(source, backup, { recursive: true, force: true });
    return { ok: true, backedUp: true, backupPath: backup };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) };
  }
}

function restorePinnedVersion(installRoot, pinned) {
  const version = normalizePinnedVersion(pinned);
  if (!installRoot || !version) return { ok: false, error: 'version-invalid' };
  const target = pinVersionDir(installRoot, version);
  const backup = pinBackupDir(installRoot, version);
  try {
    if (fs.existsSync(target)) return { ok: true, restored: false, version };
    if (!fs.existsSync(backup)) return { ok: false, error: 'pin-backup-missing' };
    fs.cpSync(backup, target, { recursive: true, force: true });
    return { ok: true, restored: true, version };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) };
  }
}

// 只清官方 updater 的缓存条目，目录里其余文件一律不动（用户临时文件不归这里管）。
function cleanupUpdaterCache(tempDir) {
  const removed = [];
  if (!tempDir) return { ok: false, removed, error: 'temp-missing' };
  let entries = [];
  try {
    entries = fs.readdirSync(tempDir, { withFileTypes: true });
  } catch (error) {
    return { ok: false, removed, error: String((error && error.message) || error) };
  }
  for (const entry of entries) {
    if (!UPDATER_CACHE_RE.test(entry.name)) continue;
    const full = path.join(tempDir, entry.name);
    try {
      if (entry.isDirectory()) fs.rmSync(full, { recursive: true, force: true });
      else fs.rmSync(full, { force: true });
      removed.push(entry.name);
    } catch (_) {}
  }
  return { ok: true, removed };
}

function createUpdateBlock(options = {}) {
  const dataDir = options.dataDir || '';
  const clientDataRoot = options.clientDataRoot || '';
  const installRoot = options.installRoot || '';
  const log = typeof options.log === 'function' ? options.log : () => {};
  const now = typeof options.now === 'function' ? options.now : () => new Date().toISOString();

  function configPath() {
    return dataDir ? path.join(dataDir, CONFIG_FILE) : '';
  }

  function appConfigPath() {
    return clientDataRoot ? path.join(clientDataRoot, CLIENT_APP_CONFIG) : '';
  }

  function readConfig() {
    const file = configPath();
    if (!file) return { enabled: false, updatedAt: '' };
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { enabled: false, updatedAt: '' };
      const pinnedVersion = normalizePinnedVersion(parsed.pinnedVersion);
      const result = { enabled: parsed.enabled === true, updatedAt: String(parsed.updatedAt || '') };
      if (pinnedVersion) result.pinnedVersion = pinnedVersion;
      return result;
    } catch (_) {
      return { enabled: false, updatedAt: '' };
    }
  }

  function writeConfig(enabled) {
    const file = configPath();
    if (!file) return { enabled: false, updatedAt: '' };
    const previous = readConfig();
    const next = { enabled: enabled === true, updatedAt: now() };
    if (previous.pinnedVersion) next.pinnedVersion = previous.pinnedVersion;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch (error) {
      log(`[update-block] 写入开关失败: ${error && error.message ? error.message : error}`);
    }
    return next;
  }

  function writePinnedVersion(pinned) {
    const file = configPath();
    const version = normalizePinnedVersion(pinned);
    if (!file) return { ok: false, error: 'data-dir-missing' };
    if (!version) return { ok: false, error: 'version-invalid' };
    const previous = readConfig();
    const next = { enabled: previous.enabled === true, updatedAt: now(), pinnedVersion: version };
    // 保留文件里的其它键（如以后新增的字段），只覆盖这三个。
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
      fs.renameSync(tmp, file);
      return { ok: true, pinnedVersion: version };
    } catch (error) {
      return { ok: false, error: String((error && error.message) || error) };
    }
  }

  function readClientAppConfig() {
    const file = appConfigPath();
    if (!file) return {};
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  // 只改一个字段，其余原样保留。返回值里的 changed 决定面板是否提示「需要重启客户端」。
  function setClientStartupForceAutoUpdate(enabled) {
    const file = appConfigPath();
    if (!file) return { ok: false, error: '当前 profile 没有数据根目录' };
    const desired = enabled === true;
    const current = readClientAppConfig();
    if (current.startupForceAutoUpdate === desired) {
      return { ok: true, changed: false, value: desired, file };
    }
    try {
      const next = Object.assign({}, current, { startupForceAutoUpdate: desired });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.wbs-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n');
      fs.renameSync(tmp, file);
      return { ok: true, changed: true, value: desired, file };
    } catch (error) {
      return { ok: false, error: String((error && error.message) || error) };
    }
  }

  // 客户端每次启动都会重读 app-config.json，所以 daemon 每次启动都要把持久化开关同步下去，
  // 否则客户端自己更新一轮之后又会回到「静默安装已下载的更新」。
  //
  // ⚠️ 语义相反：我们的 `enabled` 是「屏蔽更新」，客户端的 `startupForceAutoUpdate` 是
  // 「启用自动更新」，写进去必须取反 —— 这里写反过一次（测试 `启动同步：开关开启时…` 抓住）。
  function readPinBackupPresent(pinned) {
    if (!installRoot || !pinned) return false;
    try {
      return fs.statSync(pinBackupDir(installRoot, pinned)).isDirectory();
    } catch (_) {
      return false;
    }
  }

  // 首次开启时没有 pinnedVersion：把当前实际装着的版本记下来（最高版本），并立刻备份一份，
  // 这样官方下一次切指针前至少有一份可还原的副本。
  function syncPinOnStartup(config) {
    if (config.enabled !== true) return { pinnedVersion: config.pinnedVersion || '', pinned: false };
    let pinned = config.pinnedVersion;
    if (!pinned && installRoot) {
      const runtime = resolveWorkBuddyVersionedRuntime(path.join(installRoot, 'WorkBuddy.exe'), 'win32');
      if (runtime && runtime.version) {
        pinned = runtime.version;
        const written = writePinnedVersion(pinned);
        if (written.ok) log(`[update-block] 已钉住当前版本 ${pinned}`);
      }
    }
    let backup = null;
    if (pinned) {
      backup = ensurePinnedVersionBackup(installRoot, pinned);
      if (backup.ok && backup.backedUp) log(`[update-block] 已备份钉住版本 ${pinned} -> ${backup.backupPath}`);
      else if (!backup.ok) log(`[update-block] 备份钉住版本 ${pinned} 失败: ${backup.error}`);
    }
    return { pinnedVersion: pinned || '', pinned: !!pinned, backup };
  }

  function syncOnStartup() {
    const config = readConfig();
    const result = setClientStartupForceAutoUpdate(config.enabled !== true);
    if (result.ok && result.changed) {
      log(`[update-block] 已把客户端 startupForceAutoUpdate 设为 ${result.value}（重启客户端后生效）`);
    }
    const pin = syncPinOnStartup(config);
    return Object.assign({}, result, { pinnedVersion: pin.pinnedVersion, pin });
  }

  // 启动器启动客户端前调用：把被官方切走的版本目录还原、清掉 updater 缓存。
  // 开关关闭时整体 no-op，不碰任何文件。
  function applyUpdateBlockAtLaunch() {
    const config = readConfig();
    if (config.enabled !== true) return { ok: true, skipped: true, restored: false, removed: [] };
    const pinned = config.pinnedVersion;
    let restored = false;
    let pinError = '';
    if (pinned && installRoot) {
      const restore = restorePinnedVersion(installRoot, pinned);
      if (restore.ok && restore.restored) {
        restored = true;
        log(`[update-block] 已还原钉住版本 ${pinned}`);
      } else if (!restore.ok && restore.error !== 'pin-backup-missing') {
        pinError = restore.error;
        log(`[update-block] 还原钉住版本 ${pinned} 失败: ${restore.error}`);
      }
    } else if (pinned && !installRoot) {
      pinError = 'install-root-missing';
    }
    const tempDir = clientDataRoot ? path.join(clientDataRoot, CLIENT_TEMP_DIR) : '';
    const cleanup = cleanupUpdaterCache(tempDir);
    if (cleanup.removed.length) log(`[update-block] 已清理 updater 缓存: ${cleanup.removed.join(', ')}`);
    return { ok: !pinError, skipped: false, restored, removed: cleanup.removed, pinError };
  }

  function status() {
    const config = readConfig();
    const client = readClientAppConfig();
    return {
      enabled: config.enabled === true,
      updatedAt: config.updatedAt || '',
      clientStartupForceAutoUpdate: typeof client.startupForceAutoUpdate === 'boolean'
        ? client.startupForceAutoUpdate : null,
      appConfigPath: appConfigPath(),
      pinnedVersion: config.pinnedVersion || null,
      pinBackupPresent: readPinBackupPresent(config.pinnedVersion),
      installRoot: installRoot || '',
    };
  }

  return {
    readConfig, writeConfig, writePinnedVersion, readClientAppConfig,
    setClientStartupForceAutoUpdate, syncOnStartup, applyUpdateBlockAtLaunch, status,
    configPath, appConfigPath,
  };
}

module.exports = {
  createUpdateBlock, CONFIG_FILE, CLIENT_APP_CONFIG, PIN_DIR_PREFIX,
  normalizePinnedVersion, pickLaunchBinary, ensurePinnedVersionBackup,
  restorePinnedVersion, cleanupUpdaterCache,
  pinBackupDir, pinVersionDir,
};
