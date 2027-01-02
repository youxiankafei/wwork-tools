'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  fetchUsageSinceAnchor,
  formatLocalDateTime,
  normalizeUsageRow,
} = require('../scripts/credit-request-usage.js');

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() { return JSON.stringify(payload); },
  };
}

function usageRow(id, requestTime, credit = 1) {
  return {
    requestId: id,
    requestTime,
    credit,
    model: 'claude-test',
    client: 'desktop',
    agentPurpose: 'chat',
    input: 'must never be persisted',
    inputTrunc: 'must never be persisted',
  };
}

test('normalizes only non-sensitive fields from official usage records', () => {
  const row = normalizeUsageRow(usageRow('req-1', '2026-08-28 09:10:11', '1.25'));
  assert.deepEqual(row, {
    requestId: 'req-1',
    requestTime: new Date(2026, 7, 28, 9, 10, 11).getTime(),
    usageDate: '2026-08-28',
    credit: 1.25,
    model: 'claude-test',
    client: 'desktop',
    agentPurpose: 'chat',
  });
  assert.equal(Object.prototype.hasOwnProperty.call(row, 'input'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(row, 'inputTrunc'), false);
});

test('normalizes model aliases returned by billing API variants', () => {
  const byName = normalizeUsageRow({ ...usageRow('req-name', '2026-08-28 09:10:11'), model: '', modelName: 'claude-3-7-sonnet' });
  const byId = normalizeUsageRow({ ...usageRow('req-id', '2026-08-28 09:10:10'), model: '', model_id: 'deepseek-v3.1' });
  const nested = normalizeUsageRow({ ...usageRow('req-nested', '2026-08-28 09:10:09'), model: { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' } });
  assert.equal(byName.model, 'claude-3-7-sonnet');
  assert.equal(byId.model, 'deepseek-v3.1');
  assert.equal(nested.model, 'Gemini 2.5 Pro');
});

test('requests official pages newest-first and stops at the previous complete-sync anchor', async () => {
  const calls = [];
  const firstPage = Array.from({ length: 100 }, (_, index) =>
    usageRow(`new-${index}`, `2026-08-28 10:${String(59 - Math.floor(index / 2)).padStart(2, '0')}:${String(59 - (index % 2)).padStart(2, '0')}`)
  );
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, body, authorization: options.headers.authorization });
    if (body.pageNum === 1) {
      return jsonResponse({ code: 0, data: { total: 203, data: firstPage } });
    }
    if (body.pageNum === 2) {
      return jsonResponse({ code: 0, data: { total: 203, data: [
        usageRow('new-100', '2026-08-28 09:00:00', 2),
        usageRow('known-anchor', '2026-08-28 08:59:59', 3),
        usageRow('older-record', '2026-08-28 08:59:58', 4),
      ] } });
    }
    throw new Error('anchor should stop pagination before page 3');
  };

  const result = await fetchUsageSinceAnchor({
    accessToken: 'secret-token',
    apiHost: 'https://www.codebuddy.cn',
    startTime: new Date(2026, 7, 28, 0, 0, 0),
    endTime: new Date(2026, 7, 28, 12, 0, 0),
    anchorRequestId: 'known-anchor',
    fetchImpl,
  });

  assert.equal(result.reachedAnchor, true);
  assert.equal(result.newestRequestId, 'new-0');
  assert.equal(result.records.length, 101);
  assert.equal(result.records.some((row) => row.requestId === 'known-anchor'), false);
  assert.equal(result.records.some((row) => row.requestId === 'older-record'), false);
  assert.deepEqual(calls.map((call) => call.body.pageNum), [1, 2]);
  assert.equal(calls[0].body.pageSize, 100);
  assert.equal(calls[0].body.startTime, '2026-08-28 00:00:00');
  assert.equal(calls[0].body.endTime, '2026-08-28 12:00:00');
  assert.equal(calls[0].authorization, 'Bearer secret-token');
});

test('rejects an incomplete official result instead of caching a partial total', async () => {
  const fetchImpl = async (_url, options) => {
    const page = JSON.parse(options.body).pageNum;
    if (page === 1) {
      return jsonResponse({ code: 0, data: {
        total: 250,
        data: Array.from({ length: 100 }, (_, index) => usageRow(`req-${index}`, `2026-08-28 10:${String(59 - Math.floor(index / 2)).padStart(2, '0')}:${String(59 - (index % 2)).padStart(2, '0')}`)),
      } });
    }
    return jsonResponse({ code: 0, data: { total: 250, data: [] } });
  };

  await assert.rejects(
    fetchUsageSinceAnchor({
      accessToken: 'secret-token',
      apiHost: 'https://www.codebuddy.cn',
      startTime: new Date(2026, 7, 28, 0, 0, 0),
      endTime: new Date(2026, 7, 28, 12, 0, 0),
      fetchImpl,
    }),
    /incomplete|不完整/i
  );
});

test('formats official request timestamps in local time', () => {
  assert.equal(formatLocalDateTime(new Date(2026, 7, 28, 9, 5, 6)), '2026-08-28 09:05:06');
});

test('官方用量接口非 2xx 且响应为 HTML 时按状态码报错', async () => {
  await assert.rejects(
    fetchUsageSinceAnchor({
      accessToken: 'secret-token',
      apiHost: 'https://www.codebuddy.cn',
      startTime: new Date(2026, 7, 28, 0, 0, 0),
      endTime: new Date(2026, 7, 28, 1, 0, 0),
      anchorRequestId: '',
      fetchImpl: async () => ({ ok: false, status: 401, text: async () => '<html>login</html>' }),
    }),
    /官方用量接口 HTTP 401/
  );
});

test('分页途中 total 变动时整轮重试一次，第二轮稳定则成功', async () => {
  const calls = [];
  const rows = [
    usageRow('req-4', '2026-08-28 10:04:00'),
    usageRow('req-3', '2026-08-28 10:03:00'),
    usageRow('req-2', '2026-08-28 10:02:00'),
    usageRow('req-1', '2026-08-28 10:01:00'),
  ];
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body.pageNum);
    const round = calls.length <= 2 ? 1 : 2;
    const total = round === 1 ? (body.pageNum === 1 ? 3 : 4) : 4;
    const slice = rows.slice((body.pageNum - 1) * 2, body.pageNum * 2);
    return jsonResponse({ code: 0, data: { total, data: slice } });
  };

  const result = await fetchUsageSinceAnchor({
    accessToken: 'secret-token',
    apiHost: 'https://www.codebuddy.cn',
    startTime: new Date(2026, 7, 28, 0, 0, 0),
    endTime: new Date(2026, 7, 28, 12, 0, 0),
    pageSize: 2,
    fetchImpl,
  });

  assert.deepEqual(calls, [1, 2, 1, 2]);
  assert.equal(result.total, 4);
  assert.equal(result.pages, 2);
  assert.deepEqual(result.records.map((row) => row.requestId), ['req-4', 'req-3', 'req-2', 'req-1']);
});

