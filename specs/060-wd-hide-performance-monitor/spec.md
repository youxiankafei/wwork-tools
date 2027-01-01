# 060 隐藏 WorkBuddy 开发模式性能浮层

WorkBuddy 5.14.1+ 仅在 `NODE_ENV=development` 下启用 CDP；该模式同时强制渲染性能浮层（左上角 `App CPU / App Memory / App Process / FPS`），官方无开关，显示条件 `isDev || devToolsOpened`，DOM 为 `.workbuddy-performance-monitor[data-testid="performance-monitor"]`。

## 需求

1. 注入样式常驻隐藏该浮层，不影响 CDP 与面板本身。
2. 不改客户端文件，不关闭开发模式。

## 验收

1. `scripts/inject.js` 主样式表包含 `.workbuddy-performance-monitor,[data-testid="performance-monitor"]{display:none !important}`。
2. 现有测试全过。
