'use strict';

// undici 的 TypeError('fetch failed') 把真实原因藏在 cause 链里（SystemError / AggregateError），
// 只打 error.message 会把 DNS、连接重置、超时全部抹成同一句话。

const MAX_CAUSE_DEPTH = 5;
const NETWORK_CODE = /^(EAI_[A-Z_]+|UND_ERR_[A-Z_]+|E(NOTFOUND|CONNREFUSED|CONNRESET|CONNABORTED|TIMEDOUT|HOSTUNREACH|NETUNREACH|PIPE|PROTO|ADDRNOTAVAIL|ADDRINUSE|ACCES|PERM|AGAIN|INVAL))$/;

function errorText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  return typeof value.message === 'string' ? value.message : String(value);
}

function causeChain(error) {
  const chain = [];
  let node = error;
  while (node && typeof node === 'object' && chain.length < MAX_CAUSE_DEPTH && !chain.includes(node)) {
    chain.push(node);
    let next = node.cause;
    if (!next && Array.isArray(node.errors) && node.errors.length) next = node.errors[0];
    node = next && typeof next === 'object' ? next : null;
  }
  return chain;
}

/** 返回 cause 链最深层的消息与错误码；无 cause 时返回空串。 */
function describeFetchCause(error) {
  const chain = causeChain(error);
  if (chain.length < 2) return { cause: '', code: '' };
  const root = chain[chain.length - 1];
  const code = String(root.code || root.errno || root.name || '').trim();
  const cause = errorText(root).trim() || code;
  return { cause, code };
}

function isFetchFailure(error) {
  if (!error || typeof error !== 'object') return false;
  return causeChain(error).some((node) => /fetch failed/i.test(errorText(node)) || NETWORK_CODE.test(String(node.code || '')));
}

/** 把 attempt/耗时挂在 error 上供上层日志读取；不改变可枚举属性与 message。 */
function annotateFetchError(error, meta = {}) {
  if (!error || typeof error !== 'object') return error;
  const define = (key, value) => {
    try { Object.defineProperty(error, key, { value, enumerable: false, configurable: true, writable: true }); } catch (_) {}
  };
  if (Number.isFinite(Number(meta.attempt)) && Number(meta.attempt) > 0) define('fetchAttempt', Math.round(Number(meta.attempt)));
  if (Number.isFinite(Number(meta.attempts)) && Number(meta.attempts) > 0) define('fetchAttempts', Math.round(Number(meta.attempts)));
  if (Number.isFinite(Number(meta.durationMs)) && Number(meta.durationMs) >= 0) define('fetchDurationMs', Math.round(Number(meta.durationMs)));
  return error;
}

/** 仅 fetch 失败追加诊断后缀；其它错误原样返回，保证既有文案与分类正则不受影响。 */
function formatFetchFailure(error) {
  const base = errorText(error) || '未知错误';
  if (!error || typeof error !== 'object' || !isFetchFailure(error)) return base;
  if (/\bcause=/.test(base)) return base;
  const { cause, code } = describeFetchCause(error);
  const parts = [`cause=${(cause || 'unknown').replace(/\s+/g, ' ')}`, `code=${code || 'unknown'}`];
  if (error.fetchAttempt) parts.push(`attempt=${error.fetchAttempt}/${error.fetchAttempts || error.fetchAttempt}`);
  if (Number.isFinite(error.fetchDurationMs)) parts.push(`duration=${error.fetchDurationMs}ms`);
  return `${base} ${parts.join(' ')}`;
}

module.exports = {
  annotateFetchError,
  describeFetchCause,
  formatFetchFailure,
  isFetchFailure,
};
