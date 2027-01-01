'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { configure, createStartupGate, reset, runGated } = require('../scripts/startup-gate.js');

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

test('waits for the probe before running gated requests', async () => {
  let attempts = 0;
  const gate = createStartupGate({
    probeUrl: 'https://api.test/',
    probeIntervalMs: 1,
    probeTimeoutMs: 200,
    graceMs: 0,
    fetchImpl: async () => {
      attempts += 1;
      if (attempts < 3) throw new Error('network down');
      return { ok: true, status: 200 };
    },
  });
  let ran = false;
  await gate.run(async () => { ran = true; });
  assert.equal(ran, true);
  assert.equal(attempts, 3);
  assert.ok(gate.state().readyAt > 0);
});

test('falls back after the probe timeout instead of blocking forever', async () => {
  const gate = createStartupGate({
    probeUrl: 'https://api.test/',
    probeIntervalMs: 5,
    probeTimeoutMs: 30,
    graceMs: 0,
    fetchImpl: async () => { throw new Error('offline'); },
  });
  const startedAt = Date.now();
  let ran = false;
  await gate.run(async () => { ran = true; });
  assert.equal(ran, true);
  assert.ok(Date.now() - startedAt >= 20);
});

test('runs immediately when no probe url is configured', async () => {
  const gate = createStartupGate({ graceMs: 60000 });
  assert.equal(await gate.run(async () => 42), 42);
  assert.equal(gate.state().startup, true);
});

test('caps concurrency at 3 during the startup phase', async () => {
  const gate = createStartupGate({
    probeUrl: 'https://api.test/',
    graceMs: 60000,
    fetchImpl: async () => ({ ok: true, status: 200 }),
  });
  await gate.ensureReady();
  let running = 0;
  let peak = 0;
  const releases = [];
  const tasks = [];
  for (let index = 0; index < 6; index++) {
    tasks.push(gate.run(() => new Promise((resolve) => {
      running += 1;
      peak = Math.max(peak, running);
      releases.push(() => { running -= 1; resolve(); });
    })));
  }
  await tick();
  assert.equal(running, 3);
  while (tasks.length) {
    while (releases.length) releases.shift()();
    await tick();
    if (releases.length === 0 && running === 0) break;
    const settles = await Promise.race([Promise.all(tasks).then(() => 'done'), tick().then(() => 'tick')]);
    if (settles === 'done') break;
  }
  await Promise.all(tasks);
  assert.equal(peak, 3);
});

test('drops the concurrency cap once the startup phase is over', async () => {
  const gate = createStartupGate({
    probeUrl: 'https://api.test/',
    graceMs: 1,
    fetchImpl: async () => ({ ok: true, status: 200 }),
  });
  await gate.ensureReady();
  await tick(5);
  assert.equal(gate.inStartupPhase(), false);
  let running = 0;
  let peak = 0;
  const releases = [];
  const tasks = Array.from({ length: 5 }, () => gate.run(() => new Promise((resolve) => {
    running += 1;
    peak = Math.max(peak, running);
    releases.push(() => { running -= 1; resolve(); });
  })));
  await tick();
  assert.equal(running, 5);
  releases.splice(0).forEach((release) => release());
  await Promise.all(tasks);
  assert.equal(peak, 5);
});

test('shared runGated is a pass-through until configured', async () => {
  reset();
  assert.equal(await runGated(() => 'plain'), 'plain');
  configure({ probeUrl: '', graceMs: 0 });
  assert.equal(await runGated(async () => 'gated'), 'gated');
  reset();
});
