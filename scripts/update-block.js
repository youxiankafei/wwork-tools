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

const CONFIG_FILE = 'update-block.json';
const CLIENT_APP_CONFIG = path.join('app', 'app-config.json');

function createUpdateBlock(options = {}) {
  const dataDir = options.dataDir || '';
  const clientDataRoot = options.clientDataRoot || '';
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
      return { enabled: parsed.enabled === true, updatedAt: String(parsed.updatedAt || '') };
    } catch (_) {
      return { enabled: false, updatedAt: '' };
    }
  }

  function writeConfig(enabled) {
    const file = configPath();
    if (!file) return { enabled: false, updatedAt: '' };
    const next = { enabled: enabled === true, updatedAt: now() };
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
  function syncOnStartup() {
    const config = readConfig();
    const result = setClientStartupForceAutoUpdate(config.enabled !== true);
    if (result.ok && result.changed) {
      log(`[update-block] 已把客户端 startupForceAutoUpdate 设为 ${result.value}（重启客户端后生效）`);
    }
    return result;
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
    };
  }

  return { readConfig, writeConfig, readClientAppConfig, setClientStartupForceAutoUpdate, syncOnStartup, status, configPath, appConfigPath };
}

module.exports = { createUpdateBlock, CONFIG_FILE, CLIENT_APP_CONFIG };
