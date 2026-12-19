'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const automation = require('../scripts/automation');
const { createTaskState } = require('../scripts/automation-runtime');

const presetPath = path.join(__dirname, '../scripts/builtin/automations/daily-account-checkin.json');
const preset = () => JSON.parse(fs.readFileSync(presetPath, 'utf8'));
const localTime = (hour, minute = 0) => new Date(2026, 11, 20, hour, minute, 0, 0).getTime();

function harness(accounts, options = {}) {
  const stateData = {};
  const state = createTaskState('daily-account-checkin', () => stateData, () => {});
  const checkins = [];
  const sleeps = [];
  const statusCalls = [];
  const run = (now, overrides = {}) => automation.executeTask(preset(), {
    now,
    sleep: async (ms) => sleeps.push(ms),
    random: () => 0.5,
    listAccounts: async () => accounts,
    accountStatus: async (account) => {
      statusCalls.push(account.uid);
      return { uid: account.uid, checkin: { today: options.done ? options.done(account.uid) : false } };
    },
    accountCheckin: async (account) => {
      checkins.push(account.uid);
      return options.checkin(account.uid, checkins.filter((uid) => uid === account.uid).length);
    },
    getState: state.get,
    setState: state.set,
    ...overrides,
  });
  return { run, state, checkins, sleeps, statusCalls };
}

test('check-in preset validates with 5-minute schedule and 07:00 gate', () => {
  const task = automation.validateTask(preset());
  assert.equal(task.revision, 2);
  assert.deepEqual(task.schedule, { type: 'interval', minutes: 5 });
  assert.equal(task.upgradeSchedule, true);
  assert.ok(task.upgradeFromContentHashes.includes('2dda13af4817c8783ca8cf7e7796ad42e48679f967bb9f30149a381664dec192'));
});

test('check-in does nothing before 07:00 local time', async () => {
  const h = harness([{ uid: 'a' }, { uid: 'b' }], { checkin: () => ({ ok: true }) });
  await h.run(localTime(6, 59));
  assert.deepEqual(h.checkins, []);
  assert.deepEqual(h.sleeps, []);
  assert.deepEqual(h.statusCalls, []);
});

test('after 07:00 pending accounts sign serially after 15-60s random waits and done accounts skip', async () => {
  const h = harness([{ uid: 'a' }, { uid: 'b' }, { uid: 'c' }], {
    done: (uid) => uid === 'b',
    checkin: () => ({ ok: true }),
  });
  await h.run(localTime(7, 0));
  assert.deepEqual(h.checkins, ['a', 'c']);
  assert.deepEqual(h.sleeps, [37500, 37500]);
  assert.deepEqual(h.statusCalls, ['a', 'b', 'c']);
});

test('failed account waits 30-90 minutes before retry and stops after success', async () => {
  let succeeded = false;
  let attempts = 0;
  const start = localTime(7, 0);
  const h = harness([{ uid: 'a' }], {
    done: () => succeeded,
    checkin: () => {
      attempts++;
      if (attempts === 1) return { ok: false, code: 500, message: 'fail' };
      succeeded = true;
      return { ok: true };
    },
  });
  await h.run(start, { random: () => 0.5 });
  assert.deepEqual(h.checkins, ['a']);
  assert.deepEqual(h.sleeps, [37500]);
  assert.equal(await h.state.get('account', 'a', 'checkinRetryDate'), '2026-12-20');
  assert.equal(await h.state.get('account', 'a', 'checkinRetryAt'), start + 3600000);

  await h.run(start + 600000);
  assert.deepEqual(h.checkins, ['a']);
  assert.deepEqual(h.sleeps, [37500]);

  await h.run(start + 3600000);
  assert.deepEqual(h.checkins, ['a', 'a']);
  assert.deepEqual(h.sleeps, [37500, 37500]);
  assert.equal(await h.state.get('account', 'a', 'checkinRetryDate'), '');
  assert.equal(await h.state.get('account', 'a', 'checkinRetryAt'), 0);

  await h.run(start + 7200000);
  assert.deepEqual(h.checkins, ['a', 'a']);
});

test('previous-day retry state does not block next day check-in', async () => {
  const h = harness([{ uid: 'a' }], { checkin: () => ({ ok: true }) });
  await h.state.set('account', 'a', 'checkinRetryDate', '2026-12-19');
  await h.state.set('account', 'a', 'checkinRetryAt', localTime(23, 59) + 86400000);
  await h.run(localTime(7, 0));
  assert.deepEqual(h.checkins, ['a']);
  assert.deepEqual(h.sleeps, [37500]);
});

