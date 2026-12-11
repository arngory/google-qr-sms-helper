#!/usr/bin/env bash
# 打出可直接上传 Release 的扩展压缩包。
# 用法：bash scripts/build.sh [版本号]   版本号默认取 manifest.json 里的 version
set -euo pipefail

cd "$(dirname "$0")/.."

VERSION="${1:-$(node -p "require('./manifest.json').version")}"
NAME="google-qr-sms-helper-v${VERSION}"
OUT="dist/${NAME}.zip"

# 只打扩展运行真正需要的文件：测试、构建脚本、CI 配置不进包
FILES=(
  manifest.json
  background.js
  content.js
  qr-core.js
  diag.js
  ua_spoof.js
  popup.html
  popup.js
  icons
  assets
  _locales
  LICENSE
  README.md
  README.en.md
)

rm -rf dist
mkdir -p dist
zip -r -q "$OUT" "${FILES[@]}" -x '*.DS_Store'

echo "built $OUT ($(du -h "$OUT" | cut -f1))"
# 列目录只是给人看的，没有 unzip 的环境不该让构建失败
command -v unzip >/dev/null && unzip -l "$OUT" | tail -n +4 | head -n -2 || true
