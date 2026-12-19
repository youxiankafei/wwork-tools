'use strict';

// 分组（spaces）自动修复：切号后补齐当前账号缺失的分组。
//
// 背景（2026-11-17 实测）：WorkBuddy 5.11.4 把「新建任务 → 选择分组」的数据源
// 换成了 spaces 表，但它的播种逻辑在跨版本升级后失效 —— migration_meta 里
// `spaces_seeded_v2:<uid>` 已标记为 1，spaces 表却是 0 行，于是下拉永远空。
// 且 `wb:spaces:list` 的过滤条件是 `user_id = 当前账号`（严格相等，不像会话那样
// 有 `user_id=''` 的共享语义），所以每个账号需要各自一份 space，切号后必须重补。
//
// 这里只在「当前账号一个活跃分组都没有」时补齐，已有则完全跳过：
//   - 不删任何行，不修改已有分组
//   - 插入行带 `source_kind = 'wbs-auto'`，便于识别与回滚
//   - 目录集合与账号无关（取全部未删除本地会话的 cwd），因为本机大量会话是
//     `user_id=''` 的共享会话，按「只播自己的会话」会补不出东西
//
// 三个必须遵守的坑（都是实测踩出来的）：
//   1. `spaces.device_id` 必须等于 `~/.workbuddy/device-id`（注意不是
//      `.workbuddy-ai`；客户端 resolveStableHostDeviceId 写死读这个路径），
//      填占位值时 `wb:spaces:list` 会返回空；
//   2. `spaces.deleted_at` 用 **-1 表示未删除**（与 sessions 表相反：
//      sessions 里 `-1` 才是已删除），写错就查不出来；
//   3. 同一目录存在斜杠变体（`H:/a` 与 `H:\a`），必须规范化去重，并排除客户端
//      自己的系统生成目录（时间戳目录 / `automation-*`），否则下拉里会出现
//      「noval」和「noval (2)」两个一样的分组。

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const CONFIG_FILE = 'space-repair.json';
const MARK = 'wbs-auto';
const MAX_WORKDIRS = 200;
const STAMP_SEGMENT = /^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}$/;
const AUTO_SEGMENT = /^automation[-_]/i;

// 与客户端 isSystemGeneratedAutomationWorkdir / isSystemGeneratedSessionWorkdir 同口径：
// 只看路径最后一段，避免误伤名字里带 automation 的真实项目目录。
function lastSegment(value) {
  const normalized = String(value || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const parts = normalized.split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

function normalizeWorkdir(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  return raw.replace(/\//g, '\\').replace(/\\+$/, '');
}

function isSystemGeneratedWorkdir(value) {
  const segment = lastSegment(value);
  return STAMP_SEGMENT.test(segment) || AUTO_SEGMENT.test(segment);
}

function uniqueName(base, used) {
  const name = String(base || '').trim() || 'workdir';
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  let index = 2;
  while (used.has(`${name} (${index})`)) index += 1;
  const finalName = `${name} (${index})`;
  used.add(finalName);
  return finalName;
}

// 客户端把 device-id 放在 ~/.workbuddy（两个 profile 共用），不是数据根目录。
function readHostDeviceId(homeDir) {
  const home = homeDir || os.homedir();
  const file = path.join(home, '.workbuddy', 'device-id');
  try {
    const value = fs.readFileSync(file, 'utf8').trim().toLowerCase();
    if (value) return value;
  } catch (_) { /* 文件不存在或不可读：退化为不修复 */ }
  return '';
}

function readConfig(dataDir) {
  const fallback = { enabled: true };
  if (!dataDir) return fallback;
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dataDir, CONFIG_FILE), 'utf8'));
    if (!parsed || typeof parsed !== 'object') return fallback;
    return { enabled: parsed.enabled !== false };
  } catch (_) {
    return fallback;
  }
}

function writeConfig(dataDir, next) {
  if (!dataDir) return false;
  const target = Object.assign(readConfig(dataDir), next || {});
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, CONFIG_FILE), JSON.stringify(target, null, 2) + '\n');
    return true;
  } catch (_) {
    return false;
  }
}

