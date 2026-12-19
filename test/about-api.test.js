'use strict';

// /api/about 契约守卫。
//
// 「关于」页的来源声明区块与 Star/反馈按钮已按用户要求整块移除（声明改由仓库根
// FORK.md / LICENSE 承载），面板不再消费 forkRepository / upstreamRepository /
// upstreamVersion。这里只钉后端字段，避免同步上游时把版本水位常量丢掉。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const daemon = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'daemon.js'), 'utf8');

const FORK_URL = 'https://gitee.com/harrydeep/wwork-daddy';
const UPSTREAM_URL = 'https://github.com/babygoton/WorkDaddy';

test('about API exposes the fork, the upstream, and keeps repository pointing upstream', () => {
  const start = daemon.indexOf("p === '/api/about'");
  const end = daemon.indexOf("p === '/api/update-check'", start);
  assert.ok(start >= 0 && end > start, '/api/about 处理器必须存在');
  const about = daemon.slice(start, end);
  assert.ok(about.includes(`forkRepository: '${FORK_URL}'`), `/api/about 必须暴露本项目地址 ${FORK_URL}`);
  assert.ok(about.includes(`upstreamRepository: '${UPSTREAM_URL}'`), `/api/about 必须暴露原项目地址 ${UPSTREAM_URL}`);
  assert.match(about, /upstreamVersion:\s*UPSTREAM_BASE_VERSION/, '/api/about 必须暴露对应的原项目版本');
  // 既有 repository 语义不得被改成 fork 地址：自动更新与问题反馈仍指向上游。
  assert.ok(about.includes(`repository: '${UPSTREAM_URL}'`), 'repository 必须保持指向上游');
  const baseVer = daemon.match(/const UPSTREAM_BASE_VERSION = '([^']+)'/);
  assert.ok(baseVer, 'daemon.js 必须声明 UPSTREAM_BASE_VERSION（同步水位）');
  assert.match(baseVer[1], /^\d+\.\d+\.\d+$/, `UPSTREAM_BASE_VERSION 必须是 x.y.z，实际为 ${baseVer[1]}`);
});
