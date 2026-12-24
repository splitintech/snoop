# Snoop LMMS Bridge

This optional GPL-2.0-or-later tool plugin runs inside LMMS on Apple silicon. Snoop's MIT server sends JSON over a Unix socket. The plugin edits the open project in memory. Save in LMMS to keep the changes. For file-based edits, use the regular LMMS tools and `lmms_open_in_lmms` to open a copy.

## Build and test locally

Use LMMS 1.3.0-alpha.2 for arm64 with Qt 5.15.19, Xcode Command Line Tools and the libsamplerate and libsndfile development headers. The default Homebrew prefix is `/opt/homebrew`. Set `BREW_PREFIX` for a different installation. Run from the Snoop repository root with Node 24.13 or later 24.x.

```sh
npm ci
npm run build
npm run build:bridge
npm run qualify:bridge
```

The native build checks the installed app, verifies SHA-256 hashes of the LMMS and Qt header archives, links against that app and ad hoc signs `bridges/lmms-bridge/build/libsnoopbridge.so`. The build directory is ignored. Subsequent builds reuse the downloads. For offline builds supply absolute paths in `LMMS_SOURCE` and `QT5_HEADERS` to the matching extracted LMMS and Qt framework trees. Set `LMMS_APP` to use an alternate app bundle for compilation and qualification. Use matching versions because the plugin accesses in-process C++ models.

Qualification opens a new GUI process with its own configuration, dummy audio and MIDI, test song and socket. It exercises all 13 tools over MCP, checks the host approval flow and compares the original song bytes. It closes only that test process. A logged-in graphical session is required. The normal npm build and test suite work without this plugin.

## Start a live session

Launch from the repo root. Use a separate socket directory for each instance. Set `LMMS_WORKSPACE` to the same absolute path for Snoop and LMMS so both can check instrument files.

```sh
export LMMS_WORKSPACE="$HOME/Music/Snoop/lmms"
mkdir -p "$LMMS_WORKSPACE"
session=$(mktemp -d /private/tmp/snoop-lmms.XXXXXXXX)
export SNOOP_LMMS_BRIDGE_SOCKET="$session/live.sock"
LMMS_PLUGIN_DIR="$PWD/bridges/lmms-bridge/build" \
  /Applications/LMMS.app/Contents/MacOS/lmms >"$session/lmms.log" 2>&1 &
node packages/lmms-mcp/server.mjs
```

Use the same two exported variables in the MCP client's server configuration or when launching `npm run local`. An already-running process needs to restart to inherit them. Open **Tools → Snoop LMMS Bridge** in the new LMMS window to check the endpoint. No changes to the installed app bundle are needed. Quit that LMMS instance to stop the listener. After a crash, create a fresh directory. The plugin refuses to replace an existing path.

1. Run `lmms_live_inspect` with `{"view":"project"}`, then `{"view":"arrangement"}`. Check the song, its `project_token`, track and clip indices. Refresh after loading or rearranging. Indices are zero-based and can change during manual edits.
2. Use `lmms_live_transport` for play, pause, stop or seek. Seek positions are ticks. Check the playback level before starting. Playback uses the existing master volume.
3. Pass the token to edit a track, clip, note list or effect. For example, `lmms_live_update_track` accepts `{"project_token":"<current token>","track_index":0,"volume":80}`. Note keys are MIDI pitches. An empty replacement clears the clip. Duplicate indistinguishable effects are refused.
4. Discover `model_id` and native ranges with `lmms_live_parameters` before setting values. Read model IDs again after changing a plugin. Automation points are offsets in ticks within the clip. Use `mode` of `replace` or `upsert` when editing points.
5. Load only trusted presets and samples. The plugin accepts workspace basenames for XPF, WAV, OGG, FLAC, SF2, GIG and XIZ when the corresponding native loader is available. The response identifies the selected instrument. LMMS's sample loader gives no decode result, so audition the sample in LMMS.
6. Inspect the result before saving. The saved-file `lmms_undo` history excludes live actions. A lost acknowledgement means the command may already have executed. Inspect the current state before retrying.

## Protocol and permissions

Each connection carries one UTF-8 JSON line, for example `{"cmd":"get_project_info","args":{}}` followed by a newline. The response has `ok` and either result fields or an `error`. Requests and responses are limited to 64 KiB and 16 MiB including the newline. The deadline is five seconds. The server validates commands and arguments independently and dispatches on the LMMS GUI thread. There is no generic shell, file-save, TCP or plugin-install command.

Use a private directory owned by your account (0700), an absolute path under 104 UTF-8 bytes, and a local socket (0600). The plugin checks peer UID. Other processes running as the same user can send commands if they know the socket path. The standalone server and direct socket calls bypass the Snoop host approval interface. Use the host for approval prompts and keep the socket private. The listener stays disabled when `SNOOP_LMMS_BRIDGE_SOCKET` is unset.

## Source and distribution

Copyright (C) 2026 Jx9x. Based on [Agent Bridge at 5e6f57b](https://github.com/Jx9x/lmms-mcp-bridge/tree/5e6f57b1c3dc63c3330b559633b2a565a3557ceb/plugin/agentbridge). `CommandSchema.h` and [LICENSE](LICENSE) are from that revision. On 2026-12-18 the Snoop port replaced the Windows pipe implementation with `QLocalServer` and adapted the tool entry point, model access, validation and selected commands to LMMS 1.3. The timeline signal compatibility functions use the host Qt metaobject.

The build uses [LMMS 1.3.0-alpha.2](https://github.com/LMMS/lmms/tree/v1.3.0-alpha.2) headers, [Qt 5.15.19](https://github.com/qt/qtbase) headers from the Homebrew arm64 Tahoe bottle, and the installed LMMS executable and frameworks. Their respective licences apply. Keep this GPL source separate from npm workspaces. **Binary distribution requires legal review.** No binary is included in the repository or release process.
