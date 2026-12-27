#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
test -f dist/app.mjs || { echo '请先运行 npm run build'; exit 1; }
./scripts/fetch-runtime.sh
mkdir -p dist/servers
stage=$(mktemp -d .tmp/linux.XXXXXX)
trap 'rm -rf -- "$stage"' EXIT
dir=$stage/heliu
mkdir -p "$dir"/{dist/web,runtime/bin,docs}
cp room "$dir/"
cp dist/{app.mjs,NOTICE.txt} "$dir/dist/"
cp dist/web/{app.js,app.css,index.html,icon.svg} "$dir/dist/web/"
cp README.md "$dir/"
cp docs/*.md "$dir/docs/"
for target in x64 arm64; do
  runtime=.tmp/tools/node-v24.24.0-linux-$target
  cp "$runtime/bin/node" "$dir/runtime/bin/"
  cp "$runtime/LICENSE" "$dir/runtime/"
  find "$dir" -type d -exec chmod 755 {} +
  find "$dir" -type f -exec chmod 644 {} +
  chmod 755 "$dir/room" "$dir/runtime/bin/node"
  output=dist/servers/Heliu-Server-linux-$target.tar.gz
  tar --sort=name --mtime='@0' --owner=0 --group=0 --numeric-owner -C "$stage" -cf - heliu | gzip -n -4 > "$output"
  sha256sum "$output"
done
