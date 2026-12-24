#!/bin/bash
# Start only when explicitly invoked by the owner. No installed app is modified.
set -euo pipefail
umask 077
here="$(cd "$(dirname "$0")" && pwd -P)"
app="$here/Snoop.app"
bridge="$here/Bridge"
if [[ ! -d "$app" ]]; then
  app="$here/../apps/desktop/src-tauri/target/release/bundle/macos/Snoop.app"
  bridge="$here/../bridges/lmms-bridge/build"
fi
lmms="/Applications/LMMS.app/Contents/MacOS/lmms"
snoop="$app/Contents/MacOS/snoop-desktop"
if [[ ! -x "$lmms" || ! -x "$snoop" || ! -f "$bridge/libsnoopbridge.so" ]]; then
  echo "This launcher needs Snoop.app, the locally built bridge and LMMS in Applications." >&2
  exit 1
fi
# Refuse incompatible native ABIs before telling LMMS about the plug-in.
if ! /usr/bin/strings "$lmms" | /usr/bin/grep -Fx '1.3.0-alpha.2' >/dev/null ||
   ! /usr/bin/otool -L "$lmms" | /usr/bin/grep 'QtCore.*current version 5.15.19)' >/dev/null; then
  echo "This bridge requires LMMS 1.3.0-alpha.2 with Qt 5.15.19. Neither app was launched." >&2
  exit 2
fi
/usr/bin/codesign --verify --strict --deep "$app"
/usr/bin/codesign --verify "$bridge/libsnoopbridge.so"
if [[ "$#" -eq 1 && "$1" == --check ]]; then
  echo "Found LMMS. Verified local Snoop and bridge signatures. Nothing launched."
  exit 0
fi
if [[ "$#" -ne 0 ]]; then echo "Use --check or no arguments." >&2; exit 2; fi
if /usr/bin/pgrep -x -u "$UID" 'lmms|snoop-desktop' >/dev/null; then
  echo "Save your work and quit LMMS and Snoop before starting a shared session." >&2
  exit 1
fi
export LMMS_WORKSPACE="${LMMS_WORKSPACE:-${SNOOP_SONGS_DIR:-$HOME/Music/Snoop}/lmms}"
[[ "$LMMS_WORKSPACE" == /* ]] || { echo "Use an absolute LMMS workspace." >&2; exit 1; }
mkdir -p "$LMMS_WORKSPACE"
session="$(mktemp -d /private/tmp/snoop-session.XXXXXXXX)"
export SNOOP_LMMS_BRIDGE_SOCKET="$session/live.sock"
LMMS_PLUGIN_DIR="$bridge" "$lmms" >"$session/lmms.log" 2>&1 &
pid=$!
for ((i=0;i<300;i++)); do
  if [[ -S "$SNOOP_LMMS_BRIDGE_SOCKET" ]]; then
    echo "Open a saved project in each app, then choose Sessions in Snoop."
    exec "$snoop"
  fi
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.1
done
echo "Bridge unavailable. Check Tools → Snoop LMMS Bridge and $session/lmms.log." >&2
exit 1
