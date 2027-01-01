'use strict';

const { annotateFetchError } = require('./fetch-diagnostics.js');
const { runGated } = require('./startup-gate.js');

const DEFAULT_CONCURRENCY = 2;
const DEFAULT_MIN_INTERVAL_MS = 120;
const DEFAULT_RETRY_BASE_MS = 15000;
const DEFAULT_RETRY_MAX_MS = 120000;
const MAX_RETRY_AFTER_MS = 300000;
// Only reads are safe to repeat after an upstream 429. Writes (activate, claim,
// buddy/lottery actions) must surface the error so callers never double-apply.
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD']);
// One queue per host: a cooldown learned on the CN host must not block the
// international host, and the limiter instance is shared process-wide.
const defaultLimiters = new Map();

const sleepDefault = (ms) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  if (timer && typeof timer.unref === 'function') timer.unref();
});

function parseRetryAfter(value, now = Date.now()) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return 0;
  if (/^\d+(\.\d+)?$/.test(text)) {
    const seconds = Number(text);
    return Number.isFinite(seconds) && seconds > 0 ? Math.min(MAX_RETRY_AFTER_MS, Math.round(seconds * 1000)) : 0;
  }
  const date = Date.parse(text);
  if (!Number.isFinite(date)) return 0;
  const wait = date - now;
  return wait > 0 ? Math.min(MAX_RETRY_AFTER_MS, wait) : 0;
}

function retryAfterFromHeaders(headers, now) {
  if (!headers || typeof headers.get !== 'function') return 0;
  return parseRetryAfter(headers.get('retry-after'), now);
}

function upstreamError(status, retryAfterMs, message, retryAt) {
  const error = new Error(message);
  error.status = status;
  error.retryAfterMs = retryAfterMs;
  if (retryAt) error.retryAt = retryAt;
  error.rateLimited = status === 429;
  error.expired = status === 401 || status === 403;
  return error;
}

/**
 * Serialises growth upstream traffic: bounded concurrency, minimum spacing
 * between requests, and one daemon-wide 429 cooldown shared by every caller.
 */
