# 061 实现计划

- `scripts/macos-app/launcher`：`find_node()` 包内 node 优先。
- `scripts/build-mac-dmg.sh`：按 arch 下载并校验 node，提取 node/LICENSE 到 app 内 runtime/node，做 lipo 架构与版本自检。
- `test/ci-release-artifacts.test.js`：补内置 node 断言。
