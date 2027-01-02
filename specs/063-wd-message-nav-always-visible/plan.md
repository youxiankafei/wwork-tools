# 063 实现计划

## 改动文件

- `scripts/inject.js`：
  - `refreshFromStore`：`hidden = turns.length <= 1` 改为不按条数隐藏，保留 `hidden = false` 后正常渲染与定位。
  - `sync`：`!adapter` 分支不再置 `hidden` 与 `display:none`，直接返回，避免切会话时闪退。
- `test/message-navigation.test.js`：`turns.length <= 1` 断言改为不再按条数隐藏的断言。

## 影响面

- 单条用户消息的会话开始显示导轨（1 个标记）。
- 切换会话期间导轨保持可见，消息就绪后原地刷新标记。
- 离开会话页、宽度 < 800、全屏预览遮挡、关闭开关仍隐藏。
- 不改 daemon 逻辑，不递增 `DAEMON_VERSION`。
