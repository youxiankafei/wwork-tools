# 054 修复 WorkDaddy 55 个失败单测

## 背景

`demo/wwork-daddy/test/run-tests.js` 全量 1958 用例里 55 个失败。根因五类，均为
测试未跟随后续代码/环境变化，非产品功能回归：

1. **CRLF 切片**：`core.autocrlf=true` 检出后 `scripts/*.js` 为 CRLF，测试按 LF 字面
   做 `indexOf`/正则切片，切出整文件或匹配失败（约 20 例）。
2. **版本号钉死**：断言 `DAEMON_VERSION = '1.2.245'/'1.2.251'`，当前已 1.2.269。
3. **文案/功能删除**：`b93754f2` 删 i18n 时一并删了关于页诊断开关与其说明，测试仍断言
   「匿名安装数和日活」；会话同步文案已改。
4. **占位账号守卫**：`isPlaceholderAuthUid('legacy')` 把测试里普通账号名 `legacy` 也
   滤掉，meta 不写 `authFileName`。
5. **平台/环境**：Windows 无 symlink 权限（`EPERM`）、缺 `.github/workflows/`（fork
   已裁剪）、tar 头解析 int(...,8) 对 `b'67\x00'` 报错等。

## 需求

1. 测试侧统一归一化换行符，不改仓库文件行尾（`scripts/` 保持 CRLF）。
2. 版本号断言改为与 `DAEMON_VERSION` 当前值/「>= 已知版本」对齐，不硬编码旧版本。
3. 已删除功能的断言改为断言"已移除"，不复活旧功能。
4. 平台受限用例（symlink/无网络/缺 CI 目录）在本机可 skip，不伪装通过。
5. 修完后全量 `node test/run-tests.js` 0 失败。

## 非目标

- 不改任何 `scripts/` 业务行为与接口契约。
- 不恢复被 `b93754f2` 删掉的关于页诊断开关、i18n 字典。
- 不改测试入口 `test/run-tests.js` 的隔离/保护逻辑。
