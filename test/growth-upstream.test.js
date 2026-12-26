'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  createGrowthUpstreamLimiter,
  parseRetryAfter,
} = require('../scripts/growth-upstream.js');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function response(status, headers = {}) {
  const lower = {};
  for (const key of Object.keys(headers)) lower[key.toLowerCase()] = headers[key];
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => lower[String(name).toLowerCase()] ?? null },
    text: async () => '',
  };
}

test('retry-after parses seconds and http dates, ignores garbage', () => {
  const now = Date.parse('2026-12-26T03:00:00Z');
  assert.equal(parseRetryAfter('12', now), 12000);
  assert.equal(parseRetryAfter('0', now), 0);
  assert.equal(parseRetryAfter('Sat, 26 Dec 2026 03:00:30 GMT', now), 30000);
  assert.equal(parseRetryAfter('Sat, 26 Dec 2026 02:00:00 GMT', now), 0);
  assert.equal(parseRetryAfter('soon', now), 0);
  assert.equal(parseRetryAfter(null, now), 0);
});

test('spaces requests by minIntervalMs and caps concurrency', async () => {
  const starts = [];
  let inFlight = 0;
  let peak = 0;
  const limiter = createGrowthUpstreamLimiter({ concurrency: 2, minIntervalMs: 40 });
  const fetchImpl = async () => {
    inFlight++; peak = Math.max(peak, inFlight);
    starts.push(Date.now());
    await sleep(25);
    inFlight--;
    return response(200);
  };
  const results = await Promise.all(Array.from({ length: 6 }, () => limiter.fetchThrough(
    fetchImpl, 'https://x/activity/growth/tasks', { method: 'GET' }, { consume: async () => 'ok' },
  )));
  assert.deepEqual(results, ['ok', 'ok', 'ok', 'ok', 'ok', 'ok']);
  assert.equal(starts.length, 6);
  assert.ok(peak <= 2, `at most two in flight, saw ${peak}`);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 30, `request ${i} must be spaced`);
});

test('a 429 opens a shared cooldown that blocks the queue until it ends', async () => {
  const limiter = createGrowthUpstreamLimiter({
    concurrency: 1,
    minIntervalMs: 0,
    retryBaseMs: 200,
    retryMaxMs: 400,
    random: () => 0,
  });
  const calls = [];
  let streakHits = 0;
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, at: Date.now() });
    if (url.endsWith('/streak') && streakHits++ === 0) return response(429, { 'Retry-After': '1' });
    return response(200);
  };

  const streak = limiter.fetchThrough(fetchImpl, 'https://x/activity/growth/streak', { method: 'GET' }, { consume: async () => 'streak' });
  const redeem = limiter.fetchThrough(fetchImpl, 'https://x/activity/growth/redeem', { method: 'POST' }, { consume: async () => 'redeem' });
  await sleep(60);
  assert.equal(calls.length, 1, 'the second request waits behind the 429 cooldown');
  assert.equal(calls[0].method, 'GET');
  assert.equal(limiter.state().cooldownStrikes, 1);
  assert.ok(limiter.state().retryAfterMs >= 800, 'Retry-After: 1 wins over the 200ms backoff base');

  const [streakOutcome, redeemOutcome] = await Promise.all([
    streak.then((value) => ['ok', value], (error) => ['err', error.rateLimited]),
    redeem.then((value) => ['ok', value], (error) => ['err', error.rateLimited]),
  ]);
  assert.deepEqual(streakOutcome, ['ok', 'streak'], 'the GET retried after its cooldown');
  assert.deepEqual(redeemOutcome, ['ok', 'redeem'], 'the queued write ran after the cooldown');
  for (const call of calls.slice(1)) assert.ok(call.at - calls[0].at >= 800, 'no request before the cooldown ended');
  assert.equal(calls.filter((call) => call.method === 'GET').length, 2);
});

test('writes never retry on 429 and surface retry signals', async () => {
  const limiter = createGrowthUpstreamLimiter({
    concurrency: 1,
    minIntervalMs: 0,
    retryBaseMs: 50,
    retryMaxMs: 50,
    random: () => 0,
  });
  let count = 0;
  await assert.rejects(
    limiter.fetchThrough(async () => { count++; return response(429, { 'Retry-After': '0.1' }); }, 'https://x/activity/growth/redeem', { method: 'POST' }, { consume: async () => 'never' }),
    (error) => error.rateLimited === true && error.status === 429 && error.retryAfterMs > 0,
  );
  assert.equal(count, 1, 'a write is sent once even when rate limited');
});

test('a 429 inside the same window does not escalate; elapsed windows double up to the cap', () => {
  const state = { at: 0 };
  const limiter = createGrowthUpstreamLimiter({ now: () => state.at, retryBaseMs: 1000, retryMaxMs: 4000, random: () => 0 });
  assert.equal(limiter.noteRateLimit(0), 1000);
  state.at = 500;
  assert.equal(limiter.noteRateLimit(0), 1000, 'same window keeps the original end');
  assert.equal(limiter.state().cooldownStrikes, 1);
  state.at = 1001;
  assert.equal(limiter.noteRateLimit(0), 1001 + 2000);
  state.at = 3002;
  assert.equal(limiter.noteRateLimit(0), 3002 + 4000);
  state.at = 7003;
  assert.equal(limiter.noteRateLimit(0), 7003 + 4000, 'capped at retryMaxMs');
});

test('a long cooldown exceeds a write max wait instead of queueing forever', async () => {
  let clock = 0;
  const limiter = createGrowthUpstreamLimiter({
    concurrency: 1,
    retryBaseMs: 15000,
    retryMaxMs: 120000,
    now: () => clock,
    random: () => 0,
  });
  limiter.noteRateLimit(60000);
  let called = 0;
  const started = Date.now();
  await assert.rejects(
    limiter.fetchThrough(async () => { called++; return response(200); }, 'https://x/activity/growth/tasks', { method: 'GET' }, { consume: async () => 'ok', maxWaitMs: 1000 }),
    (error) => error.rateLimited === true && error.retryAfterMs > 0,
  );
  assert.equal(called, 0, 'the request is refused before sending');
  assert.ok(Date.now() - started < 200, 'rejects promptly instead of waiting out the cooldown');
});
