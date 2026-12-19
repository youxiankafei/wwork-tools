'use strict';

// 分组（spaces）自动修复：切号后补齐当前账号缺失的分组。
// 这些用例锁住三件容易被改坏的事：
//   1. 只在「活跃分组为 0」时插入，已有分组绝不重复插、绝不删；
//   2. device_id 必须取 ~/.workbuddy/device-id、deleted_at 必须是 -1（与 sessions 相反）；
//   3. 目录必须按规范化路径去重，并排除客户端的系统生成目录。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  createSpaceRepair,
  readConfig,
  writeConfig,
  readHostDeviceId,
  normalizeWorkdir,
  isSystemGeneratedWorkdir,
  CONFIG_FILE,
  MARK,
} = require('../scripts/space-repair');

const daemonSource = fs.readFileSync(path.join(__dirname, '../scripts/daemon.js'), 'utf8');
const macList = fs.readFileSync(path.join(__dirname, '../scripts/build-mac-dmg.sh'), 'utf8');

function tempHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbs-space-repair-'));
  return dir;
}

function harness(options = {}) {
  const inserted = [];
  const queries = [];
  const rows = options.rows || [];
  const active = options.active || 0;
  const instance = createSpaceRepair({
    query: async (sql, params) => {
      queries.push({ sql, params });
      if (options.queryError) throw new Error(options.queryError);
      if (/COUNT\(\*\) AS total/i.test(sql)) return [{ total: active }];
      // 该账号已有分组的路径（repair 用它算「缺哪些目录」）
      if (/coalesce\(primary_folder_path, create_folder_path\) AS p/i.test(sql)) return options.owned || [];
      if (/FROM\s+sessions/i.test(sql)) return rows;
      return [];
    },
    run: async (sql, params) => {
      if (options.runError) throw new Error(options.runError);
      inserted.push({ sql, params });
    },
    dataDir: options.dataDir === undefined ? '' : options.dataDir,
    homeDir: options.homeDir,
    deviceId: options.deviceId === undefined ? 'dev-fixed' : options.deviceId,
    now: () => 1700000000000,
    newId: (() => { let n = 0; return () => 'space-' + (++n); })(),
    log: () => {},
  });
  return { repair: instance.repair, inserted, queries };
}

function spaceInserts(inserted) {
  return inserted.filter(item => /INSERT INTO spaces/i.test(item.sql));
}

function folderInserts(inserted) {
  return inserted.filter(item => /INSERT OR IGNORE INTO space_folders/i.test(item.sql));
}

test('模块导出齐全，标记与配置文件名稳定', () => {
  assert.equal(typeof createSpaceRepair, 'function');
  assert.equal(typeof readConfig, 'function');
  assert.equal(typeof writeConfig, 'function');
  assert.equal(typeof readHostDeviceId, 'function');
  assert.equal(MARK, 'wbs-auto');
  assert.equal(CONFIG_FILE, 'space-repair.json');
});

test('路径规范化：斜杠统一、去尾部分隔符', () => {
  assert.equal(normalizeWorkdir('H:/MY/noval'), 'H:\\MY\\noval');
  assert.equal(normalizeWorkdir('H:\\MY\\noval\\'), 'H:\\MY\\noval');
  assert.equal(normalizeWorkdir('  H:/MY/a//  '), 'H:\\MY\\a');
  assert.equal(normalizeWorkdir(''), '');
});

test('系统生成目录识别只看最后一段（时间戳 / automation-*）', () => {
  assert.equal(isSystemGeneratedWorkdir('C:\\Users\\x\\WorkBuddy AI\\2026-11-17-17-56-03'), true);
  assert.equal(isSystemGeneratedWorkdir('C:\\Users\\x\\WorkBuddy AI\\automation-2026-09-07-22-51-46'), true);
  assert.equal(isSystemGeneratedWorkdir('C:\\Users\\x\\automation_tools'), true);
  // 真实项目目录不能误伤：名字里带 automation 但不在最后一段
  assert.equal(isSystemGeneratedWorkdir('H:\\MY\\automation-lib\\src'), false);
  assert.equal(isSystemGeneratedWorkdir('H:\\MY\\noval'), false);
  assert.equal(isSystemGeneratedWorkdir('H:\\MY\\2026-11-17'), false);
});

