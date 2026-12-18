#!/bin/bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Compile only. Never write into the installed application.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
app="${LMMS_APP:-/Applications/LMMS.app}/Contents"
out="${BRIDGE_BUILD:-$PWD/build}"
lm="${LMMS_SOURCE:-$out/lm}"
qt="${QT5_HEADERS:-$out/qt}"
mkdir -p "$out"
[[ $(uname -sm) == 'Darwin arm64' ]] || { echo 'Requires an Apple silicon Mac' >&2; exit 2; }
strings "$app/MacOS/lmms" | grep -Fx '1.3.0-alpha.2' >/dev/null || { echo 'Expected LMMS 1.3.0-alpha.2' >&2; exit 2; }
otool -L "$app/MacOS/lmms" | grep 'QtCore.*current version 5.15.19)' >/dev/null || { echo 'Expected Qt 5.15.19' >&2; exit 2; }

fetch() {
  local dest=$1 sum=$2 url=$3
  shift 3
  if [[ ! -f "$dest" ]]; then
    curl --fail --show-error --location --retry 2 "$@" "$url" -o "$dest.part"
    mv "$dest.part" "$dest"
  fi
  echo "$sum  $dest" | shasum -a 256 -c -
}

if [[ -z "${LMMS_SOURCE:-}" ]]; then
  fetch "$out/lm.tar.gz" 711c3c56aa94f0209e50ba1bfe592734c1a17e02498ac8089a6a7d0fbd17685a \
    https://codeload.github.com/LMMS/lmms/tar.gz/refs/tags/v1.3.0-alpha.2
  mkdir -p "$lm"
  tar xf "$out/lm.tar.gz" -C "$lm" --strip-components 1 --include '*/include/*'
fi
if [[ -z "${QT5_HEADERS:-}" ]]; then
  hash=649b3d8494ceb7a957a2806451b7fc6661ea2a9fbbdd63e1174a853b4f932226
  fetch "$out/qt.tar.gz" "$hash" "https://ghcr.io/v2/homebrew/core/qt/5/blobs/sha256:$hash" \
    -H 'Authorization: Bearer QQ=='
  mkdir -p "$qt"
  tar xf "$out/qt.tar.gz" -C "$qt" --strip-components 2 --include '*/lib/*.framework/Versions/5/Headers*'
fi
# Reconstruct the generated platform/export definitions used by public LMMS headers.
printf '%s\n' '#define LMMS_BUILD_APPLE' '#define LMMS_HOST_ARM64' '#define LMMS_HAVE_UNISTD_H' > "$out/lmmsconfig.h"
echo '#define LMMS_EXPORT __attribute__((visibility("default")))' > "$out/lmms_export.h"
mkdir -p "$out/headers"
flags=(-std=c++20 -arch arm64 -O2 -Wall -Wextra -DQT_NO_DEBUG -DNDEBUG -fvisibility=hidden
  -I"$out" -I"$out/headers" -isystem "$lm/include" -isystem "${BREW_PREFIX:-/opt/homebrew}/include"
  -F"$app/Frameworks" -bundle -bundle_loader "$app/MacOS/lmms")
for mod in QtCore QtGui QtWidgets QtXml QtNetwork; do
  src="$qt/lib/$mod.framework/Versions/5/Headers"
  test -d "$src" || { echo "Missing $mod headers at $src" >&2; exit 2; }
  ln -sfn "$src" "$out/headers/$mod"
  flags+=(-isystem "$src" -framework "$mod")
done
plugin="$out/libsnoopbridge.so"
xcrun clang++ "${flags[@]}" AgentBridge.cpp PipeServer.cpp BridgeCommands.cpp -o "$plugin"
codesign --force --sign - "$plugin"
file "$plugin"
