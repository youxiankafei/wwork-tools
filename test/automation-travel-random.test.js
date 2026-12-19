'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const automation = require('../scripts/automation');
const { createTaskState } = require('../scripts/automation-runtime');

const travelPath = path.join(__dirname, '../scripts/builtin/automations/buddy-travel.json');
const travel = () => JSON.parse(fs.readFileSync(travelPath, 'utf8'));

test('buddy travel preset waits 15-60s per active account and skips settled accounts', async () => {
  const task = automation.validateTask(travel());
  assert.equal(task.revision, 2);
  assert.ok(task.upgradeFromContentHashes.includes('e330c49b5221fdd8b0390d8d85820d3ae6e9d382aa45afa2039863fcd4785223'));
  assert.deepEqual(task.schedule, { type: 'interval', minutes: 10 });
  const stateData = {};
  const state = createTaskState('daily-growth-and-buddy', () => stateData, () => {});
  await state.set('account', 'a', 'catSettledDay', '2026-12-20');
  const sleeps = [];
  const travelRequests = [];
  await automation.executeTask(task, {
    now: new Date(2026, 11, 20, 8, 0, 0, 0).getTime(),
    sleep: async (ms) => sleeps.push(ms),
    random: () => 0.5,
    listAccounts: async () => [{ uid: 'a' }, { uid: 'b' }, { uid: 'c' }],
    httpRequest: async (req, account) => {
      if (req.url.includes('/travel/')) travelRequests.push(account.uid);
      if (req.url.endsWith('/buddy/info')) return { ok: true, status: 200, json: { code: 0, data: { buddy: { instance_id: 1 } } } };
      if (req.url.includes('/travel/status')) return { ok: true, status: 200, json: { code: 0, data: { state: 'idle', daily_limit_reached: true } } };
      return { ok: true, status: 200, json: { code: 0, data: {} } };
    },
    getState: state.get,
    setState: state.set,
  });
  assert.deepEqual(sleeps, [37500, 37500]);
  assert.deepEqual(travelRequests, ['b', 'c']);
  assert.equal(await state.get('account', 'b', 'catSettledDay'), '2026-12-20');
});

function defaultTravelResponse(req) {
  if (req.url.endsWith('/buddy/info')) return { ok: true, status: 200, json: { code: 0, data: { buddy: { instance_id: 1 } } } };
  if (req.url.includes('/travel/status')) return { ok: true, status: 200, json: { code: 0, data: { state: 'idle', daily_limit_reached: true } } };
  return { ok: true, status: 200, json: { code: 0, data: {} } };
}

function travelHarness(accounts, options = {}) {
  const stateData = {};
  const state = createTaskState('daily-growth-and-buddy', () => stateData, () => {});
  const sleeps = [];
  const travelRequests = [];
  const run = (now, overrides = {}) => automation.executeTask(automation.validateTask(travel()), {
    now,
    sleep: async (ms) => sleeps.push(ms),
    random: options.random || (() => 0.5),
    listAccounts: async () => accounts,
    httpRequest: async (req, account) => {
      if (req.url.includes('/travel/')) travelRequests.push(account.uid + ':' + req.method + ' ' + req.url.split('/activity/growth/buddy')[1]);
      return options.http ? options.http(req, account) : defaultTravelResponse(req);
    },
    getState: state.get,
    setState: state.set,
    ...overrides,
  });
  return { run, state, sleeps, travelRequests };
}

test('buddy travel random wait bounds and serial order per active account', async () => {
  for (const [value, expected] of [[0, 15000], [0.999999, 60000]]) {
    const h = travelHarness([{ uid: 'a' }, { uid: 'b' }], { random: () => value });
    await h.run(new Date(2026, 11, 20, 8, 0, 0, 0).getTime());
    assert.deepEqual(h.sleeps, [expected, expected]);
    assert.deepEqual(h.travelRequests, ['a:GET /travel/status', 'b:GET /travel/status']);
  }
  const events = [];
  const h = travelHarness([{ uid: 'a' }, { uid: 'b' }]);
  await h.run(new Date(2026, 11, 20, 8, 0, 0, 0).getTime(), {
    sleep: async (ms) => events.push('sleep:' + ms),
    httpRequest: async (req, account) => {
      if (req.url.includes('/travel/')) events.push('travel:' + account.uid);
      return defaultTravelResponse(req);
    },
  });
  assert.deepEqual(events, ['sleep:37500', 'travel:a', 'sleep:37500', 'travel:b']);
});

test('buddy travel settled account skips wait and travel requests on later same-day runs', async () => {
  const h = travelHarness([{ uid: 'a' }]);
  await h.run(new Date(2026, 11, 20, 8, 0, 0, 0).getTime());
  assert.deepEqual(h.sleeps, [37500]);
  assert.equal(h.travelRequests.length, 1);
  assert.equal(await h.state.get('account', 'a', 'catSettledDay'), '2026-12-20');

  await h.run(new Date(2026, 11, 20, 8, 10, 0, 0).getTime());
  assert.deepEqual(h.sleeps, [37500]);
  assert.equal(h.travelRequests.length, 1);
});

