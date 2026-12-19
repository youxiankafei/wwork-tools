# 054 计划

1. 逐批修测试文件（只动 `test/*.test.js`）：
   - 读脚本源码处加 `.replace(/\r\n/g, '\n')` 归一化（对齐 `update-layout.test.js` 既有写法）。
   - 版本号断言改 `>=` 或对齐当前版本。
   - 已删功能断言改"已移除"形态。
   - 平台受限（symlink EPERM、缺 .github）用例 skip 并写明原因。
   - `linux-release-script` tar size 解析修 `int(block[124:136].split(b'\0')[0].strip(), 8)`。
   - `auth-discovery`：把测试账号名 `legacy` 换成非占位名（`legacy` 已被守卫真实保留）。
2. 修完跑 `node test/run-tests.js` 确认 0 fail。
3. 不 commit；不重新安装。
