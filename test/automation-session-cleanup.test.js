'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { executeTask, validateTask, taskMatchesEvent, installBuiltinTask, readAutomations, AGENT_EXAMPLES, SUPPORTED_OPS } = require('../scripts/automation');

const presetPath = path.join(__dirname, '..', 'scripts', 'builtin', 'automations', 'cleanup-old-sessions.json');
const preset = () => JSON.parse(fs.readFileSync(presetPath, 'utf8'));

test('session.cleanup rejects missing or out-of-range parameters', () => {
  const task = (step) => ({ schemaVersion: 3, id: 'cleanup-check', steps: [step] });
  assert.equal(SUPPORTED_OPS.has('session.cleanup'), true);
  assert.doesNotThrow(() => validateTask(task({ op: 'session.cleanup', olderThanDays: 10 })));
  assert.throws(() => validateTask(task({ op: 'session.cleanup' })), /清理天数/);
  assert.throws(() => validateTask(task({ op: 'session.cleanup', olderThanDays: 0 })), /清理天数/);
  assert.throws(() => validateTask(task({ op: 'session.cleanup', olderThanDays: 10.5 })), /清理天数/);
  assert.throws(() => validateTask(task({ op: 'session.cleanup', olderThanDays: 3651 })), /清理天数/);
  assert.throws(() => validateTask(task({ op: 'session.cleanup', olderThanDays: 10, limit: 0 })), /单次清理数量/);
  assert.throws(() => validateTask(task({ op: 'session.cleanup', olderThanDays: 10, limit: 501 })), /单次清理数量/);
  for (const key of ['scope', 'ids', 'accountUid']) {
    assert.throws(() => validateTask(task({ op: 'session.cleanup', olderThanDays: 10, [key]: 'x' })), /scope、ids 或 accountUid/);
  }
});

test('executeTask calls the injected cleanup capability and stores the result', async () => {
  const calls = [];
  const result = await executeTask({
    schemaVersion: 3, id: 'cleanup-run',
    steps: [{ op: 'session.cleanup', olderThanDays: 10, limit: 150, saveAs: 'cleanup' }],
  }, {
    sessionCleanup: async (detail) => {
      calls.push(detail);
      return { ok: true, deleted: 3, skipped: 1, failed: 0, scanned: 4, cutoff: 1, olderThanDays: 10 };
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].olderThanDays, 10);
  assert.equal(calls[0].limit, 150);
  assert.equal(typeof calls[0].isCancelled, 'function');
  assert.deepEqual(result.context.vars.cleanup, { ok: true, deleted: 3, skipped: 1, failed: 0, scanned: 4, cutoff: 1, olderThanDays: 10 });
});

test('executeTask fails loudly when the cleanup capability is absent', async () => {
  await assert.rejects(
    () => executeTask({ schemaVersion: 3, id: 'cleanup-missing', steps: [{ op: 'session.cleanup', olderThanDays: 10 }] }, {}),
    /清理能力不可用/
  );
});

test('shipped preset is disabled, runs daily at 00:00 and is guarded by a conditional toast', () => {
  const task = validateTask(preset());
  assert.equal(task.id, 'cleanup-old-sessions');
  assert.equal(task.enabled, false);
  assert.equal(task.revision, 5);
  assert.deepEqual(task.schedule, { type: 'daily', time: '00:00' });
  assert.equal(task.trigger.type, 'manual');
  assert.equal(taskMatchesEvent({ ...task, enabled: true }, 'pageReady', { source: 'account-switch' }), false, 'daily task must not run on account switch');

  const catchStep = task.steps.find((step) => step.op === 'logic.catch');
  assert.ok(catchStep, 'cleanup must be wrapped so failures only log');
  const cleanup = catchStep.steps.find((step) => step.op === 'session.cleanup');
  assert.equal(cleanup.olderThanDays, 10);
  assert.equal(cleanup.limit, 200);
  const guard = catchStep.steps.find((step) => step.op === 'logic.if');
  assert.equal(guard.condition.operator, 'gt');
  assert.equal(guard.condition.right, 0);
  assert.ok(catchStep.onError.some((step) => step.op === 'log.write'));
});

test('builtin install keeps the task disabled and never overwrites the user enable flag', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-cleanup-'));
  try {
    const first = installBuiltinTask(dir, presetPath, {});
    assert.equal(first.status, 'installed');
    let tasks = readAutomations(dir);
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].enabled, false);

    // 用户手工启用并改触发：升级内置版本时不得把这些字段改回去。
    tasks[0].enabled = true;
    tasks[0].trigger = { type: 'accountSwitched', types: ['accountSwitched'], oncePerNavigation: true, restartOnNavigation: true };
    fs.writeFileSync(path.join(dir, 'automations.json'), JSON.stringify(tasks, null, 2) + '\n');

    const upgradedPath = path.join(dir, 'cleanup-rev2.json');
    fs.writeFileSync(upgradedPath, JSON.stringify({ ...preset(), revision: 6 }, null, 2));
    const second = installBuiltinTask(dir, upgradedPath, {});
    assert.equal(second.status, 'upgraded');
    tasks = readAutomations(dir);
    assert.equal(tasks[0].enabled, true);
    assert.equal(tasks[0].trigger.restartOnNavigation, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a stale marker hash does not block an upgrade, an edited task still does', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-cleanup-stale-'));
  try {
    const rev4 = { ...preset(), revision: 4, description: preset().description.replace('10 天', '5 天') };
    rev4.steps = JSON.parse(JSON.stringify(preset().steps));
    rev4.steps[0].steps[0].olderThanDays = 5;
    const rev4Path = path.join(dir, 'rev4.json');
    fs.writeFileSync(rev4Path, JSON.stringify(rev4, null, 2));
    assert.equal(installBuiltinTask(dir, rev4Path, {}).status, 'installed');

    const markerFile = path.join(dir, 'automation-builtins.json');
    const stale = () => fs.writeFileSync(markerFile, JSON.stringify({
      'cleanup-old-sessions': { managed: true, revision: 4, contentHash: 'stale-hash-from-older-build' },
    }) + '\n');

    stale();
    const upgraded = installBuiltinTask(dir, presetPath, {});
    assert.equal(upgraded.status, 'upgraded');
    let task = readAutomations(dir)[0];
    assert.equal(task.steps[0].steps[0].olderThanDays, 10);
    assert.notEqual(JSON.parse(fs.readFileSync(markerFile, 'utf8'))['cleanup-old-sessions'].contentHash, 'stale-hash-from-older-build');

    const edited = readAutomations(dir);
    edited[0].steps[0].steps[0].olderThanDays = 30;
    fs.writeFileSync(path.join(dir, 'automations.json'), JSON.stringify(edited, null, 2) + '\n');
    stale();
    assert.equal(installBuiltinTask(dir, presetPath, {}).status, 'skipped');
    task = readAutomations(dir)[0];
    assert.equal(task.steps[0].steps[0].olderThanDays, 30);
    assert.equal(JSON.parse(fs.readFileSync(markerFile, 'utf8'))['cleanup-old-sessions'].managed, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an example card exists for the cleanup task', () => {
  const example = AGENT_EXAMPLES.find((item) => item.id === 'cleanup-old-sessions');
  assert.ok(example, 'cleanup example card is required');
  for (const key of ['titleZh', 'descriptionZh', 'promptZh']) {
    assert.equal(typeof example[key], 'string');
    assert.ok(example[key].trim().length > 0, key + ' must not be empty');
  }
  assert.ok(example.promptZh.length <= 6000);
  assert.match(example.promptZh, /10 天/);
  assert.match(example.promptZh, /默认停用/);
});
