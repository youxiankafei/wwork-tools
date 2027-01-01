'use strict';

// WorkBuddy 5.14.1+ 仅在 NODE_ENV=development 下启用 CDP，同时强制显示性能浮层。
// 注入样式常驻隐藏它，不改客户端文件。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const inject = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'inject.js'), 'utf8');

test('injected stylesheet hides the WorkBuddy performance monitor overlay', () => {
  assert.match(
    inject,
    /'\.workbuddy-performance-monitor,\[data-testid="performance-monitor"\]\{display:none !important\}'/
  );
});
