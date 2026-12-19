'use strict';

// 跨账号定时任务共享（官方 automations 表）。
//
// 与会话共享的差别（先说清楚，否则很容易做成"同步"）：
//   - 会话共享把 `sessions.user_id` 置空，客户端查询本身容忍空串
//     （`user_id = ? OR user_id = ''`），所以一份数据天然对所有账号可见。
//   - 官方定时任务不行：客户端 SQL 严格按 `owner_user_id = ?` 过滤
//     （`ownerVisibility()`），且任务跑完还会 `runtime_claim` 把空归属认领成当前账号。
//     把 `owner_user_id` 置空既不会出现在列表里，也会被下一次运行覆盖。
//
// 因此这里的"共享"实现为 **一份定义 + 归属跟随当前登录账号**：
//   - 共享集合里的任务在切号后把 `owner_user_id` 改成新账号（"过继"），
//     于是任何账号登录都能看到它，并由官方调度器在**当前账号**下执行；
//   - 因为始终只有一行，`next_run_at` 只有一份，不存在"多账号副本各自到点各跑一次"的
//     重复执行风险 —— 这正是相比复制式同步（automation-account-sync.js）的关键优势。
//
// 本模块只做纯计算与配置归一化，不碰数据库、不碰文件：
//   - 读库 / 写库由 daemon 用 SESSION_DB 完成；
//   - 所有函数接收"已经查出来的行"，返回"应该怎么改"的计划。

const SHARE_VERSION = 1;
const MAX_SHARE_BATCH = 100;
const MAX_TASK_ID_LENGTH = 128;

const SHARE_KINDS = new Set(['all', 'task']);

// 与官方 `isLive()` 同口径：软删除与归档都不算存活任务。
function isLiveRow(row) {
  if (!row) return false;
  if (row.deleted_at !== null && row.deleted_at !== undefined && row.deleted_at !== '') return false;
  return String(row.status || '') !== 'ARCHIVED';
}

function cleanId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return id.length <= MAX_TASK_ID_LENGTH ? id : '';
}

function cleanUid(value) {
  const uid = String(value == null ? '' : value).trim();
  return /^[A-Za-z0-9_-]{1,128}$/.test(uid) ? uid : '';
}

function isValidTaskId(id) {
  return typeof id === 'string' && !!id && id.length <= MAX_TASK_ID_LENGTH && !/[/\\\x00]/.test(id);
}

function normalizeShareIds(value) {
  if (!Array.isArray(value)) throw new TypeError('任务 ID 批次必须是数组');
  if (value.length > MAX_SHARE_BATCH) throw new RangeError(`单次最多处理 ${MAX_SHARE_BATCH} 个定时任务`);
  const ids = [];
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== 'string' || !item) throw new TypeError('任务 ID 必须是非空字符串');
    if (item.length > MAX_TASK_ID_LENGTH) throw new RangeError(`任务 ID 长度不能超过 ${MAX_TASK_ID_LENGTH} 个字符`);
    if (!isValidTaskId(item)) throw new TypeError('任务 ID 含非法字符');
    if (seen.has(item)) continue;
    seen.add(item);
    ids.push(item);
  }
  return ids;
}

