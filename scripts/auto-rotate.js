'use strict';

/**
 * 账号自动轮换（本 fork 自有功能）的纯逻辑层。
 *
 * 职责边界（全部无副作用、无 IO 之外的状态，方便单测）：
 *   - 配置读写：`<DATA_DIR>/auto-rotate.json`
 *   - 账号清单解析：把用户填写的账号名/uid 映射到「账号」页真实存在的账号，其余忽略
 *   - 轮转取下一个账号（按清单顺序，循环）
 *   - 限流事件窗口收集与去重（默认最近 5 分钟）
 *   - 切换时间记账（上次切到 / 上次切走）
 *
 * 这里不碰 CDP、不切账号、不发消息 —— 那些都在 daemon.js 里。
 */

const fs = require('node:fs');
const path = require('node:path');
const { replaceFileWithRetry } = require('./atomic-file-write');

const FILE_NAME = 'auto-rotate.json';
// 触发轮换的等待时间与事件回收窗口（与需求一致：限流后 1 分钟，回收最近 5 分钟）。
const DEFAULT_DELAY_MS = 60 * 1000;
const DEFAULT_WINDOW_MS = 5 * 60 * 1000;
// 需求默认只认 deepseek-v4.1-flash；清空配置项表示「任意模型限流都触发」。
const DEFAULT_TRIGGER_MODELS = ['deepseek-v4.1-flash'];
const RESUME_MESSAGE = '继续执行';
const MAX_EVENTS = 240;
const MAX_TRIGGER_MODELS = 20;
// 已处理过的限流签名（跨 daemon 重启、跨 renderer 刷新都有效），超出后按时间淘汰最旧的。
const MAX_SIGNATURES = 200;
// 同一会话最多自动尝试几轮；切号失败（账号忙、备份损坏等）不能无限重试骚扰用户。
const MAX_EVENT_ATTEMPTS = 3;

const UID_RE = /^[A-Za-z0-9_-]{1,128}$/;

function cleanText(value, max) {
  const text = String(value === null || value === undefined ? '' : value).trim();
  return max && text.length > max ? text.slice(0, max) : text;
}

function finiteTime(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function emptyConfig() {
  return {
    enabled: false, accounts: [], triggerModels: DEFAULT_TRIGGER_MODELS.slice(),
    stats: {}, signatures: {}, cooldowns: {}, sessionRotations: {}, updatedAt: 0,
  };
}

function normalizeUidList(value) {
  const list = Array.isArray(value) ? value : [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    // uid 必须是字符串：数字/对象等外来值一律丢弃，避免把 42 当成账号 id。
    if (typeof item !== 'string') continue;
    const uid = cleanText(item, 128);
    if (!UID_RE.test(uid) || seen.has(uid)) continue;
    seen.add(uid);
    out.push(uid);
  }
  return out;
}

function normalizeTriggerModels(value) {
  const list = Array.isArray(value) ? value : [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const model = cleanText(item, 160).toLowerCase();
    if (!model || seen.has(model)) continue;
    seen.add(model);
    out.push(model);
    if (out.length >= MAX_TRIGGER_MODELS) break;
  }
  return out;
}

function normalizeStats(value) {
  const raw = value && typeof value === 'object' ? value : {};
  const out = {};
  for (const [uid, entry] of Object.entries(raw)) {
    if (!UID_RE.test(uid) || !entry || typeof entry !== 'object') continue;
    const lastInAt = finiteTime(entry.lastInAt);
    const lastOutAt = finiteTime(entry.lastOutAt);
    if (lastInAt === null && lastOutAt === null) continue;
    out[uid] = { lastInAt, lastOutAt };
  }
  return out;
}

function normalizeConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const base = emptyConfig();
  return {
    enabled: source.enabled === true,
    accounts: normalizeUidList(source.accounts),
    // 缺省（老配置/首次）用默认模型；显式空数组表示任意模型都触发。
    triggerModels: Array.isArray(source.triggerModels) ? normalizeTriggerModels(source.triggerModels) : base.triggerModels,
    stats: normalizeStats(source.stats),
    signatures: normalizeSignatures(source.signatures),
    cooldowns: normalizeCooldowns(source.cooldowns),
    sessionRotations: normalizeSessionRotations(source.sessionRotations),
    updatedAt: finiteTime(source.updatedAt) || 0,
  };
}

function configFile(dataDir) {
  return path.join(String(dataDir || ''), FILE_NAME);
}