test('两轮分页 total 都变动时仍报分页总数发生变化', async () => {
  const calls = [];
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body.pageNum);
    const total = body.pageNum === 1 ? 3 : 4;
    const slice = body.pageNum === 1
      ? [usageRow('req-3', '2026-08-28 10:03:00'), usageRow('req-2', '2026-08-28 10:02:00')]
      : [];
    return jsonResponse({ code: 0, data: { total, data: slice } });
  };

  await assert.rejects(
    fetchUsageSinceAnchor({
      accessToken: 'secret-token',
      apiHost: 'https://www.codebuddy.cn',
      startTime: new Date(2026, 7, 28, 0, 0, 0),
      endTime: new Date(2026, 7, 28, 12, 0, 0),
      pageSize: 2,
      fetchImpl,
    }),
    /官方用量接口分页总数发生变化/
  );
  assert.deepEqual(calls, [1, 2, 1, 2]);
});

test('非 total 变动错误不触发整轮重试', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return jsonResponse({ code: 0, data: { total: 2, data: [] } }, 200);
  };

  await assert.rejects(
    fetchUsageSinceAnchor({
      accessToken: 'secret-token',
      apiHost: 'https://www.codebuddy.cn',
      startTime: new Date(2026, 7, 28, 0, 0, 0),
      endTime: new Date(2026, 7, 28, 12, 0, 0),
      pageSize: 2,
      fetchImpl,
    }),
    /官方用量分页不完整/
  );
  assert.equal(calls, 1);
});

test('daemon syncs official usage only for the current account and reads cached usage for all accounts', () => {
  const daemon = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'daemon.js'), 'utf8');
  assert.match(daemon, /listDailyUsage/);
  assert.match(daemon, /syncCurrentCreditUsage/);
  assert.match(daemon, /current.*\.uid === uid/);
  assert.match(daemon, /todayUsage/);
});
