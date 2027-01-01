'use strict';

// 启动/唤醒后 20~60 秒内批量外部请求同时发出，会撞上尚未就绪的网络与上游限流：
// 就绪前先挡住，启动窗口内再全局限并发，稳态直通。

const DEFAULTS = {
  probeTimeoutMs: 15000,
  probeIntervalMs: 500,
  probeRequestTimeoutMs: 3000,
  graceMs: 60000,
  maxConcurrency: 3,
};

function positiveNumber(value, fallback, allowZero = false) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  if (allowZero) return Math.max(0, number);
  return number > 0 ? number : fallback;
}

function createStartupGate(options = {}) {
  const now = options.now || Date.now;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const probeUrl = String(options.probeUrl || '');
  const probeTimeoutMs = positiveNumber(options.probeTimeoutMs, DEFAULTS.probeTimeoutMs);
  const probeIntervalMs = positiveNumber(options.probeIntervalMs, DEFAULTS.probeIntervalMs);
  const probeRequestTimeoutMs = positiveNumber(options.probeRequestTimeoutMs, DEFAULTS.probeRequestTimeoutMs);
  const graceMs = positiveNumber(options.graceMs, DEFAULTS.graceMs, true);
  const maxConcurrency = Math.max(1, Math.floor(positiveNumber(options.maxConcurrency, DEFAULTS.maxConcurrency)));
  const sleep = options.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  let readyAt = 0;
  let readyPromise = null;
  let active = 0;
  const waiters = [];

  const inStartupPhase = () => readyAt === 0 || now() < readyAt + graceMs;

  // 任一 HTTP 响应都算网络就绪；只有连接层失败才继续等。
  async function probeOnce() {
    if (!probeUrl || typeof fetchImpl !== 'function') return true;
    try {
      await fetchImpl(probeUrl, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(probeRequestTimeoutMs) });
      return true;
    } catch (_) {
      return false;
    }
  }

  function ensureReady() {
    if (readyPromise) return readyPromise;
    readyPromise = (async () => {
      const startedAt = now();
      while (!(await probeOnce())) {
        const elapsed = now() - startedAt;
        if (elapsed >= probeTimeoutMs) break;
        await sleep(Math.min(probeIntervalMs, Math.max(0, probeTimeoutMs - elapsed)));
      }
      readyAt = now();
      return true;
    })();
    return readyPromise;
  }

  function acquire() {
    if (active < maxConcurrency) {
      active++;
      return Promise.resolve();
    }
    return new Promise((resolve) => waiters.push(resolve));
  }

  function release() {
    if (active > 0) active--;
    const next = waiters.shift();
    if (next) {
      active++;
      next();
    }
  }

  async function run(task) {
    await ensureReady();
    const gated = inStartupPhase();
    if (gated) await acquire();
    try {
      return await task();
    } finally {
      if (gated) release();
    }
  }

  return {
    run,
    ensureReady,
    inStartupPhase,
    state: () => ({ readyAt, active, waiting: waiters.length, startup: inStartupPhase() }),
  };
}

let shared = null;

function configure(options) {
  shared = createStartupGate(options);
  return shared;
}

function reset() {
  shared = null;
}

function current() {
  return shared;
}

/** 未配置门禁（单测、独立脚本）时直接执行，不改变调用语义。 */
async function runGated(task) {
  return shared ? shared.run(task) : task();
}

module.exports = { DEFAULTS, configure, createStartupGate, current, reset, runGated };