test('device-id 从 ~/.workbuddy 读取（不是数据根目录）', () => {
  const home = tempHome();
  try {
    assert.equal(readHostDeviceId(home), '', '文件不存在时应返回空串');
    fs.mkdirSync(path.join(home, '.workbuddy'), { recursive: true });
    fs.writeFileSync(path.join(home, '.workbuddy', 'device-id'), '  B1C5DEF9-AAAA  \n');
    assert.equal(readHostDeviceId(home), 'b1c5def9-aaaa', '应 trim 并转小写');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('配置默认开启，写盘后可关闭', () => {
  const dir = tempHome();
  try {
    assert.deepEqual(readConfig(dir), { enabled: true }, '缺文件时默认开启');
    assert.equal(writeConfig(dir, { enabled: false }), true);
    assert.deepEqual(readConfig(dir), { enabled: false });
    assert.deepEqual(readConfig(''), { enabled: true }, '没有数据目录时按默认值');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('已有分组时不再重复插入（幂等）', async () => {
  // 该账号已有 H:\MY\a 这个分组，会话也都归好了 → 不该插任何行
  const { repair, inserted } = harness({
    active: 7,
    owned: [{ p: 'H:\\MY\\a' }],
    rows: [],
  });
  const result = await repair('uid-1');
  assert.equal(result.created, 0, '已有分组不得重复插入');
  assert.equal(spaceInserts(inserted).length, 0, '不得插入任何 space 行');
  assert.equal(result.reason, 'up-to-date');
});

test('活跃分组为 0 时按目录补齐，device_id 与 deleted_at 必须正确', async () => {
  const { repair, inserted } = harness({
    active: 0,
    deviceId: 'b1c5def9-2f09-4a32-9972-3c769204efcc',
    rows: [
      { cwd: 'H:/MY/csharp/WSQLAssist', cnt: 68 },
      { cwd: 'H:/MY/noval', cnt: 62 },
    ],
  });
  const result = await repair('uid-1');
  assert.equal(result.ok, true);
  assert.equal(result.created, 2);

  const spaces = spaceInserts(inserted);
  assert.equal(spaces.length, 2);
  const params = spaces[0].params;
  assert.equal(params[1], 'uid-1', 'user_id 必须是当前账号');
  assert.equal(params[2], 'b1c5def9-2f09-4a32-9972-3c769204efcc', 'device_id 必须用宿主 device-id');
  assert.equal(params[8], 'active', 'status 必须是 active');
  assert.equal(params[9], 'local', 'transport 必须是 local');
  assert.equal(params[11], -1, 'deleted_at 必须是 -1（spaces 表 -1 才表示未删除）');
  assert.equal(params[14], MARK, 'source_kind 打标记便于回滚');
  assert.equal(params[4], 'H:\\MY\\csharp\\WSQLAssist', '路径应规范化为反斜杠');

  const folders = folderInserts(inserted);
  assert.equal(folders.length, 2, '每个分组要有一条 space_folders');
  assert.equal(folders[0].params[1], 'H:\\MY\\csharp\\WSQLAssist');
});

test('同一目录的斜杠变体只插一次，系统目录被排除', async () => {
  const { repair, inserted } = harness({
    active: 0,
    rows: [
      { cwd: 'H:/MY/noval', cnt: 62 },
      { cwd: 'H:\\MY\\noval', cnt: 30 },                                   // 同一目录的变体
      { cwd: 'C:\\Users\\x\\WorkBuddy AI\\2026-11-17-17-56-03', cnt: 9 },   // 时间戳目录
      { cwd: 'C:\\Users\\x\\WorkBuddy AI\\automation-2026-09-07-22-51-46', cnt: 5 }, // 自动化目录
      { cwd: 'H:/MY/python/DBProxy', cnt: 61 },
    ],
  });
  const result = await repair('uid-1');
  assert.equal(result.created, 2, '两个真实目录各一条');
  const names = spaceInserts(inserted).map(item => item.params[3]);
  assert.deepEqual(names.sort(), ['DBProxy', 'noval']);
});

test('同名目录自动加序号，避免下拉里出现两个一样的名字', async () => {
  const { repair, inserted } = harness({
    active: 0,
    rows: [
      { cwd: 'H:\\MY\\texts\\novel3', cnt: 6 },
      { cwd: 'E:\\MY\\texts\\novel3', cnt: 2 },
    ],
  });
  await repair('uid-1');
  const names = spaceInserts(inserted).map(item => item.params[3]);
  assert.deepEqual(names, ['novel3', 'novel3 (2)']);
});

test('读不到 device-id 时跳过，不写脏数据', async () => {
  const home = tempHome();
  try {
    const { repair, inserted } = harness({ active: 0, homeDir: home, deviceId: null,
      rows: [{ cwd: 'H:\\MY\\a', cnt: 1 }] });
    const result = await repair('uid-1');
    assert.equal(result.skipped, true);
    assert.equal(result.reason, 'no-device-id');
    assert.equal(inserted.length, 0);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('没有可用目录时不插入任何行', async () => {
  const { repair, inserted } = harness({ active: 0, rows: [] });
  const result = await repair('uid-1');
  assert.equal(result.created, 0);
  assert.equal(result.reason, 'up-to-date');
  assert.equal(spaceInserts(inserted).length, 0);
});

test('旧版客户端没有 spaces 表时安全跳过', async () => {
  const { repair } = harness({ queryError: 'no such table: spaces' });
  const result = await repair('uid-1');
  assert.equal(result.skipped, true);
  assert.equal(result.reason, 'no-spaces-table');
  assert.equal(result.created, 0);
});

test('配置关闭后不再修复', async () => {
  const dir = tempHome();
  try {
    writeConfig(dir, { enabled: false });
    const { repair, inserted } = harness({ active: 0, dataDir: dir,
      rows: [{ cwd: 'H:\\MY\\a', cnt: 1 }] });
    const result = await repair('uid-1');
    assert.equal(result.skipped, true);
    assert.equal(result.reason, 'disabled');
    assert.equal(inserted.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('单行写入失败不影响其余行，created 如实反映成功条数', async () => {
  let call = 0;
  const inserted = [];
  const instance = createSpaceRepair({
    query: async (sql) => {
      if (/FROM\s+spaces\s+WHERE\s+user_id/i.test(sql)) return [{ total: 0 }];
      if (/FROM\s+sessions/i.test(sql)) {
        return [{ cwd: 'H:\\MY\\a', cnt: 2 }, { cwd: 'H:\\MY\\b', cnt: 1 }];
      }
      return [];
    },
    run: async (sql, params) => {
      call += 1;
      if (call === 1) throw new Error('disk full');
      inserted.push({ sql, params });
    },
    dataDir: '',
    deviceId: 'dev-x',
    now: () => 1700000000000,
    newId: (() => { let n = 0; return () => 'sp-' + (++n); })(),
    log: () => {},
  });
  const result = await instance.repair('uid-1');
  assert.equal(result.created, 1, '第一条失败，第二条应成功');
  assert.equal(result.ok, true);
});

// ---- daemon 接入（源码断言，防止有人把这段删掉） ----

test('daemon 顶层 require 了 space-repair 并懒加载实例', () => {
  assert.match(daemonSource, /require\('\.\/space-repair\.js'\)/);
  assert.match(daemonSource, /let spaceRepair = null;/);
  assert.match(daemonSource, /function getSpaceRepair\(\)/);
});

test('切号路由在刷新窗口之前补齐分组，且带 typeof 守卫', () => {
  const switchAt = daemonSource.indexOf("p === '/api/switch'");
  assert.ok(switchAt > 0, '找不到切号路由');
  const body = daemonSource.slice(switchAt, switchAt + 12000);
  assert.match(body, /getSpaceRepair\(\)\.repair\(uid\)/, '切号必须调用补齐');
  assert.match(body, /typeof getSpaceRepair === 'function'/, '源码片段沙箱里段外符号不可见，必须守卫');
  assert.match(body, /PROFILE\.kind === 'workbuddy'/, '只有 workbuddy 有 spaces 表');
  const repairAt = body.indexOf('getSpaceRepair().repair(uid)');
  const reloadAt = body.indexOf('await reloadWorkBuddyPage(');
  assert.ok(repairAt > 0 && reloadAt > repairAt, '补齐必须排在窗口刷新之前');
});

test('切号响应里回传补齐结果，便于面板与日志排查', () => {
  assert.match(daemonSource, /spaceRepair: spaceRepairResult,/);
});

test('提供手动触发路由 /api/spaces/repair，且带 typeof 守卫', () => {
  assert.match(daemonSource, /p === '\/api\/spaces\/repair'/);
  const at = daemonSource.indexOf("p === '/api/spaces/repair'");
  const body = daemonSource.slice(at, at + 1200);
  assert.match(body, /typeof getSpaceRepair !== 'function'/, '沙箱里段外符号不可见，必须守卫');
  assert.match(body, /getSpaceRepair\(\)\.repair\(targetUid\)/);
  assert.match(body, /PROFILE\.kind !== 'workbuddy'/, '只有 workbuddy 有 spaces 表');
});

test('已有分组时不再重复插入，但仍要回填会话归属', async () => {
  const updates = [];
  const instance = createSpaceRepair({
    query: async (sql) => {
      if (/COUNT\(\*\) AS total/i.test(sql)) return [{ total: 1 }];
      if (/coalesce\(primary_folder_path, create_folder_path\) AS p/i.test(sql)) {
        return [{ p: 'H:\\MY\\noval' }];          // 该账号已有这个分组
      }
      if (/FROM\s+spaces\s+WHERE\s+user_id/i.test(sql)) {
        return [{ id: 'sp-a', primary_folder_path: 'H:\\MY\\noval', create_folder_path: null }];
      }
      if (/FROM\s+sessions/i.test(sql)) return [{ id: 'sess-1', cwd: 'H:/MY/noval', space_id: null }];
      return [];
    },
    run: async (sql, params) => { updates.push({ sql, params }); },
    dataDir: '',
    deviceId: 'dev-x',
    now: () => 1700000000000,
    newId: () => 'unused',
    log: () => {},
  });
  const result = await instance.repair('uid-1');
  assert.equal(result.created, 0, '不应重复插 space');
  assert.equal(result.backfilled, 1, '已有分组也要回填，否则分组下是空的');
  assert.equal(result.reason, 'backfilled');
  assert.equal(updates.length, 1);
  assert.match(updates[0].sql, /UPDATE sessions SET space_id = \?/);
  assert.deepEqual(updates[0].params, ['sp-a', 'sess-1']);
});

test('backfill 按规范化路径匹配，同路径取最早创建的 space', async () => {
  const updates = [];
  const instance = createSpaceRepair({
    query: async (sql) => {
      if (/FROM\s+spaces\s+WHERE\s+user_id/i.test(sql)) {
        // ORDER BY created_at ASC 之后，第一条即最早创建
        return [
          { id: 'sp-old', primary_folder_path: 'H:\\MY\\noval', create_folder_path: null },
          { id: 'sp-new', primary_folder_path: 'H:\\MY\\noval', create_folder_path: null },
          { id: 'sp-db', primary_folder_path: null, create_folder_path: 'E:\\MY\\DB' },
        ];
      }
      if (/FROM\s+sessions/i.test(sql)) {
        return [
          { id: 's1', cwd: 'H:/MY/noval', space_id: null },   // 斜杠变体也要命中
          { id: 's2', cwd: 'E:\\MY\\DB', space_id: null },
          { id: 's3', cwd: 'H:\\MY\\other', space_id: null },  // 没有对应 space
        ];
      }
      return [];
    },
    run: async (sql, params) => { updates.push({ params }); },
    dataDir: '',
    deviceId: 'dev-x',
    log: () => {},
  });
  const result = await instance.backfill('uid-1');
  assert.equal(result.updated, 2, '两个能匹配，第三个没有 space');
  assert.deepEqual(updates.map(u => u.params), [['sp-old', 's1'], ['sp-db', 's2']],
    '同路径必须取最早创建的那个 space');
});

test('backfill 只更新 space_id，且不覆盖已正确归属的会话', async () => {
  const updates = [];
  const instance = createSpaceRepair({
    query: async (sql) => {
      if (/FROM\s+spaces\s+WHERE\s+user_id/i.test(sql)) return [{ id: 'sp-a', primary_folder_path: 'H:\\MY\\a', create_folder_path: null }];
      if (/FROM\s+sessions/i.test(sql)) {
        // includeShared=false 时 SQL 里不应出现 user_id = ''
        assert.doesNotMatch(sql, /user_id = ''/);
        // 必须同时捞「没归组」和「归到了别的账号」的会话
        assert.match(sql, /space_id IS NULL/);
        assert.match(sql, /NOT EXISTS/);
        return [{ id: 's1', cwd: 'H:\\MY\\a', space_id: null }];
      }
      return [];
    },
    run: async (sql, params) => { updates.push({ sql, params }); },
    dataDir: '',
    deviceId: 'dev-x',
    log: () => {},
  });
  await instance.backfill('uid-1', { includeShared: false });
  assert.equal(updates.length, 1);
  assert.match(updates[0].sql, /UPDATE sessions SET space_id = \? WHERE id = \? AND space_id IS NULL/);
  assert.doesNotMatch(updates[0].sql, /user_id/, '不得改动 user_id');
});

test('backfill 会纠正「指向别的账号分组」的会话（共享会话被别的账号占住）', async () => {
  const updates = [];
  const instance = createSpaceRepair({
    query: async (sql) => {
      if (/FROM\s+spaces\s+WHERE\s+user_id/i.test(sql)) return [{ id: 'sp-mine', primary_folder_path: 'H:\\MY\\a', create_folder_path: null }];
      if (/FROM\s+sessions/i.test(sql)) {
        // space_id 指向另一个账号的 space —— 客户端查询时当前账号的分组下看不到它
        return [{ id: 's1', cwd: 'H:\\MY\\a', space_id: 'sp-other-account' }];
      }
      return [];
    },
    run: async (sql, params) => { updates.push({ sql, params }); },
    dataDir: '',
    deviceId: 'dev-x',
    log: () => {},
  });
  const result = await instance.backfill('uid-1');
  assert.equal(result.updated, 1);
  // 带原值做乐观并发保护：只有原值仍是 sp-other-account 时才改
  assert.match(updates[0].sql, /UPDATE sessions SET space_id = \? WHERE id = \? AND space_id = \?/);
  assert.deepEqual(updates[0].params, ['sp-mine', 's1', 'sp-other-account']);
});

test('backfill 默认包含共享会话（user_id=\'\'），否则分组下几乎没内容', async () => {
  let sessionSql = '';
  const instance = createSpaceRepair({
    query: async (sql) => {
      if (/FROM\s+spaces\s+WHERE\s+user_id/i.test(sql)) return [{ id: 'sp-a', primary_folder_path: 'H:\\MY\\a', create_folder_path: null }];
      if (/FROM\s+sessions/i.test(sql)) { sessionSql = sql; return []; }
      return [];
    },
    run: async () => {},
    dataDir: '',
    deviceId: 'dev-x',
    log: () => {},
  });
  await instance.backfill('uid-1');
  assert.match(sessionSql, /user_id = ''/, '默认必须把共享会话一并回填');
});

test('daemon 接线：切号后补齐会同时回填会话归属', () => {
  assert.match(daemonSource, /getSpaceRepair\(\)\.repair\(uid\)/);
  const repairSource = fs.readFileSync(path.join(__dirname, '../scripts/space-repair.js'), 'utf8');
  assert.match(repairSource, /async function backfill\(uid, options = \{\}\)/);
  assert.match(repairSource, /UPDATE sessions SET space_id = \?/);
  // repair 无论新建还是仅回填，都要返回 backfilled
  assert.match(repairSource, /const reason = created > 0 \? 'repaired' : \(backfilled > 0 \? 'backfilled' : 'up-to-date'\)/);
  assert.match(repairSource, /created, backfilled \}/);
});

test('macOS 打包清单包含 space-repair.js', () => {
  assert.ok(macList.includes(' space-repair.js '), 'build-mac-dmg.sh 暂存清单缺少 space-repair.js');
});
