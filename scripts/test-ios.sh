#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p .tmp
if [[ -x .tmp/tools/swift/usr/bin/swiftc ]]; then
  export PATH="$PWD/.tmp/tools/swift/usr/bin:$PATH"
  export LD_LIBRARY_PATH="$PWD/.tmp/tools/isolated/usr/lib/x86_64-linux-gnu"
fi
temp=$(mktemp -d .tmp/ios-check.XXXXXX)
trap 'rm -rf -- "$temp"' EXIT
node scripts/client-profile.mjs "$temp"
node tests/pair-vectors.ts "$temp"
node tests/update-vectors.ts "$temp"
swiftc -frontend -parse clients/ios/Heliu/*.swift "$temp"/Profile.swift
swiftc -swift-version 5 -j 1 "$temp"/Profile.swift clients/ios/Heliu/{RoomProtocol,RoomBridge,UpdatePolicy}.swift tests/IOSCheck.swift -o "$temp"/check
"$temp"/check "$temp"/pairs.json