function readConfig(dataDir) {
  try {
    return normalizeConfig(JSON.parse(fs.readFileSync(configFile(dataDir), 'utf8')));
  } catch (_) {
    return emptyConfig();
  }
}

function writeConfig(dataDir, config) {
  const dir = String(dataDir || '');
  const normalized = normalizeConfig(config);
  normalized.updatedAt = Date.now();
  fs.mkdirSync(dir, { recursive: true });
  replaceFileWithRetry(configFile(dir), JSON.stringify(normalized, null, 2), 0o600);
  return normalized;
}

/**
 * 把用户填写的账号清单解析为真实账号。
 * 输入可以是 uid，也可以是账号名（nickname）；两者都匹配不到的直接忽略。
 * 返回顺序与输入顺序一致，重复项只保留第一次。
 */
function resolveAccountEntries(inputs, accounts) {
  const pool = (Array.isArray(accounts) ? accounts : []).filter((item) => item && UID_RE.test(cleanText(item.uid, 128)));
  const byUid = new Map();
  const byName = new Map();
  for (const account of pool) {
    const uid = cleanText(account.uid, 128);
    if (!byUid.has(uid)) byUid.set(uid, account);
    const name = cleanText(account.nickname, 256).toLowerCase();
    if (name && !byName.has(name)) byName.set(name, account);
  }
  const raw = Array.isArray(inputs) ? inputs : String(inputs === null || inputs === undefined ? '' : inputs).split(/[\s,，;；、|]+/);
  const seen = new Set();
  const resolved = [];
  const ignored = [];
  for (const item of raw) {
    const token = cleanText(item, 256);
    if (!token) continue;
    const account = byUid.get(token) || byName.get(token.toLowerCase()) || null;
    if (!account) { ignored.push(token); continue; }
    const uid = cleanText(account.uid, 128);
    if (seen.has(uid)) continue;
    seen.add(uid);
    resolved.push({ uid, name: cleanText(account.nickname, 256) || uid });
  }
  return { resolved, ignored };
}

/** 模型是否命中触发清单；清单为空表示任意模型都触发。 */
function matchTriggerModel(modelId, modelName, triggerModels) {
  const models = Array.isArray(triggerModels) ? triggerModels.map((item) => cleanText(item, 160).toLowerCase()).filter(Boolean) : [];
  if (!models.length) return true;
  const haystack = (cleanText(modelId, 160) + ' ' + cleanText(modelName, 160)).toLowerCase();
  if (!haystack.trim()) return false;
  return models.some((model) => haystack.indexOf(model) !== -1);
}

/** 按清单顺序取「下一个」账号：当前账号在清单里就取后一位（循环），不在就取第一位。 */
function nextAccountUid(order, currentUid) {
  const list = normalizeUidList(order);
  if (!list.length) return '';
  const current = cleanText(currentUid, 128);
  const index = list.indexOf(current);
  if (index < 0) return list[0];
  if (list.length === 1) return list[0] === current ? '' : list[0];
  return list[(index + 1) % list.length];
}

function normalizeEvent(raw, now) {
  if (!raw || typeof raw !== 'object') return null;
  const conversationId = cleanText(raw.conversationId, 128);
  if (!conversationId) return null;
  const at = finiteTime(raw.at) || finiteTime(now);
  if (!at) return null;
  const attempts = Number(raw.attempts);
  return {
    uid: UID_RE.test(cleanText(raw.uid, 128)) ? cleanText(raw.uid, 128) : '',
    conversationId,
    modelId: cleanText(raw.modelId, 160),
    modelName: cleanText(raw.modelName, 256),
    resetAt: finiteTime(raw.resetAt),
    at,
    attempts: Number.isSafeInteger(attempts) && attempts > 0 ? attempts : 0,
    handled: raw.handled === true,
  };
}

/**
 * 限流事件签名：**不含 uid**。
 *
 * 切号会刷新 renderer，页面里那条 6004 错误还在，重启/刷新后会被重新上报成一条新事件
 * （新 at）。如果只按「会话 + 分钟」去重，98 秒后的重复上报就成了新事件，于是刚切完
 * 又排一次轮换 —— 用户看到的就是「关掉重开一分钟后又自己切号了」。
 *
 * 用「会话 + 模型 + 解封时间」当签名：同一次限流不管哪个账号、哪个进程上报，签名一致，
 * 处理过就不再入队。没有解封时间（小时限额）时按小时桶去重，避免把会话永久拉黑。
 */
