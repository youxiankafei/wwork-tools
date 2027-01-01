# 060 实现计划

- `scripts/inject.js`：在 `css.textContent` 末尾追加隐藏 `.workbuddy-performance-monitor,[data-testid="performance-monitor"]` 的规则（`display:none !important`）。
- `test/performance-monitor-hidden.test.js`：静态断言该规则存在。
