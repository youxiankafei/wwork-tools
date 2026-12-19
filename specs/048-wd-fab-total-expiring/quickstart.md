# Quickstart: 048 浮球全账号即将过期白色合计

## 前置

- Node 22（本机路径见用户级 MEMORY.md）。
- 工作目录：`D:/project/springboot-demo/demo/wwork-daddy`。
- 无服务端依赖；改动只在前端 `scripts/inject.js` 与测试文件。

## 验证命令

```bash
cd D:/project/springboot-demo/demo/wwork-daddy
node --check scripts/inject.js
node test/run-tests.js test/fab-usage-expiring.test.js
git diff --check
```

`run-tests.js` 隔离真实登录态，测试不会切号；输出末尾应是「真实登录态未变化」。

## 手工验收

1. 面板关闭，观察浮球下方文本为三段 `<绿> / <黄> / <白>`，白色段为全账号 24h 即将过期合计。
2. 打开账号页，逐账号核对「24小时即将过期」提示行数值之和 = 白色段数值。
3. 等待 60 秒（不改任何账号），白色段随到期边界滑动重算。
4. 悬浮浮球，title 同时说明绿/黄/白三段含义。
5. 断网或某账号身份过期时，白段按有效账号合计，不崩溃、不隐藏整块。
6. 开启静默模式（`is-quiet`），整块数值区隐藏，行为不变。

## 失败定位

- 白色段恒为 0：检查 `refreshFabUsage` 是否把全量 `accounts` 传给 `setFabUsageText`。
- 白段与账号卡之和不符：检查是否复用了 `expiringSoonCredits` 而非另写判定。
- 测试红：优先看 `test/fab-usage-expiring.test.js` 的字符串断言是否随格式更新。