function createSpaceRepair(options = {}) {
  const query = options.query;
  const run = options.run;
  const log = typeof options.log === 'function' ? options.log : () => {};
  const dataDir = options.dataDir || '';
  const homeDir = options.homeDir || '';
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const newId = typeof options.newId === 'function' ? options.newId : () => crypto.randomUUID();
  const deviceId = options.deviceId === undefined ? null : options.deviceId;

  // 目录集合与账号无关：本机 439 条会话是 user_id='' 的共享会话，若只取当前账号
  // 自有会话（实测最多 18 条、当前账号仅 11 条 → 3 个目录），补出来等于没有。
  //
  // onlyUngrouped=true 时只取「还没归组」的会话目录（首次补齐用）；
  // 默认取全部正常目录（用于检查「有会话但还没有分组」的目录，好补建）。
  async function collectWorkdirs(options = {}) {
    const onlyUngrouped = options.onlyUngrouped === true;
    const rows = await query(
      `SELECT cwd, COUNT(*) AS cnt FROM sessions
        WHERE transport = 'local'
          AND (is_playground IS NULL OR is_playground = 0)
          AND (deleted_at IS NULL OR deleted_at >= 0)
          AND (project_id IS NULL OR project_id = '')
          ${onlyUngrouped ? 'AND space_id IS NULL' : ''}
          AND cwd IS NOT NULL AND cwd <> ''
        GROUP BY cwd
        ORDER BY cnt DESC, cwd ASC;`,
      []
    );
    const seen = new Set();
    const usedNames = new Set();
    const workdirs = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      const normalized = normalizeWorkdir(row && row.cwd);
      if (!normalized) continue;
      const key = normalized.toLowerCase();
      if (seen.has(key)) continue;          // 斜杠变体：H:/a 与 H:\a 是同一目录
      seen.add(key);
      if (isSystemGeneratedWorkdir(normalized)) continue;
      workdirs.push({
        path: normalized,
        name: uniqueName(lastSegment(normalized), usedNames),
        count: Number(row && row.cnt) || 0,
      });
      if (workdirs.length >= MAX_WORKDIRS) break;
    }
    return workdirs;
  }

  async function countActiveSpaces(uid) {
    const rows = await query(
      'SELECT COUNT(*) AS total FROM spaces WHERE user_id = ? AND deleted_at < 0;',
      [uid]
    );
    if (!Array.isArray(rows) || !rows.length) return 0;
    return Number(rows[0].total) || 0;
  }

  // 把会话挂到分组下：客户端靠 sessions.space_id 决定「这个分组里有哪些任务」，
  // 只插 spaces 行而不回填这个字段，每个分组下面都是「暂无任务」。
  //
  // 归属规则与客户端 backfillSeededSessionSpaceIds 对齐：按 cwd 规范化路径匹配，
  // 同一路径有多个 space 时取最早创建的那个（客户端 pickDeterministicActiveSpace）。
  //
  // ⚠️ includeShared 默认 true：本机 439 条会话是 user_id='' 的共享会话（WorkDaddy
  // 共享机制造成），按客户端「只回填自己账号」的规则回填后分组下几乎没内容。
  // 共享会话只能指向一个 space，因此它归属于**最后回填的那个账号**。
  async function backfill(uid, options = {}) {
    const accountUid = String(uid || '').trim();
    if (!accountUid) return { updated: 0 };
    const includeShared = options.includeShared !== false;

    const spaces = await query(
      `SELECT id, primary_folder_path, create_folder_path FROM spaces
        WHERE user_id = ? AND transport = 'local' AND deleted_at < 0 AND status = 'active'
        ORDER BY created_at ASC, id ASC;`,
      [accountUid]
    );
    const byPath = new Map();
    for (const row of Array.isArray(spaces) ? spaces : []) {
      const normalized = normalizeWorkdir(row && (row.primary_folder_path || row.create_folder_path));
      if (!normalized) continue;
      const key = normalized.toLowerCase();
      if (!byPath.has(key)) byPath.set(key, String(row.id));
    }
    if (!byPath.size) return { updated: 0 };

    const ownerFilter = includeShared ? "(user_id = ? OR user_id = '')" : 'user_id = ?';
    // 除了「没归组」，还要抓「归到了别的账号的分组」——共享会话被先回填的账号占住后，
    // 切到另一个账号时 space_id 仍指向原账号的 space，当前账号的分组下就看不到它。
    // 这类只能靠 NOT EXISTS 判断（space 存在但 user_id 不是本账号）。
    const sessions = await query(
      `SELECT id, cwd, space_id FROM sessions
        WHERE ${ownerFilter}
          AND transport = 'local'
          AND (is_playground IS NULL OR is_playground = 0)
          AND (project_id IS NULL OR project_id = '')
          AND (deleted_at IS NULL OR deleted_at >= 0)
          AND (
            space_id IS NULL
            OR NOT EXISTS (SELECT 1 FROM spaces p WHERE p.id = sessions.space_id AND p.user_id = ?)
          );`,
      [accountUid, accountUid]
    );

    let updated = 0;
    for (const row of Array.isArray(sessions) ? sessions : []) {
      const spaceId = byPath.get(normalizeWorkdir(row && row.cwd).toLowerCase());
      if (!spaceId) continue;
      // 只改 space_id，不碰 user_id 等任何其它列；带上原值做乐观并发保护。
      const previous = row && row.space_id != null ? String(row.space_id) : null;
      await run(
        previous
          ? 'UPDATE sessions SET space_id = ? WHERE id = ? AND space_id = ?;'
          : 'UPDATE sessions SET space_id = ? WHERE id = ? AND space_id IS NULL;',
        previous ? [spaceId, String(row.id), previous] : [spaceId, String(row.id)]
      );
      updated += 1;
    }
    if (updated) log(`[spaces] 已把 ${updated} 个会话挂到账号 ${accountUid.slice(0, 8)} 的分组下`);
    return { updated };
  }

  async function inspect(uid) {
    const accountUid = String(uid || '').trim();
    if (!accountUid) return { supported: false, reason: 'no-uid' };
    if (!readConfig(dataDir).enabled) return { supported: true, enabled: false, active: 0, workdirs: [] };
    let active = 0;
    try {
      active = await countActiveSpaces(accountUid);
    } catch (error) {
      // 旧版客户端没有 spaces 表 —— 说明它本来就用 workspaces，不需要修。
      return { supported: false, reason: 'no-spaces-table', error: String(error && error.message || error) };
    }
    const workdirs = active > 0 ? [] : await collectWorkdirs();
    return { supported: true, enabled: true, active, workdirs };
  }

  // 幂等：只补「缺的分组」和「没归对的会话」，绝不删除或修改已有分组的其它字段。
  async function repair(uid, repairOptions = {}) {
    const accountUid = String(uid || '').trim();
    if (!accountUid) return { ok: false, skipped: true, reason: 'no-uid', created: 0 };
    if (!readConfig(dataDir).enabled) return { ok: true, skipped: true, reason: 'disabled', created: 0 };

    let active = 0;
    try {
      active = await countActiveSpaces(accountUid);
    } catch (error) {
      return { ok: false, skipped: true, reason: 'no-spaces-table', created: 0 };
    }

    // 该账号已经有分组的路径（同路径可能有多条，取最早创建的那条做归属目标，与客户端一致）
    const owned = await query(
      `SELECT coalesce(primary_folder_path, create_folder_path) AS p FROM spaces
        WHERE user_id = ? AND transport = 'local' AND deleted_at < 0 AND status = 'active'
        ORDER BY created_at ASC, id ASC;`,
      [accountUid]
    );
    const existingPaths = new Set();
    for (const row of Array.isArray(owned) ? owned : []) {
      const key = normalizeWorkdir(row && row.p).toLowerCase();
      if (key) existingPaths.add(key);
    }

    // 全部正常目录（不限是否已归组）→ 找出还没建分组的
    const allWorkdirs = Array.isArray(repairOptions.workdirs)
      ? repairOptions.workdirs
      : await collectWorkdirs({ onlyUngrouped: false });
    const missing = allWorkdirs.filter(item => !existingPaths.has(item.path.toLowerCase()));

    let created = 0;
    if (missing.length) {
      const resolvedDeviceId = deviceId === null ? readHostDeviceId(homeDir) : String(deviceId || '');
      if (!resolvedDeviceId) {
        log('[spaces] 跳过自动补齐：读不到 ~/.workbuddy/device-id');
        return { ok: false, skipped: true, reason: 'no-device-id', created: 0, backfilled: 0 };
      }
      const stamp = now();
      for (let index = 0; index < missing.length; index += 1) {
        const workdir = missing[index];
        const id = String(newId());
        try {
          await run(
            `INSERT INTO spaces
              (id, user_id, device_id, name, primary_folder_path, create_folder_path,
               pinned, sort_order, status, transport, conversation_origin, deleted_at,
               created_at, updated_at, source_kind)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?);`,
            [id, accountUid, resolvedDeviceId, workdir.name, workdir.path, workdir.path,
              0, existingPaths.size + index + 1, 'active', 'local', null, -1, stamp, stamp, MARK]
          );
          await run('INSERT OR IGNORE INTO space_folders (space_id, path, sort_order) VALUES (?,?,?);',
            [id, workdir.path, 0]);
          existingPaths.add(workdir.path.toLowerCase());
          created += 1;
        } catch (error) {
          // 单行失败不影响其余行；整体结果如实返回，便于面板/日志排查。
          log(`[spaces] 补齐分组失败 path=${workdir.path}: ${error && error.message ? error.message : error}`);
        }
      }
      if (created) log(`[spaces] 已为账号 ${accountUid.slice(0, 8)} 补齐 ${created} 个分组`);
    }

    // 回填放在插入之后：新分组也要立刻挂上会话，否则下面全是「暂无任务」。
    let backfilled = 0;
    try {
      const result = await backfill(accountUid, repairOptions);
      backfilled = result.updated;
    } catch (error) {
      log(`[spaces] 回填会话失败: ${error && error.message ? error.message : error}`);
    }

    const reason = created > 0 ? 'repaired' : (backfilled > 0 ? 'backfilled' : 'up-to-date');
    return { ok: created > 0 || backfilled > 0, skipped: created === 0 && backfilled === 0, reason, active, created, backfilled };
  }

  return { inspect, repair, backfill, collectWorkdirs, countActiveSpaces, readConfig, writeConfig };
}

module.exports = {
  createSpaceRepair,
  readConfig,
  writeConfig,
  readHostDeviceId,
  normalizeWorkdir,
  isSystemGeneratedWorkdir,
  CONFIG_FILE,
  MARK,
};
