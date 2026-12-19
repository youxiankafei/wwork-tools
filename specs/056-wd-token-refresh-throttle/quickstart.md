# Quickstart: 056 面板续期节流验证

## 前置

- 在 `demo/wwork-tools` 目录。
- 不连接真实账号数据：测试使用 `node:test` 与 VM harness 注入假账号/假刷新函数。

## 1. 语法检查

```bash
node --check scripts/daemon.js
node --check scripts/inject.js
```

预期：无输出、退出码 0。

## 2. 运行自动测试

```bash
node test/run-tests.js test/token-refresh-throttle.test.js test/token-refresh-panel.test.js test/token-refresh-persistence.test.js test/token-refresh.test.js
```

预期：全部通过；重点验证：

- 3 个账号按顺序串行续期，最大在途数 = 1；
- 第 1 个账号无等待，第 2/3 个账号发起前等待值落在 `[15000, 60000]`；
- 某账号失败后仍等待间隔并继续下一个；
- 队列运行中重复调用返回 `alreadyRunning:true`，刷新调用次数不增加；
- 路由/函数立即返回 `{ok:true, accepted:true}`，不等待队列结束。

## 3. 手工冒烟（可选，需本机 daemon 运行）

```bash
curl -s -X POST http://127.0.0.1:<daemon-port>/api/accounts/refresh-tokens \
  -H 'content-type: application/json' -d '{}'
```

预期：立即返回 JSON（`ok:true, accepted:true, alreadyRunning:false, total:<N>`）；在 daemon 日志中依次看到
每个账号的续期/跳过/失败记录，相邻账号请求间隔 15–60 秒；期间再次调用返回 `alreadyRunning:true`。