function eventSignature(event) {
  const item = normalizeEvent(event, Date.now());
  if (!item) return '';
  const model = item.modelId || item.modelName || 'unknown';
  if (item.resetAt !== null) return [item.conversationId, model, 'r' + item.resetAt].join('|');
  return [item.conversationId, model, 'h' + Math.floor(item.at / 3600000)].join('|');
}

// 同一会话的自动轮换冷却：一次限流只切一次号。重启/刷新后 renderer 会把同一条
// 6004 重新上报，旧格式事件又没存 resetAt，光靠签名对不上，必须靠会话级冷却兜住。
const SESSION_COOLDOWN_MS = 10 * 60 * 1000;
// 同一个会话最多自动轮换几次。切过去的账号也可能限流（客户端直接拦截发送），
// 这时要继续切下一个；但不能一路切下去 —— 3 次太多（用户实测 1 分钟连切 3 个号），
// 2 次足够覆盖「换一个号还不行」的常见情况，再不行就该人工介入。
const MAX_SESSION_ROTATIONS = 2;

/**
 * 冷却键 = 会话 + 账号。
 * 只按会话算会把「切到的新账号也限流 → 该继续切下一个」也一起挡住（用户实测卡在这里）；
 * 带上账号后，同一账号的重复上报会被冷却，换到新账号产生的限流则能正常触发下一轮。
 */
function cooldownKey(conversationId, uid) {
  const id = cleanText(conversationId, 128);
  if (!id) return '';
  const account = cleanText(uid, 128);
  return account ? id + '|' + account : id;
}

function normalizeCooldowns(value) {
  const raw = value && typeof value === 'object' ? value : {};
  const out = {};
  for (const [key, at] of Object.entries(raw)) {
    const id = cleanText(key, 200);
    const when = finiteTime(at);
    if (id && when !== null) out[id] = when;
  }
  return out;
}

/** 这个「会话|账号」是不是刚自动轮换过（冷却期内不再触发）。 */
function inCooldown(cooldowns, key, now, windowMs) {
  const id = cleanText(key, 200);
  if (!id) return false;
  const at = finiteTime((cooldowns || {})[id]);
  if (at === null) return false;
  const when = finiteTime(now) || Date.now();
  const span = finiteTime(windowMs) || SESSION_COOLDOWN_MS;
  return when - at < span;
}

/** 记录这批键刚刚轮换过（调用方负责 writeConfig）。 */
function withCooldowns(cooldowns, keys, now) {
  const when = finiteTime(now) || Date.now();
  const next = Object.assign({}, normalizeCooldowns(cooldowns));
  for (const key of Array.isArray(keys) ? keys : []) {
    const id = cleanText(key, 200);
    if (id) next[id] = when;
  }
  // 只保留最近 24 小时的记录，避免无限增长
  const cutoff = when - 24 * 3600 * 1000;
  for (const [key, at] of Object.entries(next)) {
    if (at < cutoff) delete next[key];
  }
  return next;
}

function normalizeSessionRotations(value) {
  const raw = value && typeof value === 'object' ? value : {};
  const out = {};
  for (const [key, item] of Object.entries(raw)) {
    const id = cleanText(key, 128);
    if (!id) continue;
    const count = Number(item && typeof item === 'object' ? item.count : item);
    const at = finiteTime(item && typeof item === 'object' ? item.at : null);
    if (!Number.isSafeInteger(count) || count <= 0) continue;
    out[id] = { count, at: at === null ? 0 : at };
  }
  return out;
}

function sessionRotationCount(rotations, conversationId) {
  const id = cleanText(conversationId, 128);
  if (!id) return 0;
  const item = (rotations || {})[id];
  return item && Number.isSafeInteger(item.count) ? item.count : 0;
}

/** 这批会话各累加一次轮换计数（调用方负责 writeConfig）。 */
function withSessionRotation(rotations, conversationIds, now) {
  const when = finiteTime(now) || Date.now();
  const next = Object.assign({}, normalizeSessionRotations(rotations));
  for (const raw of Array.isArray(conversationIds) ? conversationIds : []) {
    const id = cleanText(raw, 128);
    if (!id) continue;
    const previous = next[id] && Number.isSafeInteger(next[id].count) ? next[id].count : 0;
    next[id] = { count: previous + 1, at: when };
  }
  const cutoff = when - 24 * 3600 * 1000;
  for (const [key, item] of Object.entries(next)) {
    if (item.at && item.at < cutoff) delete next[key];
  }
  return next;
}


