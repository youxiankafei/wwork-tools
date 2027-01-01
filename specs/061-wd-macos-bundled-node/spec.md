# 061 macOS dmg 内置 Node 运行时

macOS dmg 当前只有脚本壳，运行时依赖用户本机 node；Windows 包已内置 `node.exe`。目标：mac 包同样自包含。

## 需求

1. dmg 内置 `node-v22.23.1-darwin-<arch>` 的 `bin/node` 与 `LICENSE`，落在 `Contents/Resources/scripts/runtime/node/`。
2. 下载走 sha256 校验，失败直接终止构建。
3. launcher 优先使用包内 node，避免本机版本漂移；系统 node 只作兜底。

## 验收

1. `scripts/macos-app/launcher` 的 `find_node()` 首个候选为 `$SCRIPTS_DIR/runtime/node/node`。
2. `scripts/build-mac-dmg.sh` 生成包内 node，并做架构与版本自检。
3. `test/ci-release-artifacts.test.js` 断言以上契约。

## 范围外

- 不改 Windows / Linux 打包。

