#!/usr/bin/env bash
# Build the extension zip that gets uploaded to a Release.
# Usage: bash scripts/build.sh [version]   defaults to the version in manifest.json
set -euo pipefail

cd "$(dirname "$0")/.."

VERSION="${1:-$(node -p "require('./manifest.json').version")}"
NAME="google-qr-sms-helper-v${VERSION}"
OUT="dist/${NAME}.zip"

# Only what the extension needs at runtime: tests, build scripts and CI config stay out.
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
)

rm -rf dist
mkdir -p dist
zip -r -q "$OUT" "${FILES[@]}" -x '*.DS_Store'

echo "built $OUT ($(du -h "$OUT" | cut -f1))"
# Listing the archive is for humans; a machine without unzip must not fail the build.
command -v unzip >/dev/null && unzip -l "$OUT" | tail -n +4 | head -n -2 || true