test('random integer, local hour and templated delay operations', async () => {
  const base = { schemaVersion: 2, id: 'ops', name: 'ops', trigger: { type: 'manual' }, schedule: { type: 'manual' } };
  const task = (steps) => automation.validateTask({ ...base, steps });
  assert.equal((await automation.executeTask(task([{ op: 'value.random', min: 10, max: 20 }]), { random: () => 0 })).result, 10);
  assert.equal((await automation.executeTask(task([{ op: 'value.random', min: 10, max: 20 }]), { random: () => 0.999999 })).result, 20);
  assert.throws(() => task([{ op: 'value.random', min: 5, max: 1 }]), /随机整数范围无效/);
  assert.equal((await automation.executeTask(task([{ op: 'time.now', format: 'localHour' }]), { now: localTime(7) })).result, 7);
  const sleeps = [];
  const delayTask = automation.validateTask({ ...base, variables: { d: 123 }, steps: [{ op: 'logic.delay', ms: '{{vars.d}}' }] });
  await automation.executeTask(delayTask, { sleep: async (ms) => sleeps.push(ms) });
  assert.deepEqual(sleeps, [123]);
});

test('check-in random wait bounds and serial order: each account waits 15-60s before signing', async () => {
  for (const [value, expected] of [[0, 15000], [0.999999, 60000]]) {
    const h = harness([{ uid: 'a' }, { uid: 'b' }], { checkin: () => ({ ok: true }) });
    await h.run(localTime(7, 0), { random: () => value });
    assert.deepEqual(h.sleeps, [expected, expected]);
    assert.deepEqual(h.checkins, ['a', 'b']);
  }
  const events = [];
  const h = harness([{ uid: 'a' }, { uid: 'b' }], { checkin: () => ({ ok: true }) });
  await h.run(localTime(7, 0), {
    sleep: async (ms) => events.push('sleep:' + ms),
    accountCheckin: async (account) => { events.push('checkin:' + account.uid); return { ok: true }; },
  });
  assert.deepEqual(events, ['sleep:37500', 'checkin:a', 'sleep:37500', 'checkin:b']);
});

test('check-in retry delay is random 30-90 minutes and tracked per account', async () => {
  const start = localTime(7, 0);
  const h = harness([{ uid: 'a' }, { uid: 'b' }], {
    done: () => false,
    checkin: (uid, attempt) => (attempt === 1 ? { ok: false, code: 500 } : { ok: true }),
  });
  const sequence = [0, 0, 1, 1];
  let index = 0;
  await h.run(start, { random: () => sequence[index++] });
  assert.deepEqual(h.sleeps, [15000, 60000]);
  assert.equal(await h.state.get('account', 'a', 'checkinRetryAt'), start + 1800000);
  assert.equal(await h.state.get('account', 'b', 'checkinRetryAt'), start + 5400000);

  await h.run(start + 1800000, { random: () => 0 });
  assert.deepEqual(h.checkins, ['a', 'b', 'a']);
  assert.deepEqual(h.sleeps, [15000, 60000, 15000]);
  assert.equal(await h.state.get('account', 'a', 'checkinRetryDate'), '');
  assert.equal(await h.state.get('account', 'b', 'checkinRetryAt'), start + 5400000);
});

test('check-in exception records retry and continues to the next account', async () => {
  const h = harness([{ uid: 'a' }, { uid: 'b' }], {
    done: () => false,
    checkin: (uid) => {
      if (uid === 'a') throw new Error('network');
      return { ok: true };
    },
  });
  await h.run(localTime(7, 0));
  assert.deepEqual(h.checkins, ['a', 'b']);
  assert.deepEqual(h.sleeps, [37500, 37500]);
  assert.equal(await h.state.get('account', 'a', 'checkinRetryDate'), '2026-12-20');
  assert.equal(await h.state.get('account', 'a', 'checkinRetryAt'), localTime(7, 0) + 3600000);
  assert.equal(await h.state.get('account', 'b', 'checkinRetryDate'), '');
});

test('check-in status lookup failure is skipped without blocking later accounts', async () => {
  const h = harness([{ uid: 'a' }, { uid: 'b' }], {
    done: () => false,
    checkin: () => ({ ok: true }),
  });
  await h.run(localTime(7, 0), {
    accountStatus: async (account) => {
      if (account.uid === 'a') throw new Error('backup missing');
      return { uid: account.uid, checkin: { today: false } };
    },
  });
  assert.deepEqual(h.checkins, ['b']);
  assert.deepEqual(h.sleeps, [37500]);
});