test('buddy travel arrived state claims reward before settling for the day', async () => {
  let statusCalls = 0;
  const h = travelHarness([{ uid: 'a' }], {
    http: (req) => {
      if (req.url.includes('/travel/status')) {
        statusCalls++;
        return { ok: true, status: 200, json: { code: 0, data: { state: statusCalls === 1 ? 'arrived' : 'idle', daily_limit_reached: true } } };
      }
      if (req.url.includes('/travel/claim')) return { ok: true, status: 200, json: { code: 0, data: {} } };
      return defaultTravelResponse(req);
    },
  });
  await h.run(new Date(2026, 11, 20, 8, 0, 0, 0).getTime());
  assert.equal(statusCalls, 2);
  assert.deepEqual(h.sleeps, [37500]);
  assert.deepEqual(h.travelRequests, ['a:GET /travel/status', 'a:POST /travel/claim', 'a:GET /travel/status']);
  assert.equal(await h.state.get('account', 'a', 'catSettledDay'), '2026-12-20');
});

test('buddy travel idle account departs with the first available location', async () => {
  const h = travelHarness([{ uid: 'a' }], {
    http: (req) => {
      if (req.url.includes('/travel/status')) return { ok: true, status: 200, json: { code: 0, data: { state: 'idle', daily_limit_reached: false } } };
      if (req.url.includes('/travel/config')) return { ok: true, status: 200, json: { code: 0, data: { locations: [{ id: 'loc-1' }] } } };
      if (req.url.includes('/travel/depart')) return { ok: true, status: 200, json: { code: 0, data: {} } };
      return defaultTravelResponse(req);
    },
  });
  await h.run(new Date(2026, 11, 20, 8, 0, 0, 0).getTime());
  assert.deepEqual(h.sleeps, [37500]);
  assert.deepEqual(h.travelRequests, [
    'a:GET /travel/status',
    'a:GET /travel/config',
    'a:POST /travel/depart',
  ]);
  assert.equal(await h.state.get('account', 'a', 'catSettledDay'), undefined);
});

test('buddy travel failure on one account continues to the next and rejects at the end', async () => {
  const h = travelHarness([{ uid: 'a' }, { uid: 'b' }], {
    http: (req, account) => {
      if (account.uid === 'a' && req.url.includes('/travel/status')) return { ok: true, status: 200, json: { code: 500, data: {} } };
      return defaultTravelResponse(req);
    },
  });
  await assert.rejects(() => h.run(new Date(2026, 11, 20, 8, 0, 0, 0).getTime()), /部分账号 Buddy 操作失败/);
  assert.deepEqual(h.sleeps, [37500, 37500]);
  assert.deepEqual(h.travelRequests, ['a:GET /travel/status', 'b:GET /travel/status']);
  assert.equal(await h.state.get('account', 'b', 'catSettledDay'), '2026-12-20');
});

test('buddy travel accounts without a buddy skip wait and travel requests', async () => {
  const h = travelHarness([{ uid: 'a' }], {
    http: (req) => {
      if (req.url.endsWith('/buddy/info')) return { ok: true, status: 200, json: { code: 0, data: { buddy: null } } };
      if (req.url.endsWith('/buddy/list')) return { ok: true, status: 200, json: { code: 0, data: { buddies: [] } } };
      return defaultTravelResponse(req);
    },
  });
  await h.run(new Date(2026, 11, 20, 8, 0, 0, 0).getTime());
  assert.deepEqual(h.sleeps, []);
  assert.deepEqual(h.travelRequests, []);
});

test('revisioned buddy travel preset upgrades existing task without changing schedule', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-travel-upgrade-'));
  try {
    const old = travel();
    delete old.revision;
    delete old.upgradeFromContentHashes;
    const strip = (node) => {
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) {
          const step = node[i];
          if (step && (step.op === 'value.random' && step.saveAs === 'travelDelayMs' || step.op === 'logic.delay' && step.ms === '{{vars.travelDelayMs}}')) node.splice(i, 1);
          else strip(step);
        }
        return;
      }
      if (node && typeof node === 'object') Object.values(node).forEach(strip);
    };
    strip(old);
    const oldFile = path.join(dir, 'old.json');
    fs.writeFileSync(oldFile, JSON.stringify(old));
    assert.equal(automation.installBuiltinTask(dir, oldFile).status, 'installed');
    const installed = automation.readAutomations(dir);
    installed[0].enabled = true;
    automation.writeAutomations(dir, installed);
    const result = automation.installBuiltinTask(dir, travelPath);
    const upgraded = automation.readAutomations(dir)[0];
    assert.equal(result.status, 'upgraded');
    assert.equal(upgraded.revision, 2);
    assert.equal(upgraded.enabled, true);
    assert.deepEqual(upgraded.schedule, { type: 'interval', minutes: 10 });
    assert.match(JSON.stringify(upgraded.steps), /travelDelayMs/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
