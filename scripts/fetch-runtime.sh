#!/bin/bash
# Only archives which matched the upstream signed SHASUMS for v24.24.0 are used.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
mkdir -p .tmp/tools
cd .tmp/tools
for arch in x64 arm64; do
  folder=node-v24.24.0-linux-$arch
  archive=$folder.tar.xz
  sha=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17
  if [[ $arch = arm64 ]]; then sha=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31; fi
  if [[ ! -f "$archive" ]]; then
    curl --fail --location --proto '=https' --tlsv1.2 --retry 3 -o "$archive.tmp" "https://nodejs.org/dist/v24.24.0/$archive"
    echo "$sha  $archive.tmp" | sha256sum -c -
    mv "$archive.tmp" "$archive"
  fi
  echo "$sha  $archive" | sha256sum -c -
  tar --no-same-owner -xJf "$archive" "$folder/bin/node" "$folder/LICENSE"
done
