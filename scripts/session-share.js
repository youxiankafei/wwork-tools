'use strict';

// 跨账号会话共享。
//
// 语义：把 `sessions.user_id` 置为空串 —— WorkBuddy 的本地会话列表判据是
// `(user_id = ? OR user_id = '')`（见 docs/session-share.md），因此空归属的
// 本地会话对**所有账号**可见；正文按 profile 存放、本来就没有账号维度，
// 所以共享只需要改索引行，不需要做任何目录联接。
//
// 本模块**只做纯计算与规则读写**，不直接写 sessions 表：
//   - 读库 / 写库由 daemon 用 sqliteRun 完成，便于审计与单测；
//   - 因此所有函数都接收「已经查出来的行」，返回「应该怎么改」的计划。
//
// 两条不变量（都是从真实踩坑里来的）：
//   1. **归属只认显式记录**：`items[id].ownerUid` 是唯一的归属依据。共享后行里
//      的 user_id 已经变成空串，原始归属在库里不再存在，必须共享那一刻就落盘。
//      绝不按「谁先建的 / 时间最早的 / 最新的备份」推断归属。
//   2. **显式排除优先于任何规则**：否则开着「所有会话共享」时，用户手动取消共享
//      会被下一轮对账立刻覆盖回去。

const SHARE_VERSION = 1;
const MAX_SHARE_BATCH = 100;
const MAX_SESSION_ID_LENGTH = 200;

const SHARE_KINDS = new Set(['all', 'workspace', 'session']);

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isValidSessionId(id) {
  return typeof id === 'string' && !!id && id.length <= MAX_SESSION_ID_LENGTH &&
    !/[/\\\x00]/.test(id) && id !== '.' && id !== '..';
}

function normalizeShareIds(value) {
  if (!Array.isArray(value)) throw new TypeError('会话 ID 批次必须是数组');
  if (value.length > MAX_SHARE_BATCH) throw new RangeError(`单次最多处理 ${MAX_SHARE_BATCH} 个会话 ID`);
  const ids = [];
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== 'string' || !item) throw new TypeError('会话 ID 必须是非空字符串');
    if (item.length > MAX_SESSION_ID_LENGTH) throw new RangeError(`会话 ID 长度不能超过 ${MAX_SESSION_ID_LENGTH} 个字符`);
    if (/[/\\\x00]/.test(item) || item === '.' || item === '..') throw new TypeError('会话 ID 含非法字符');
    if (seen.has(item)) continue;
    seen.add(item);
    ids.push(item);
  }
  return ids;
}

// `meta.share` 的归一化。历史版本没有该段、或被外部工具写坏时都退回空配置，
// 而不是抛错 —— 读规则是热路径，不能让一份坏 meta 把会话页整个卡住。
function ensureShareConfig(meta) {
  const current = meta && meta.share;
  if (current && typeof current === 'object' && !Array.isArray(current) && current.version === SHARE_VERSION) {
    // 逐段兜底：单段被写坏时只修那一段，不整体丢弃（丢弃会连带丢掉归属记录）。
    if (!current.sessionIds || typeof current.sessionIds !== 'object' || Array.isArray(current.sessionIds)) current.sessionIds = {};
    if (!current.workspaces || typeof current.workspaces !== 'object' || Array.isArray(current.workspaces)) current.workspaces = {};
    if (!current.excluded || typeof current.excluded !== 'object' || Array.isArray(current.excluded)) current.excluded = {};
    if (!current.items || typeof current.items !== 'object' || Array.isArray(current.items)) current.items = {};
    current.allSessions = current.allSessions === true;
    return current;
  }
  const next = {
    version: SHARE_VERSION,
    allSessions: false,
    sessionIds: {},
    workspaces: {},
    excluded: {},
    items: {},
  };
  meta.share = next;
  return next;
}

// 从行里取归属。行来自 `SELECT id, user_id, transport, cwd, deleted_at`。
function rowOwnerUid(row) {
  return clean(row && row.user_id);
}

function isLocalRow(row) {
  // 客户端只认 `transport = 'local'`，云行走严格 `user_id = ?` 且由服务端驱动，
  // 置空不会有任何效果 —— 必须显式拒绝，不能静默当成成功。
  return clean(row && row.transport) === 'local';
}

function isActiveRow(row) {
  const deletedAt = row ? row.deleted_at : null;
  return deletedAt === null || deletedAt === undefined || deletedAt === '';
}

function isSharedRow(row) {
  return rowOwnerUid(row) === '';
}

function rowRefusal(row) {
  if (!isLocalRow(row)) return '云会话不支持共享';
  if (!isActiveRow(row)) return '会话已删除';
  return '';
}

