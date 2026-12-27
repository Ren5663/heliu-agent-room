#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
xcodebuild -project Heliu.xcodeproj -scheme Heliu -configuration Debug -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath .build CODE_SIGNING_ALLOWED=NO build
echo "已生成 .build/Build/Products/Debug-iphonesimulator/Heliu.app"