function normalizeSignatures(value) {
  const raw = value && typeof value === 'object' ? value : {};
  const entries = Object.entries(raw)
    .map(([key, at]) => [cleanText(key, 300), finiteTime(at)])
    .filter(([key, at]) => key && at !== null)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_SIGNATURES);
  const out = {};
  for (const [key, at] of entries) out[key] = at;
  return out;
}


/** 追加一条限流事件（按 uid+会话+分钟粒度去重，避免同一轮重复上报把窗口塞满）。 */
function pushEvent(events, event, options = {}) {
  const now = finiteTime(options.now) || Date.now();
  const windowMs = finiteTime(options.windowMs) || DEFAULT_WINDOW_MS;
  const normalized = normalizeEvent(event, now);
  const list = (Array.isArray(events) ? events : []).map((item) => normalizeEvent(item, now)).filter(Boolean);
  if (!normalized) return list;
  const bucket = Math.floor(normalized.at / 60000);
  const duplicate = list.some((item) => item.conversationId === normalized.conversationId &&
    item.uid === normalized.uid && Math.floor(item.at / 60000) === bucket);
  const next = duplicate ? list : list.concat([normalized]);
  const cutoff = now - windowMs * 4;
  return next.filter((item) => item.at >= cutoff).slice(-MAX_EVENTS);
}

/**
 * 收集窗口内「因限流中断」的会话清单：按会话去重（保留最新一条），只返回未处理的。
 * 命中模型清单以外的事件不算（用户只关心 deepseek-v4.1-flash）。
 */
function collectPending(events, options = {}) {
  const now = finiteTime(options.now) || Date.now();
  const windowMs = finiteTime(options.windowMs) || DEFAULT_WINDOW_MS;
  const triggerModels = Array.isArray(options.triggerModels) ? options.triggerModels : [];
  const list = (Array.isArray(events) ? events : []).map((item) => normalizeEvent(item, now)).filter(Boolean);
  const bySession = new Map();
  for (const item of list) {
    if (item.handled) continue;
    if (item.at < now - windowMs || item.at > now + 60000) continue;
    if (!matchTriggerModel(item.modelId, item.modelName, triggerModels)) continue;
    const previous = bySession.get(item.conversationId);
    if (!previous || item.at >= previous.at) bySession.set(item.conversationId, item);
  }
  return Array.from(bySession.values()).sort((a, b) => a.at - b.at);
}

function markHandled(events, conversationIds, now) {
  const ids = new Set((Array.isArray(conversationIds) ? conversationIds : []).map((id) => cleanText(id, 128)).filter(Boolean));
  if (!ids.size) return Array.isArray(events) ? events : [];
  return (Array.isArray(events) ? events : []).map((item) => {
    const normalized = normalizeEvent(item, now);
    if (!normalized) return null;
    return ids.has(normalized.conversationId) ? Object.assign({}, normalized, { handled: true }) : normalized;
  }).filter(Boolean);
}

/**
 * 切号失败时累加尝试次数；达到上限就标记已处理（放弃），避免同一条限流事件
 * 每隔一分钟就再切一次账号。
 */
function bumpAttempts(events, conversationIds, now) {
  const ids = new Set((Array.isArray(conversationIds) ? conversationIds : []).map((id) => cleanText(id, 128)).filter(Boolean));
  if (!ids.size) return Array.isArray(events) ? events : [];
  return (Array.isArray(events) ? events : []).map((item) => {
    const normalized = normalizeEvent(item, now);
    if (!normalized) return null;
    if (!ids.has(normalized.conversationId)) return normalized;
    const attempts = normalized.attempts + 1;
    return Object.assign({}, normalized, { attempts, handled: attempts >= MAX_EVENT_ATTEMPTS });
  }).filter(Boolean);
}

/** 把处理过的签名写进配置（调用方负责 writeConfig）。 */
function withSignatures(config, signatures, now) {
  const when = finiteTime(now) || Date.now();
  const next = Object.assign({}, normalizeSignatures(config && config.signatures));
  for (const signature of Array.isArray(signatures) ? signatures : []) {
    const key = cleanText(signature, 300);
    if (key) next[key] = when;
  }
  return normalizeSignatures(next);
}

/**
 * 把事件的归属账号改成刚切过去的账号，并把 `at` 刷成现在。
 * 用在「切过去了但没发出消息」的场景：事件不能标成已处理（会话还没恢复），
 * 但 uid 还指着旧账号的话，下一轮会被「账号已换过」的过滤直接挡掉，永远轮不到。
 */