function createGrowthUpstreamLimiter(options = {}) {
  const now = options.now || Date.now;
  const concurrency = Math.max(1, Number(options.concurrency) || DEFAULT_CONCURRENCY);
  const minIntervalMs = Math.max(0, options.minIntervalMs === undefined ? DEFAULT_MIN_INTERVAL_MS : Number(options.minIntervalMs));
  const retryBaseMs = Math.max(0, options.retryBaseMs === undefined ? DEFAULT_RETRY_BASE_MS : Number(options.retryBaseMs));
  const retryMaxMs = Math.max(retryBaseMs, options.retryMaxMs === undefined ? DEFAULT_RETRY_MAX_MS : Number(options.retryMaxMs));
  const schedule = options.setTimeout || setTimeout;
  const clear = options.clearTimeout || clearTimeout;
  const random = options.random || Math.random;
  const sleep = options.sleep || sleepDefault;

  let active = 0;
  let nextSlotAt = 0;
  let cooldownUntil = 0;
  let cooldownStrikes = 0;
  let wakeTimer = null;
  let wakeAt = 0;
  let pumping = false;
  const queue = [];

  const nextStartAt = () => (nextSlotAt > cooldownUntil ? nextSlotAt : cooldownUntil);

  function scheduleWake() {
    const at = nextStartAt();
    if (wakeTimer && wakeAt === at) return;
    if (wakeTimer) { clear(wakeTimer); wakeTimer = null; wakeAt = 0; }
    // Clamp the delay: a fake clock under test never advances on real timers.
    const delay = Math.max(1, at - now());
    wakeAt = at;
    // No unref(): a pending wake must keep the process alive the way an
    // in-flight request would, otherwise node tests exit with cancelled promises.
    wakeTimer = schedule(() => { wakeTimer = null; wakeAt = 0; pump(); }, delay);
  }

  /**
   * Enter the 429 cooldown. Returns the cooldown end timestamp. Only a strike
   * that lands after the previous window expired escalates the backoff, and
   * the jitter is sampled once per strike, so concurrent 429s from one burst
   * share one window instead of pushing each other further out.
   */
  function noteRateLimit(retryAfterMs) {
    const at = now();
    const explicit = Math.min(MAX_RETRY_AFTER_MS, Math.max(0, Number(retryAfterMs) || 0));
    if (at >= cooldownUntil) {
      cooldownStrikes = Math.min(cooldownStrikes + 1, 6);
      const backoff = Math.min(retryMaxMs, retryBaseMs * (2 ** (cooldownStrikes - 1)));
      const jitter = Math.floor(backoff * 0.2 * random());
      cooldownUntil = Math.max(cooldownUntil, at + Math.max(explicit, backoff) + jitter);
    } else {
      cooldownUntil = Math.max(cooldownUntil, at + explicit);
    }
    if (queue.length) scheduleWake();
    return cooldownUntil;
  }

  function noteSuccess() { cooldownStrikes = 0; }

  const rateLimitError = (response) => {
    const retryAfterMs = retryAfterFromHeaders(response.headers, now());
    const until = noteRateLimit(retryAfterMs);
    const error = upstreamError(429, Math.max(retryAfterMs, until - now()), '上游接口限流 HTTP 429', until);
    error.fromResponse = true;
    return error;
  };

  const releaseSlot = () => { active--; pump(); };

  function pump() {
    while (active < concurrency && queue.length) {
      const at = now();
      if (at < nextStartAt()) {
        // Spacing or the 429 cooldown holds the next request back; wake when
        // the later of the two has passed.
        scheduleWake();
        return;
      }
      const entry = queue.shift();
      nextSlotAt = at + minIntervalMs;
      active++;
      request(entry);
    }
  }

  /**
   * Issue one queued request. The slot stays taken until consume() returns;
   * a 429 releases it and registers the cooldown at once. A transport failure
   * does too.
   */
  function request(entry) {
    Promise.resolve().then(() => entry.request()).then(
      (response) => {
        if (response && response.status === 429) {
          // The slot is returned before the caller reads the body: a 429 is
          // not a request worth holding concurrency for.
          active--;
          entry.reject(rateLimitError(response));
          pump();
          return;
        }
        noteSuccess();
        entry.resolve(response);
      },
      (error) => {
        active--;
        entry.reject(error);
        pump();
      },
    );
  }

  const run = async (request, consume, entryOptions = {}) => {
    const maxWaitMs = Number(entryOptions.maxWaitMs) || 0;
    if (maxWaitMs > 0 && cooldownUntil - now() > maxWaitMs) {
      const error = upstreamError(429, cooldownUntil - now(), '上游处于限流冷却中，请稍后再试', cooldownUntil);
      // A refusal before sending: retrying would park the caller for the whole
      // cooldown window, so fetchThrough must surface it at once.
      error.cooldownOnly = true;
      throw error;
    }
    const response = await new Promise((resolve, reject) => {
      queue.push({ request, resolve, reject });
      pump();
    });
    try {
      return await consume(response);
    } finally {
      releaseSlot();
    }
  };

  /** Send one request and let `consume` own its full lifetime. Only GET retries. */
  const fetchThrough = async (fetchImpl, url, init = {}, requestOptions = {}) => {
    if (typeof fetchImpl !== 'function') throw new Error('上游请求参数不完整');
    const method = String(init.method || 'GET').toUpperCase();
    const retries = IDEMPOTENT_METHODS.has(method) && !requestOptions.noRateLimitRetry ? 1 : 0;
    let lastError = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const startedAt = Date.now();
      try {
        return await run(() => runGated(async () => {
          try {
            return await fetchImpl(url, init);
          } catch (error) {
            annotateFetchError(error, { attempt: attempt + 1, attempts: retries + 1, durationMs: Date.now() - startedAt });
            throw error;
          }
        }), requestOptions.consume, requestOptions);
      } catch (error) {
        lastError = error;
        if (error && error.rateLimited && attempt < retries && !error.cooldownOnly) {
          await sleep(Math.max(200, Number(error.retryAfterMs) || 0));
          continue;
        }
        break;
      }
    }
    throw lastError;
  };

  const state = () => ({
    cooldownUntil,
    cooldownStrikes,
    retryAfterMs: Math.max(0, cooldownUntil - now()),
    queued: queue.length,
    active,
    wakeAt,
  });

  return { run, fetchThrough, noteRateLimit, noteSuccess, state, parseRetryAfter };
}

function defaultLimiter(host) {
  const key = String(host || 'default');
  if (!defaultLimiters.has(key)) defaultLimiters.set(key, createGrowthUpstreamLimiter());
  return defaultLimiters.get(key);
}

module.exports = {
  DEFAULT_CONCURRENCY,
  DEFAULT_MIN_INTERVAL_MS,
  DEFAULT_RETRY_BASE_MS,
  DEFAULT_RETRY_MAX_MS,
  createGrowthUpstreamLimiter,
  defaultLimiter,
  parseRetryAfter,
  retryAfterFromHeaders,
  upstreamError,
};
