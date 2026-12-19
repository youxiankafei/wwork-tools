# 040 - 账号面板打开时锚定到当前账号

## 问题

账号面板按积分到期顺序排列，当前登录账号常排在列表中部或末尾（15 个账号时尤其明显）。每次打开面板都停在列表顶部，要手动往下翻才能看到「当前」那张卡，也看不到它的剩余积分和今日已使用。

## 范围

改 `demo/wwork-daddy/scripts/inject.js`：

- 新增 `revealCurrentAccountCard()`：在 `.wbs-acct-list` 内取 `.wbs-card.cur`，把列表滚动到该卡垂直居中；卡片不存在（被账号名过滤掉、列表未渲染）时静默返回
- `setOpen()` 的 `newlyOpened` 分支、`switchTab('account')` 各调用一次，均包在 `requestAnimationFrame` 里等布局落定
- 只在账号 tab 处于 active 时执行，其他 tab 打开不动列表

## 不改

- 账号排序规则（`sortAccountsByCreditExpiry` / `reorderAccountCards`）
- 账号名过滤行为：过滤后无 `.cur` 就不滚动，不强制清空过滤
- 卡片 DOM 结构与样式

## 风险

- 面板首次打开时卡片可能尚未渲染完，`requestAnimationFrame` 只等一帧；若仍未渲染则不滚动，下次切 tab 会补上
- 居中滚动在账号数少于「一屏能放下」时无效（`scrollHeight === clientHeight`），此时滚动量为 0，属预期
