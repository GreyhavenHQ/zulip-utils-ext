#!/bin/sh
# Builds the zip to upload to the Chrome Web Store. Run from the repo root.
set -eu
version=$(node -p "require('./manifest.json').version")
out="dist/zulip-utils-$version.zip"
mkdir -p dist
rm -f "$out"
zip -r -q "$out" manifest.json src icons -x '*.DS_Store'
echo "$out"