function reassignEvents(events, conversationIds, uid, now) {
  const ids = new Set((Array.isArray(conversationIds) ? conversationIds : []).map((id) => cleanText(id, 128)).filter(Boolean));
  const account = cleanText(uid, 128);
  if (!ids.size || !account) return Array.isArray(events) ? events : [];
  const when = finiteTime(now) || Date.now();
  return (Array.isArray(events) ? events : []).map((item) => {
    const normalized = normalizeEvent(item, when);
    if (!normalized) return null;
    if (!ids.has(normalized.conversationId)) return normalized;
    return Object.assign({}, normalized, { uid: account, at: when });
  }).filter(Boolean);
}

/** 记账：切走方记 lastOutAt，切入方记 lastInAt（同一次切换时间一致）。
 *  legacy 是客户端「无登录态」的占位 uid，记进来只会让轮换页出现不存在的账号。 */
function recordSwitch(stats, fromUid, toUid, at) {
  const base = normalizeStats(stats);
  const when = finiteTime(at) || Date.now();
  const next = Object.assign({}, base);
  const placeholder = (uid) => uid === 'legacy';
  const from = cleanText(fromUid, 128);
  const to = cleanText(toUid, 128);
  if (UID_RE.test(from) && !placeholder(from)) next[from] = Object.assign({ lastInAt: null, lastOutAt: null }, next[from] || {}, { lastOutAt: when });
  if (UID_RE.test(to) && !placeholder(to)) next[to] = Object.assign({ lastInAt: null, lastOutAt: null }, next[to] || {}, { lastInAt: when });
  return next;
}

function nearestCreditExpiry(account) {
  const segments = account && Array.isArray(account.creditSegments) ? account.creditSegments : [];
  let nearest = null;
  for (const segment of segments) {
    if (!segment || Number(segment.remaining) <= 0) continue;
    const expiresAt = finiteTime(segment.expiresAt);
    if (expiresAt === null) continue;
    if (nearest === null || expiresAt < nearest) nearest = expiresAt;
  }
  return nearest;
}

/**
 * 表格行：清单顺序 + 账号名 + 剩余积分 + 积分最近到期 + 上次切到 / 上次切走。
 * `accounts` 为 /api/accounts 的账号快照；清单里已不存在的账号也保留一行（available=false），
 * 让用户看到「这个账号已经被删了」，而不是静默消失。
 */
function describeRows(config, accounts, options = {}) {
  const normalized = normalizeConfig(config);
  const pool = Array.isArray(accounts) ? accounts : [];
  const byUid = new Map();
  for (const account of pool) {
    const uid = cleanText(account && account.uid, 128);
    if (uid && !byUid.has(uid)) byUid.set(uid, account);
  }
  const currentUid = cleanText(options.currentUid, 128);
  return normalized.accounts.map((uid, index) => {
    const account = byUid.get(uid) || null;
    const stat = normalized.stats[uid] || {};
    const credits = account && typeof account.credits === 'number' && Number.isFinite(account.credits) ? account.credits : null;
    return {
      uid,
      order: index + 1,
      name: account ? (cleanText(account.nickname, 256) || uid) : uid,
      available: !!account,
      unlimited: !!(account && account.creditUnlimited),
      credits,
      nearestExpiry: nearestCreditExpiry(account),
      lastInAt: stat.lastInAt || null,
      lastOutAt: stat.lastOutAt || null,
      isCurrent: !!currentUid && currentUid === uid,
    };
  });
}

module.exports = {
  FILE_NAME,
  DEFAULT_DELAY_MS,
  DEFAULT_WINDOW_MS,
  DEFAULT_TRIGGER_MODELS,
  RESUME_MESSAGE,
  MAX_EVENTS,
  MAX_SIGNATURES,
  MAX_EVENT_ATTEMPTS,
  SESSION_COOLDOWN_MS,
  MAX_SESSION_ROTATIONS,
  UID_RE,
  emptyConfig,
  normalizeConfig,
  normalizeEvent,
  configFile,
  readConfig,
  writeConfig,
  resolveAccountEntries,
  matchTriggerModel,
  nextAccountUid,
  pushEvent,
  collectPending,
  markHandled,
  bumpAttempts,
  reassignEvents,
  eventSignature,
  normalizeSignatures,
  normalizeCooldowns,
  cooldownKey,
  inCooldown,
  withCooldowns,
  normalizeSessionRotations,
  sessionRotationCount,
  withSessionRotation,
  withSignatures,
  recordSwitch,
  nearestCreditExpiry,
  describeRows,
};