// 一条会话是否命中共享规则。返回命中的档位，未命中返回 ''。
function shareMatch(config, row) {
  const id = clean(row && row.id);
  if (!id) return '';
  if (config.excluded[id] === true) return '';
  if (config.allSessions === true) return 'all';
  if (config.sessionIds[id] === true) return 'session';
  const workspace = clean(row && row.cwd);
  if (workspace && config.workspaces[workspace] === true) return 'workspace';
  return '';
}

function shouldShare(config, row) {
  return shareMatch(config, row) !== '';
}

// 按会话 id 计算共享计划。currentUid 用于给「已共享但没有归属记录」的行补记归属 ——
// 这是一条**用户显式发起**的补记路径，不是猜测，所以可以安全地写当前账号。
function planShare(rows, config, currentUid) {
  const plan = { share: [], adopt: [], alreadyShared: [], refusals: [] };
  const uid = clean(currentUid);
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = clean(row && row.id);
    if (!id) continue;
    const refusal = rowRefusal(row);
    if (refusal) {
      plan.refusals.push({ id, reason: refusal });
      continue;
    }
    if (isSharedRow(row)) {
      plan.alreadyShared.push(id);
      const item = config.items[id];
      if (!item || !clean(item.ownerUid)) {
        if (!uid) {
          plan.refusals.push({ id, reason: '无法确认该会话的归属账号' });
          continue;
        }
        plan.adopt.push({ id, ownerUid: uid });
      }
      continue;
    }
    plan.share.push({ id, ownerUid: rowOwnerUid(row), via: 'session' });
  }
  return plan;
}

// 归属可用性判定。归属不可用时**只在显式取消共享**这条路径上兜底给当前账号：
// 会话永久停在「所有账号可见」且用户无法纠正，比归还给唯一在场、且可立即再迁移
// 的当前账号更糟。关键是必须报告（assumed），绝不静默改归属。
// 自动对账不走这条兜底 —— 那是无用户动作的批量路径，不该擅自改归属。
function resolveRestoreTarget(config, sessionId, knownUids, currentUid) {
  const item = config.items[sessionId];
  const ownerUid = item ? clean(item.ownerUid) : '';
  const ownerExists = !knownUids || !knownUids.length || knownUids.includes(ownerUid);
  if (ownerUid && ownerExists) return { ownerUid, assumed: false, reason: '' };
  const fallback = clean(currentUid);
  const why = ownerUid ? '归属账号已不存在' : '没有归属记录';
  if (!fallback) return { ownerUid: '', assumed: false, reason: `${why}，且当前没有登录账号` };
  return { ownerUid: fallback, assumed: true, reason: why };
}

// 按会话 id 计算取消共享计划。accounts 为已知账号列表（省略 = 不校验存在性）。
function planUnshare(rows, config, accounts, currentUid) {
  const plan = { restore: [], assumed: [], refusals: [], notShared: [] };
  const known = Array.isArray(accounts) ? accounts.map((account) => clean(account && account.uid)).filter(Boolean) : null;
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = clean(row && row.id);
    if (!id) continue;
    const refusal = rowRefusal(row);
    if (refusal) {
      plan.refusals.push({ id, reason: refusal });
      continue;
    }
    if (!isSharedRow(row)) {
      plan.notShared.push(id);
      continue;
    }
    const target = resolveRestoreTarget(config, id, known, currentUid);
    if (!target.ownerUid) {
      plan.refusals.push({ id, reason: target.reason });
      continue;
    }
    plan.restore.push({ id, ownerUid: target.ownerUid });
    if (target.assumed) plan.assumed.push({ id, ownerUid: target.ownerUid, reason: target.reason });
  }
  return plan;
}

// 对账：把「规则命中但还不是共享」与「已是共享但不再命中规则」两个差集算出来。
// 归属不可用的只进 blocked、**不动** —— 自动路径不擅自改归属，交回用户显式处理。
function planReconcile(rows, config, options = {}) {
  const accounts = Array.isArray(options.accounts) ? options.accounts : null;
  // 账号集合在循环外算一次 —— 「共享全部」会让这个循环跑遍所有本地会话。
  const known = accounts ? accounts.map((account) => clean(account && account.uid)).filter(Boolean) : null;
  const plan = { share: [], restore: [], blocked: [] };
  const list = Array.isArray(rows) ? rows : [];
  for (const row of list) {
    const id = clean(row && row.id);
    if (!id || !isLocalRow(row) || !isActiveRow(row)) continue;
    const via = shareMatch(config, row);
    if (via && !isSharedRow(row)) {
      plan.share.push({ id, ownerUid: rowOwnerUid(row), via });
      continue;
    }
    if (!via && isSharedRow(row)) {
      const item = config.items[id];
      const ownerUid = item ? clean(item.ownerUid) : '';
      if (!ownerUid) {
        plan.blocked.push({ id, reason: '无法确认该会话的归属账号' });
        continue;
      }
      if (known && known.length && !known.includes(ownerUid)) {
        plan.blocked.push({ id, reason: '归属账号已不存在，请先指定归属' });
        continue;
      }
      plan.restore.push({ id, ownerUid });
    }
  }
  return plan;
}

