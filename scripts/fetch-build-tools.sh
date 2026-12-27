#!/bin/bash
# Optional, Linux x64 only. All downloaded SDKs stay inside the source tree.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
mkdir -p .tmp/tools
cd .tmp/tools
[[ "$(uname -m)" = x86_64 && "$(uname -s)" = Linux ]] || { echo '仅适用于 Linux x64 构建机'; exit 1; }
get(){
  local file=$1 sha=$2 url=$3
  if [[ ! -f $file ]]; then
    curl --fail --location --proto '=https' --tlsv1.2 --retry 3 -o "$file.tmp" "$url"
    echo "$sha  $file.tmp" | sha256sum -c -
    mv "$file.tmp" "$file"
  fi
  echo "$sha  $file" | sha256sum -c -
}
case "${1:-}" in
android)
  echo '请确认你有权使用所选 Android SDK 和 JDK，参阅 docs/Build.md'
  get jdk.tgz bb8a93f9ae6e7a693b2b721e85dbeff26ae1a77447985a8d7afcdd9c7cf6222e 'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jdk_x64_linux_hotspot_21.0.13.1_2.tar.gz'
  get android-build.zip bd3a4966912eb8b30ed0d00b0cda6b6543b949d5ffe00bea54c04c81e1561d88 https://dl.google.com/android/repository/build-tools_r35_linux.zip
  get android-platform.zip 0988cacad01b38a18a47bac14a0695f246bc76c1b06c0eeb8eb0dc825ab0c8e0 https://dl.google.com/android/repository/platform-35_r02.zip
  get zxing.jar 71de5d89341b5fcf5dd89da7f44e84d825d0e084cdf3ec77c9abe26b0f0ceb13 https://repo.maven.apache.org/maven2/com/google/zxing/core/3.5.4/core-3.5.4.jar
  get zxing.LICENSE 3f62881f0566227a24b12e5a754cc79f39aaa94883038e95c94812e1f50af42f https://raw.githubusercontent.com/zxing/zxing/zxing-3.5.4/LICENSE
  get json.jar 3ea61b2a06e31edf1c91134fe9106b0ebb16628be169f3db75bc7a2b06b45796 https://repo.maven.apache.org/maven2/org/json/json/20250517/json-20250517.jar
  mkdir -p jdk sdk/{build-tools,platforms}
  test -x jdk/bin/javac || tar -xzf jdk.tgz --strip-components=1 --no-same-owner -C jdk
  test -x sdk/build-tools/android-15/aapt2 || unzip -oq android-build.zip -d sdk/build-tools
  test -f sdk/platforms/android-35/android.jar || unzip -oq android-platform.zip -d sdk/platforms
  ;;
mac|windows|desktop|desktop-test)
  version=45.8.2
  electron(){
    local name="electron-v$version-$1.zip"
    get "$name" "$2" "https://github.com/electron/electron/releases/download/v$version/$name"
  }
  if [[ $1 == desktop-test ]]; then
    electron linux-x64 fac4e412c83c71d4fe78c098aba46486db84e76e7511bce28dfe914ee2c737a3
    test -x electron-linux/electron || unzip -oq "electron-v$version-linux-x64.zip" -d electron-linux
    exit
  fi
  if [[ $1 != windows ]]; then
    electron darwin-arm64 4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e
    electron darwin-x64 5f24b6b10fdc4c40ca1ff4927cc4f7f29a3743f63230a4970d10c282f5b8ab2f
    get rcodesign.tar.gz dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002 'https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign%2F0.29.0/apple-codesign-0.29.0-x86_64-unknown-linux-musl.tar.gz'
    test -x rcodesign || tar xfz rcodesign.tar.gz --no-same-owner --strip-components=1 --wildcards '*/rcodesign'
  fi
  [[ $1 == mac ]] && exit 0
  electron win32-x64 995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3
  electron win32-arm64 5d12016a128e277d8f765daccd6102ceae349f526b6f77879fb7b75fe8a55e94
  get nsis.deb e6eb6ffb70f0df09e95dedb2d2cf55ad3c2679f7c2ae357d0c00cc4c83178690 https://deb.debian.org/debian/pool/main/n/nsis/nsis_3.11-1_amd64.deb
  get nsis-common.deb 103a3284c1a5356efa0aba90fdfc391c3cde8e7df8726377cef0f98471584047 https://deb.debian.org/debian/pool/main/n/nsis/nsis-common_3.11-1_all.deb
  mkdir -p nsis
  test -x nsis/usr/bin/makensis || dpkg-deb -x nsis.deb nsis
  test -d nsis/usr/share/nsis/Include || dpkg-deb -x nsis-common.deb nsis
  ;;
*) echo '用法 ./scripts/fetch-build-tools.sh android | mac | windows | desktop | desktop-test'; exit 1;;
esac