test('check-in 23:59 still runs and done account ignores stale retry timer', async () => {
  const h = harness([{ uid: 'a' }], { done: () => true, checkin: () => ({ ok: true }) });
  await h.state.set('account', 'a', 'checkinRetryDate', '2026-12-20');
  await h.state.set('account', 'a', 'checkinRetryAt', localTime(23, 59) + 3600000);
  await h.run(localTime(23, 59));
  assert.deepEqual(h.checkins, []);
  assert.deepEqual(h.sleeps, []);

  const late = harness([{ uid: 'a' }], { done: () => false, checkin: () => ({ ok: true }) });
  await late.run(localTime(23, 59));
  assert.deepEqual(late.checkins, ['a']);
  assert.deepEqual(late.sleeps, [37500]);
});

test('check-in ops validate protocol, range and delay clamping', async () => {
  const base = { schemaVersion: 2, id: 'ops', name: 'ops', trigger: { type: 'manual' }, schedule: { type: 'manual' } };
  const task = (steps, extra = {}) => automation.validateTask({ ...base, ...extra, steps });
  assert.throws(() => automation.validateTask({ ...base, schemaVersion: 1, steps: [{ op: 'value.random', min: 1, max: 2 }] }), /需要自动化协议 V2/);
  assert.throws(() => task([{ op: 'value.random', min: 1.5, max: 2 }]), /随机整数范围无效/);
  assert.throws(() => task([{ op: 'value.random', min: 0, max: 1000000001 }]), /随机整数范围无效/);
  assert.throws(() => task([{ op: 'time.now', format: 'localMinute' }]), /不支持的时间格式/);
  const fixed = (random) => automation.executeTask(task([{ op: 'value.random', min: 7, max: 7 }]), { random });
  assert.equal((await fixed(() => 0)).result, 7);
  assert.equal((await fixed(() => -1)).result, 7);
  assert.equal((await fixed(() => 2)).result, 7);

  const wait = async (ms) => {
    const sleeps = [];
    await automation.executeTask(task([{ op: 'logic.delay', ms }]), { sleep: async (value) => sleeps.push(value) });
    return sleeps[0];
  };
  assert.equal(await wait('{{vars.missing}}'), 0);
  assert.equal(await wait(-500), 0);
  assert.equal(await wait(999999), 300000);
  assert.equal((await automation.executeTask(task([{ op: 'time.now', format: 'localHour' }]), { now: localTime(0) })).result, 0);
});

test('revisioned check-in preset upgrades existing task and applies 5-minute schedule', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-checkin-upgrade-'));
  const oldTask = {
    schemaVersion: 1,
    id: 'daily-account-checkin',
    name: '循环账号静默签到',
    description: '使用各账号 token 签到，不切换当前账号；跳过今日已签到账号。每小时、客户端加载和打开面板时检查。',
    enabled: false,
    trigger: { type: 'clientLoaded', types: ['clientLoaded', 'panelOpened'], oncePerNavigation: true },
    schedule: { type: 'interval', minutes: 60 },
    variables: {},
    steps: [{
      op: 'account.forEach',
      accounts: 'all',
      switch: false,
      steps: [{
        op: 'logic.catch',
        steps: [
          { op: 'account.checkin', saveAs: 'checkin' },
          { op: 'logic.if', condition: { left: '{{vars.checkin.skipped}}', operator: 'falsy' }, then: [{ op: 'logic.delay', ms: 250 }] },
          { op: 'logic.assert', condition: { left: '{{vars.checkin.ok}}', operator: 'truthy' }, message: '该账号签到未成功，请检查登录状态或签到活动' },
        ],
        onError: [],
      }],
    }],
    onSuccess: [],
    onFailure: [],
  };
  try {
    const oldFile = path.join(dir, 'old.json');
    fs.writeFileSync(oldFile, JSON.stringify(oldTask));
    assert.equal(automation.installBuiltinTask(dir, oldFile).status, 'installed');
    const installed = automation.readAutomations(dir);
    installed[0].enabled = true;
    automation.writeAutomations(dir, installed);
    const result = automation.installBuiltinTask(dir, presetPath);
    const upgraded = automation.readAutomations(dir)[0];
    assert.equal(result.status, 'upgraded');
    assert.equal(upgraded.revision, 2);
    assert.equal(upgraded.enabled, true);
    assert.deepEqual(upgraded.schedule, { type: 'interval', minutes: 5 });
    assert.equal(upgraded.steps[0].op, 'time.now');
    assert.equal(upgraded.steps[0].format, 'localHour');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
