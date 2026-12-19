'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const daemonSource = fs.readFileSync(path.join(__dirname, '../scripts/daemon.js'), 'utf8').replace(/\r\n/g, '\n');

function loadThrottleHarness(accounts, refreshImpl, sleepImpl) {
  const start = daemonSource.indexOf('const PANEL_TOKEN_REFRESH_MIN_GAP_MS = 15000;');
  const end = daemonSource.indexOf('async function dailyCheckin(', start);
  assert.ok(start >= 0 && end > start, 'panel token refresh block not found in daemon.js');
  const logs = [];
  const context = {
    DATA_DIR: '/tmp/wwork-tools-token-throttle-test',
    listAccounts: () => accounts.slice(),
    refreshAccountBackupToken: refreshImpl,
    sleep: sleepImpl,
    log: (line) => logs.push(String(line)),
    redactDiagnosticText: (value) => String(value),
  };
  vm.createContext(context);
  const api = vm.runInContext(
    daemonSource.slice(start, end) + '\n;({ refreshAllAccountTokensOnPanelOpen, panelTokenRefreshGapMs })',
    context
  );
  api.logs = logs;
  return api;
}

async function waitUntil(predicate, attempts = 200) {
  for (let i = 0; i < attempts; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error('condition was not met in time');
}

test('panel token refresh is serial, waits 15-60s after the previous request ends and continues after failure', async () => {
  const events = [];
  let active = 0;
  let maxActive = 0;
  let releaseFirst;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });

  const harness = loadThrottleHarness(
    [{ uid: 'a' }, { uid: 'b' }, { uid: 'c' }],
    async (uid) => {
      events.push(`start:${uid}`);
      active += 1;
      maxActive = Math.max(maxActive, active);
      if (uid === 'a') await firstGate;
      await new Promise((resolve) => setImmediate(resolve));
      active -= 1;
      events.push(`end:${uid}`);
      if (uid === 'b') throw new Error('revoked');
      return { refreshed: true };
    },
    async (ms) => { events.push(`sleep:${ms}`); }
  );

  const accepted = await harness.refreshAllAccountTokensOnPanelOpen();
  assert.deepEqual({ ...accepted }, { ok: true, accepted: true, alreadyRunning: false, total: 3 });
  const duplicate = await harness.refreshAllAccountTokensOnPanelOpen();
  assert.deepEqual({ ...duplicate }, { ok: true, accepted: true, alreadyRunning: true, total: 3 });
  assert.deepEqual(events, ['start:a']);

  releaseFirst();
  await waitUntil(() => harness.logs.some((line) => line.includes('total=3')));

  assert.equal(maxActive, 1);
  const sleeps = events.filter((event) => event.startsWith('sleep:')).map((event) => Number(event.slice(6)));
  assert.equal(sleeps.length, 2);
  for (const ms of sleeps) assert.ok(ms >= 15000 && ms <= 60000, `gap ${ms} out of range`);
  assert.deepEqual(events, [
    'start:a', 'end:a', `sleep:${sleeps[0]}`,
    'start:b', 'end:b', `sleep:${sleeps[1]}`,
    'start:c', 'end:c',
  ]);
  assert.ok(harness.logs.some((line) => line.includes('refreshed=2 skipped=0 failed=1')));
});

test('panelTokenRefreshGapMs stays within 15000-60000 ms inclusive', () => {
  const harness = loadThrottleHarness([], async () => ({ skipped: true }), async () => {});
  assert.equal(harness.panelTokenRefreshGapMs(() => 0), 15000);
  assert.equal(harness.panelTokenRefreshGapMs(() => 0.999999), 60000);
  assert.equal(harness.panelTokenRefreshGapMs(() => 0.5), 37500);
});

test('single account refreshes immediately without a gap and an empty account list completes without timers', async () => {
  const events = [];
  const sleeps = [];
  const one = loadThrottleHarness(
    [{ uid: 'only' }],
    async (uid) => { events.push(`start:${uid}`); events.push(`end:${uid}`); return { refreshed: true }; },
    async (ms) => { sleeps.push(ms); }
  );
  const accepted = await one.refreshAllAccountTokensOnPanelOpen();
  assert.deepEqual({ ...accepted }, { ok: true, accepted: true, alreadyRunning: false, total: 1 });
  await waitUntil(() => one.logs.some((line) => line.includes('total=1')));
  assert.deepEqual(events, ['start:only', 'end:only']);
  assert.deepEqual(sleeps, []);

  let zeroRefreshes = 0;
  const zero = loadThrottleHarness(
    [],
    async () => { zeroRefreshes += 1; return { refreshed: true }; },
    async (ms) => { sleeps.push(ms); }
  );
  const empty = await zero.refreshAllAccountTokensOnPanelOpen();
  assert.deepEqual({ ...empty }, { ok: true, accepted: true, alreadyRunning: false, total: 0 });
  await waitUntil(() => zero.logs.some((line) => line.includes('total=0')));
  assert.equal(zeroRefreshes, 0);
  assert.deepEqual(sleeps, []);
});
