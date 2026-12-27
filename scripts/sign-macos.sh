#!/bin/bash
# Sign a clean cross-build on the release Mac, submit, staple and verify both ZIPs.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
[[ "$(uname -s)" == Darwin ]] || { echo 'macOS and Xcode are required.' >&2; exit 1; }
: "${HELIU_MAC_IDENTITY:?Choose a Developer ID Application identity from Keychain}"
: "${HELIU_NOTARY_PROFILE:?Provide the name of a notarytool keychain profile}"
: "${HELIU_INPUT_SHA256:?Use the input list digest from the trusted build}"
[[ "$HELIU_MAC_IDENTITY" =~ ^Developer\ ID\ Application:\ .+\ \([A-Z0-9]{10}\)$ ]] || { echo 'Expected Developer ID Application.' >&2; exit 1; }
identity="$HELIU_MAC_IDENTITY"
team=${identity##*(}
team=${team%)}
security find-identity -v -p codesigning | grep -F "\"$identity\"" >/dev/null || { echo 'Signing identity unavailable.' >&2; exit 1; }
for tool in codesign ditto file plutil spctl node python3 xcrun; do command -v "$tool" >/dev/null; done
xcrun --find notarytool >/dev/null
xcrun --find stapler >/dev/null
node scripts/desktop-signing.mjs check macos
version=$(node -p 'require("./package.json").version')
output="$PWD/dist/signed-macos"
mkdir "$output"
scratch=$(mktemp -d "${TMPDIR:-/tmp}/heliu-sign.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
entitlements="$PWD/clients/desktop/hardened.plist"
plutil -lint "$entitlements"
sign_item(){
  local item=$1
  shift
  codesign --force --sign "$identity" --options runtime --timestamp "$@" "$item"
}
verify_bundle(){
  local app=$1
  codesign --verify --deep --strict --verbose=2 "$app"
  codesign -dv --verbose=4 "$app" 2>&1 | grep -Fx "TeamIdentifier=$team" >/dev/null
  codesign -dv --verbose=4 "$app" 2>&1 | grep -F 'Timestamp=' >/dev/null
}
verify_ticket(){
  verify_bundle "$1"
  xcrun stapler validate "$1"
  spctl --assess --type execute --verbose=2 "$1"
}
for arch in arm64 x64; do
  name=Heliu-macOS-$arch.zip
  work=$scratch/$arch
  mkdir "$work"
  ditto -x -k "dist/clients/$name" "$work"
  app=$work/Heliu.app
  plist=$app/Contents/Info.plist
  [[ $(plutil -extract CFBundleIdentifier raw -o - "$plist") == dev.heliu.room ]]
  [[ $(plutil -extract CFBundleShortVersionString raw -o - "$plist") == "$version" ]]
  machine=arm64
  [[ "$arch" != x64 ]] || machine=x86_64
  [[ $(xcrun lipo -archs "$app/Contents/MacOS/Heliu") == "$machine" ]]
  # Walk inside out. Sign libraries, command-line tools, helper apps and
  # frameworks before signing the outer bundle. Never sign with --deep.
  find "$app/Contents/Frameworks" -depth -print0 > "$work/components"
  while IFS= read -r -d '' item; do
    [[ ! -L "$item" ]] || continue
    if [[ -f "$item" ]]; then
      case "$item" in
        */Contents/MacOS/*) continue ;;
        *.dylib|*.so|*.node) sign_item "$item" ;;
        *) if [[ -x "$item" ]] && [[ "$(file -b "$item")" == *Mach-O* ]]; then sign_item "$item"; fi ;;
      esac
    elif [[ -d "$item" ]]; then
      case "$item" in
        *.app) sign_item "$item" --entitlements "$entitlements" ;;
        *.xpc|*.framework) sign_item "$item" ;;
      esac
    fi
  done < "$work/components"
  sign_item "$app" --entitlements "$entitlements"
  verify_bundle "$app"
  ditto -c -k --keepParent "$app" "$work/submission.zip"
  xcrun notarytool submit "$work/submission.zip" --keychain-profile "$HELIU_NOTARY_PROFILE" \
    --wait --timeout 45m --output-format json >"$work/result.json"
  if [[ $(plutil -extract status raw -o - "$work/result.json") != Accepted ]]; then
    echo 'Notarization was not accepted. Use notarytool history and log with the same Keychain profile.' >&2
    exit 1
  fi
  xcrun stapler staple "$app"
  verify_ticket "$app"
  # Do not publish local Finder metadata, extended attributes or submission logs.
  python3 scripts/archive.py "$app" "$output/$name"
  ditto -x -k "$output/$name" "$work/test"
  verify_ticket "$work/test/Heliu.app"
done
node scripts/desktop-signing.mjs receipt macos
echo 'Both macOS archives signed, notarized, stapled and rechecked.'