function setShareRule(config, { kind, key, enabled }) {
  const type = clean(kind);
  if (!SHARE_KINDS.has(type)) throw new Error('无效的共享规则类型');
  if (type === 'all') {
    config.allSessions = enabled === true;
    return config;
  }
  const value = clean(key);
  if (!value) throw new Error('缺少共享规则标识');
  const bucket = type === 'workspace' ? config.workspaces : config.sessionIds;
  if (enabled === true) {
    bucket[value] = true;
    // 重新命中规则时清掉显式排除，否则用户会看到「开关开了但这条没共享」。
    delete config.excluded[value];
  } else {
    delete bucket[value];
    if (type === 'session') config.excluded[value] = true;
  }
  return config;
}

function setShareExcluded(config, sessionId, excluded) {
  const id = clean(sessionId);
  if (!id) throw new Error('缺少共享规则标识');
  if (excluded === true) config.excluded[id] = true;
  else delete config.excluded[id];
  return config;
}

// 写入归属记录。ownerUid 为空时保留原记录，避免一次异常写把归属抹掉。
// bodyUid 是**正文实际所在账号**：WorkBuddy 的正文本来就没有账号维度，这一项只对
// CodeBuddy 有意义（它的正文按账号目录隔离）。缺省时不写入，也不覆盖已有值。
function recordShare(config, sessionId, ownerUid, via, bodyUid) {
  const id = clean(sessionId);
  if (!id) return false;
  const owner = clean(ownerUid);
  const body = clean(bodyUid);
  const existing = config.items[id];
  if (!owner && existing && clean(existing.ownerUid)) return false;
  const next = {
    ownerUid: owner || (existing ? clean(existing.ownerUid) : ''),
    sharedAt: Number(existing && existing.sharedAt) || Date.now(),
    via: clean(via) || 'session',
  };
  const resolvedBody = body || (existing ? clean(existing.bodyUid) : '');
  if (resolvedBody) next.bodyUid = resolvedBody;
  config.items[id] = next;
  return true;
}

// 只更新「正文所在账号」。对账搬完正文后调用；没有归属记录时不擅自创建 ——
// 归属是用户在共享那一刻显式确认过的信息，不能由一次对账凭空补出来。
function recordShareBody(config, sessionId, bodyUid) {
  const id = clean(sessionId);
  const body = clean(bodyUid);
  if (!id || !body) return false;
  const item = config.items[id];
  if (!item) return false;
  if (clean(item.bodyUid) === body) return false;
  item.bodyUid = body;
  return true;
}

function recordUnshare(config, sessionId) {
  const id = clean(sessionId);
  if (!id) return false;
  if (!config.items[id]) return false;
  delete config.items[id];
  return true;
}

// 面板展示用摘要：当前共享集合与规则概览。不含任何正文内容。
// `sharedIds` / `owners` **只从行推导** —— items 里可能有「已写归属但行还没置空」的
// 惰性条目（写入顺序刻意允许这种中间态），把它们当成已共享会让面板谎报。
function describeShare(config, rows) {
  const list = Array.isArray(rows) ? rows : [];
  const sharedIds = [];
  for (const row of list) {
    if (isLocalRow(row) && isActiveRow(row) && isSharedRow(row)) sharedIds.push(clean(row.id));
  }
  const owners = {};
  for (const id of sharedIds) {
    const item = config.items[id];
    owners[id] = item ? clean(item.ownerUid) : '';
  }
  return {
    version: SHARE_VERSION,
    allSessions: config.allSessions === true,
    sessionIds: Object.keys(config.sessionIds),
    workspaces: Object.keys(config.workspaces),
    excluded: Object.keys(config.excluded),
    sharedIds,
    owners,
  };
}

module.exports = {
  MAX_SHARE_BATCH,
  SHARE_VERSION,
  describeShare,
  ensureShareConfig,
  isActiveRow,
  isLocalRow,
  isSharedRow,
  isValidSessionId,
  normalizeShareIds,
  planReconcile,
  planShare,
  planUnshare,
  recordShare,
  recordShareBody,
  recordUnshare,
  rowOwnerUid,
  setShareExcluded,
  setShareRule,
  shareMatch,
  shouldShare,
};
