'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  annotateFetchError,
  describeFetchCause,
  formatFetchFailure,
  isFetchFailure,
} = require('../scripts/fetch-diagnostics.js');

function fetchFailed(cause) {
  const error = new TypeError('fetch failed');
  if (cause !== undefined) error.cause = cause;
  return error;
}

test('appends cause, code, attempt and duration to fetch failed logs', () => {
  const cause = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:17990'), { code: 'ECONNREFUSED' });
  const error = annotateFetchError(fetchFailed(cause), { attempt: 1, attempts: 3, durationMs: 12 });
  assert.equal(
    formatFetchFailure(error),
    'fetch failed cause=connect ECONNREFUSED 127.0.0.1:17990 code=ECONNREFUSED attempt=1/3 duration=12ms'
  );
  assert.deepEqual(describeFetchCause(error), { cause: 'connect ECONNREFUSED 127.0.0.1:17990', code: 'ECONNREFUSED' });
});

test('walks nested cause chains and AggregateError entries', () => {
  const inner = Object.assign(new Error('connect ETIMEDOUT 1.2.3.4:443'), { code: 'ETIMEDOUT' });
  const aggregate = Object.assign(new AggregateError([inner], 'connect ETIMEDOUT 1.2.3.4:443'), { code: 'ETIMEDOUT' });
  const wrapper = new Error('企业积分接口请求失败: fetch failed');
  wrapper.cause = fetchFailed(aggregate);
  const text = formatFetchFailure(wrapper);
  assert.match(text, /^企业积分接口请求失败: fetch failed cause=connect ETIMEDOUT/);
  assert.match(text, /code=ETIMEDOUT/);
});

test('leaves non-fetch errors untouched', () => {
  const error = annotateFetchError(new Error('积分接口 HTTP 500'), { attempt: 2, attempts: 3, durationMs: 30 });
  assert.equal(formatFetchFailure(error), '积分接口 HTTP 500');
  assert.equal(isFetchFailure(error), false);
});

test('fetch failed without cause keeps placeholder fields', () => {
  const error = annotateFetchError(fetchFailed(), { attempt: 1, attempts: 1, durationMs: 0 });
  assert.equal(formatFetchFailure(error), 'fetch failed cause=unknown code=unknown attempt=1/1 duration=0ms');
});

test('does not duplicate the suffix when it is already present', () => {
  const error = new TypeError('fetch failed cause=x code=ECONNRESET');
  assert.equal(formatFetchFailure(error), 'fetch failed cause=x code=ECONNRESET');
});
