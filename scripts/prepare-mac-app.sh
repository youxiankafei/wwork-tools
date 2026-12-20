#!/usr/bin/env bash
# 用仓库内模板生成可打包的 WorkDaddy.app 壳（纯脚本 app，不依赖外部预构建壳）。
set -euo pipefail

DIR="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$DIR/WorkDaddy.app}"
TEMPLATE_DIR="$DIR/scripts/macos-app"

if [ ! -f "$TEMPLATE_DIR/Info.plist" ] || [ ! -f "$TEMPLATE_DIR/launcher" ]; then
  echo "错误：缺少 macOS app 模板（$TEMPLATE_DIR）" >&2
  exit 1
fi

rm -rf "$OUT"
mkdir -p \
  "$OUT/Contents/MacOS" \
  "$OUT/Contents/Resources/scripts/builtin/nebula" \
  "$OUT/Contents/Resources/scripts/builtin/automations" \
  "$OUT/Contents/Resources/scripts/assets"
cp "$TEMPLATE_DIR/Info.plist" "$OUT/Contents/Info.plist"
cp "$TEMPLATE_DIR/launcher" "$OUT/Contents/MacOS/launcher"
chmod 755 "$OUT/Contents/MacOS/launcher"
echo "==> 已生成 macOS app 壳: $OUT"