function emptyConfig() {
  return {
    version: SHARE_VERSION,
    enabled: false,
    allTasks: false,
    taskIds: {},
    excluded: {},
    items: {},
  };
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// 逐段兜底：单段被写坏时只修那一段，不整体丢弃 —— 丢弃会连带丢掉归属记录，
// 取消共享时就只能猜归属了。配置是热路径（每次切号都读），不能因为一份坏文件抛错。
function ensureShareConfig(raw) {
  const source = isPlainObject(raw) ? raw : {};
  const base = emptyConfig();
  if (source.version !== SHARE_VERSION) {
    // 版本不认识时保留 items 之外的一切默认值，但 items 仍尽量救回来。
    if (!isPlainObject(source.items)) return base;
  }
  const config = {
    version: SHARE_VERSION,
    enabled: source.enabled === true,
    allTasks: source.allTasks === true,
    taskIds: {},
    excluded: {},
    items: {},
  };
  if (isPlainObject(source.taskIds)) {
    for (const [id, on] of Object.entries(source.taskIds)) {
      const key = cleanId(id);
      if (key && on === true) config.taskIds[key] = true;
    }
  }
  if (isPlainObject(source.excluded)) {
    for (const [id, on] of Object.entries(source.excluded)) {
      const key = cleanId(id);
      if (key && on === true) config.excluded[key] = true;
    }
  }
  if (isPlainObject(source.items)) {
    for (const [id, item] of Object.entries(source.items)) {
      const key = cleanId(id);
      if (!key || !isPlainObject(item)) continue;
      const ownerUid = cleanUid(item.ownerUid);
      const lastOwnerUid = cleanUid(item.lastOwnerUid);
      const sharedAt = Number(item.sharedAt);
      config.items[key] = {
        ownerUid,
        lastOwnerUid,
        sharedAt: Number.isFinite(sharedAt) && sharedAt > 0 ? sharedAt : Date.now(),
      };
    }
  }
  return config;
}

// 一条任务是否命中共享规则。显式排除优先于任何规则 —— 否则开着"所有任务共享"时，
// 用户手动取消共享会被下一轮对账立刻覆盖回去（与会话共享同一条教训）。
function shareMatch(config, taskId) {
  const id = cleanId(taskId);
  if (!id || !config) return '';
  if (config.excluded[id] === true) return '';
  if (config.allTasks === true) return 'all';
  if (config.taskIds[id] === true) return 'task';
  return '';
}

function isSharedTask(config, taskId) {
  return shareMatch(config, taskId) !== '';
}

function setShareRule(config, { kind, key, enabled }) {
  const type = String(kind || '').trim();
  if (!SHARE_KINDS.has(type)) throw new Error('无效的共享规则类型');
  if (type === 'all') {
    config.allTasks = enabled === true;
    return config;
  }
  const id = cleanId(key);
  if (!id) throw new Error('缺少共享任务标识');
  if (enabled === true) {
    config.taskIds[id] = true;
    // 重新命中规则时清掉显式排除，否则用户会看到"开关开了但这条没共享"。
    delete config.excluded[id];
  } else {
    delete config.taskIds[id];
    config.excluded[id] = true;
  }
  return config;
}

function setShareExcluded(config, taskId, excluded) {
  const id = cleanId(taskId);
  if (!id) throw new Error('缺少共享任务标识');
  if (excluded === true) config.excluded[id] = true;
  else delete config.excluded[id];
  return config;
}

// 记录原始归属。共享后行里的 owner 会一路跟着账号走，原始归属在库里**不再存在**，
// 所以必须在共享那一刻落盘；取消共享只能按这条记录归还，绝不按时间或顺序猜。
// 已有归属时一律保留：覆盖会让"取消共享"归还到一个从未拥有过该任务的账号。
function recordShare(config, taskId, ownerUid) {
  const id = cleanId(taskId);
  if (!id) return false;
  const existing = config.items[id];
  if (existing && existing.ownerUid) return false;
  const owner = cleanUid(ownerUid);
  if (!owner) return false;
  config.items[id] = {
    ownerUid: owner,
    lastOwnerUid: existing ? existing.lastOwnerUid : '',
    sharedAt: Number(existing && existing.sharedAt) || Date.now(),
  };
  return true;
}

function recordClaim(config, taskId, targetUid) {
  const id = cleanId(taskId);
  const target = cleanUid(targetUid);
  if (!id || !target) return false;
  const existing = config.items[id];
  if (!existing) return false;
  if (existing.lastOwnerUid === target) return false;
  existing.lastOwnerUid = target;
  return true;
}

function recordUnshare(config, taskId) {
  const id = cleanId(taskId);
  if (!id) return false;
  let changed = false;
  if (config.items[id]) { delete config.items[id]; changed = true; }
  if (config.taskIds[id]) { delete config.taskIds[id]; changed = true; }
  return changed;
}

// 切号后把共享任务的归属过继给新账号。
// rows 来自 `SELECT id, owner_user_id, owner_status, status, deleted_at FROM automations`。
// 只有存活任务参与 —— 软删除与归档行改了归属只会制造幽灵数据。
function planClaim(rows, config, targetUid) {
  const target = cleanUid(targetUid);
  const plan = { claim: [], adopt: [], already: [], skipped: [] };
  // 共享关闭时不过继：调用方通常已经判断过，但模块自身也必须守住这条不变量，
  // 否则一个漏判的调用点就会把任务从原账号搬走。
  if (!target || !config || config.enabled !== true) return plan;
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = cleanId(row && row.id);
    if (!id) continue;
    if (!isLiveRow(row)) { plan.skipped.push(id); continue; }
    if (!isSharedTask(config, id)) continue;
    const ownerUid = cleanUid(row.owner_user_id);
    if (!config.items[id] || !config.items[id].ownerUid) plan.adopt.push({ id, ownerUid });
    if (ownerUid === target) { plan.already.push(id); continue; }
    plan.claim.push({ id, fromUid: ownerUid, toUid: target });
  }
  return plan;
}

