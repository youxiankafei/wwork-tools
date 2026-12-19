'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  AUTO_COPY_WINDOW_MS,
  autoCopyRuleHit,
  isAutoCopySessionRecent,
  filterAutoCopyCandidates,
} = require('../scripts/lib.js');

const NOW = 1760000000000;
const CUTOFF = NOW - AUTO_COPY_WINDOW_MS;
const HOUR = 3600 * 1000;
const ALL_RULES = { allSessions: true, sessionIds: [], workspaces: [] };

const session = (id, extra) => Object.assign({ id, cwd: '/work/' + id }, extra || {});

test('窗口常量是滚动 24 小时', () => {
  assert.equal(AUTO_COPY_WINDOW_MS, 24 * 60 * 60 * 1000);
});

test('窗口内创建的会话入选', () => {
  const rows = [session('fresh', { created_at: NOW - 2 * HOUR })];
  const out = filterAutoCopyCandidates(ALL_RULES, rows, { cutoff: CUTOFF });
  assert.deepEqual(out.map((row) => row.id), ['fresh']);
});

test('昨天创建但一小时内有过活动的会话入选', () => {
  const rows = [session('old-but-active', {
    created_at: NOW - 30 * HOUR,
    updated_at: NOW - 30 * HOUR,
    last_activity_at: NOW - HOUR,
  })];
  const out = filterAutoCopyCandidates(ALL_RULES, rows, { cutoff: CUTOFF });
  assert.deepEqual(out.map((row) => row.id), ['old-but-active']);
});

test('超窗口且没有映射的会话被剔除', () => {
  const rows = [session('stale', { created_at: NOW - 30 * 24 * HOUR, updated_at: NOW - 30 * 24 * HOUR })];
  const out = filterAutoCopyCandidates(ALL_RULES, rows, { cutoff: CUTOFF, hasTarget: () => false });
  assert.deepEqual(out, []);
});

test('超窗口但已建立目标映射的旧会话保留（继续增量同步）', () => {
  const rows = [
    session('mapped', { created_at: NOW - 30 * 24 * HOUR }),
    session('unmapped', { created_at: NOW - 30 * 24 * HOUR }),
  ];
  const out = filterAutoCopyCandidates(ALL_RULES, rows, {
    cutoff: CUTOFF,
    hasTarget: (row) => row.id === 'mapped',
  });
  assert.deepEqual(out.map((row) => row.id), ['mapped']);
});

test('显式标记的单条会话与工作区不受窗口限制', () => {
  const rules = { allSessions: false, sessionIds: ['pinned'], workspaces: ['/work/ws'] };
  const rows = [
    session('pinned', { cwd: '/work/pinned', created_at: NOW - 30 * 24 * HOUR }),
    session('ws', { cwd: '/work/ws', created_at: NOW - 30 * 24 * HOUR }),
    session('other', { cwd: '/work/other', created_at: NOW - 30 * 24 * HOUR }),
  ];
  const out = filterAutoCopyCandidates(rules, rows, { cutoff: CUTOFF });
  assert.deepEqual(out.map((row) => row.id), ['pinned', 'ws']);
});

test('三个时间字段缺失或为 0 的会话不入选', () => {
  const rows = [
    session('empty', {}),
    session('zero', { created_at: 0, updated_at: 0, last_activity_at: 0 }),
    session('null', { created_at: null, updated_at: null, last_activity_at: null }),
  ];
  assert.equal(isAutoCopySessionRecent(rows[0], CUTOFF), false);
  const out = filterAutoCopyCandidates(ALL_RULES, rows, { cutoff: CUTOFF });
  assert.deepEqual(out, []);
});

test('命中来源区分显式与全选', () => {
  assert.equal(autoCopyRuleHit(ALL_RULES, session('x')), 'all');
  assert.equal(autoCopyRuleHit({ allSessions: false, sessionIds: ['x'], workspaces: [] }, session('x')), 'explicit');
  assert.equal(autoCopyRuleHit({ allSessions: false, sessionIds: [], workspaces: ['/work/x'] }, session('x')), 'explicit');
  assert.equal(autoCopyRuleHit({ allSessions: false, sessionIds: [], workspaces: [] }, session('x')), null);
});