// 显式共享（用户在面板点「共享」）。currentUid 只用来给"当前归属为空"的任务补记，
// 这是一条用户显式发起的路径，不是猜测。
function planShare(rows, config, ids, currentUid) {
  const wanted = new Set((Array.isArray(ids) ? ids : []).map(cleanId).filter(Boolean));
  const plan = { share: [], alreadyShared: [], missing: [], refusals: [] };
  const uid = cleanUid(currentUid);
  const seen = new Set();
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = cleanId(row && row.id);
    if (!id || !wanted.has(id)) continue;
    seen.add(id);
    if (!isLiveRow(row)) { plan.refusals.push({ id, reason: '任务已删除或已归档' }); continue; }
    if (isSharedTask(config, id)) { plan.alreadyShared.push(id); continue; }
    const ownerUid = cleanUid(row.owner_user_id) || uid;
    plan.share.push({ id, ownerUid });
  }
  for (const id of wanted) if (!seen.has(id)) plan.missing.push(id);
  return plan;
}

// 取消共享：把任务归还给共享前的归属账号。
// 归属账号已不存在时兜底给当前账号并显式报告（assumed），不静默改归属 ——
// 任务永久停在"跟着某个已删账号走"的状态，比归还给唯一在场且可立即再迁移的账号更糟。
function planUnshare(rows, config, ids, knownUids, currentUid) {
  const wanted = new Set((Array.isArray(ids) ? ids : []).map(cleanId).filter(Boolean));
  const known = Array.isArray(knownUids) ? knownUids.map(cleanUid).filter(Boolean) : null;
  const fallback = cleanUid(currentUid);
  const plan = { restore: [], assumed: [], notShared: [], missing: [], refusals: [] };
  const seen = new Set();
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = cleanId(row && row.id);
    if (!id || !wanted.has(id)) continue;
    seen.add(id);
    if (!isLiveRow(row)) { plan.refusals.push({ id, reason: '任务已删除或已归档' }); continue; }
    if (!isSharedTask(config, id)) { plan.notShared.push(id); continue; }
    const item = config.items[id];
    const ownerUid = item ? cleanUid(item.ownerUid) : '';
    const ownerExists = !known || !known.length || known.includes(ownerUid);
    if (ownerUid && ownerExists) {
      plan.restore.push({ id, ownerUid });
      continue;
    }
    const why = ownerUid ? '归属账号已不存在' : '没有归属记录';
    if (!fallback) { plan.refusals.push({ id, reason: `${why}，且当前没有登录账号` }); continue; }
    plan.restore.push({ id, ownerUid: fallback });
    plan.assumed.push({ id, ownerUid: fallback, reason: why });
  }
  for (const id of wanted) if (!seen.has(id)) plan.missing.push(id);
  return plan;
}

// 面板展示用摘要。`sharedIds` 只从规则推导，不读库 —— 展示层不该为了一个徽标去开数据库。
function describeShare(config, rows) {
  const list = Array.isArray(rows) ? rows : [];
  const owners = {};
  const sharedIds = [];
  for (const row of list) {
    const id = cleanId(row && row.id);
    if (!id || !isLiveRow(row)) continue;
    if (!isSharedTask(config, id)) continue;
    sharedIds.push(id);
    const item = config.items[id];
    owners[id] = {
      ownerUid: item ? cleanUid(item.ownerUid) : '',
      currentUid: cleanUid(row.owner_user_id),
    };
  }
  return {
    version: SHARE_VERSION,
    enabled: config.enabled === true,
    allTasks: config.allTasks === true,
    taskIds: Object.keys(config.taskIds),
    excluded: Object.keys(config.excluded),
    tracked: Object.keys(config.items),
    sharedIds,
    owners,
  };
}

module.exports = {
  MAX_SHARE_BATCH,
  SHARE_VERSION,
  describeShare,
  ensureShareConfig,
  isLiveRow,
  isSharedTask,
  isValidTaskId,
  normalizeShareIds,
  planClaim,
  planShare,
  planUnshare,
  recordClaim,
  recordShare,
  recordUnshare,
  setShareExcluded,
  setShareRule,
  shareMatch,
};
