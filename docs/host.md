# Running Snoop locally

After the repository setup (`npm ci`, `npm run build:helper`, `npm run build`), run `npm run doctor`. It checks app versions, helpers, MIDI ports, installed instruments and current permissions with temporary in-memory state. It never opens a project, records a take, grants permissions or creates Keychain entries. Review the individual readiness results. On macOS, allow the process running Snoop in System Settings under Privacy & Security → Accessibility for GarageBand control, Automation for Apple events and Screen & System Audio Recording for screenshots. Repeat the check from the same launcher. The [desktop app](../README.md#desktop-app) has separate permission onboarding and an approval sheet for its own managed host. Only one host can own the same state directory at a time.

## Start a shared host

1. Run `npm run local` in a private interactive terminal. The host binds to an available IPv4 loopback port. It prints the URL and two generated tokens to that terminal. Each token is private to this session. Keep the owner credential out of MCP clients and chat.
2. Configure the MCP launcher to run `node /absolute/path/to/snoop/packages/snoop-mcp/dist/server.js` with just the port number in `SNOOP_PORT` and the **scoped** token in `SNOOP_MCP_TOKEN`. Keep the usual OS environment (PATH, HOME). All connected clients share receipts and owner decisions. Each has its own enabled toolsets.
3. Use the owner API below to review requests. Stop the host with Ctrl-C. Restarting cancels outstanding proposals and marks interrupted work as uncertain. Inspect the app, recording and output folders before deciding how to proceed.

A native launcher can supply fresh random `SNOOP_LOCAL_TOKEN` and `SNOOP_MCP_TOKEN` values directly to the host, plus an optional `SNOOP_PORT`. Use different values of 32–256 URL-safe characters, for example 32 random bytes encoded as hex. Noninteractive local startup requires the owner token. Generated secrets never go to redirected output.

For a single stdio session, omit `SNOOP_MCP_TOKEN`. The server starts its own host. With no owner endpoint, approval requests stay pending. To expose a review endpoint in this mode, the trusted launcher can set a fresh `SNOOP_LOCAL_TOKEN` and a port. Prefer the separate host when another program manages the MCP client. Never give a model a shell in the owner process or pass it owner credentials. Only one process can own a persistent database.

## Inspect and decide

The [OpenAPI contract](../contracts/host-api.json) describes each request. Use a native HTTP client and `Authorization: Bearer <token>`. Hosts other than the bound IPv4 address and port, browser Origin headers and non-JSON POSTs are refused. The request limit is 4 MiB. Scoped credentials allow only `GET /v1/tools` and `POST /v1/call`. All other routes require the owner.

For example, in a separate private terminal using zsh, enter the printed port and the owner token when prompted. These commands keep the token out of command-line arguments.

```zsh
read 'port?Local port > '
read -s 'owner?Owner token > '
echo
snoop_owner_request() {
  printf 'Authorization: Bearer %s\n' "$owner" | curl --fail-with-body --silent --show-error \
    --header @- --header 'Content-Type: application/json' "http://127.0.0.1:$port/v1/$1" "${@:2}"
}
snoop_owner_request actions
read 'id?Receipt ID > '
snoop_owner_request "actions/$id/preview"
```

Check the operation, destination, risk and exact input yourself. Use the digest from the trusted preview. To approve that proposal, run the following.

```zsh
read 'digest?Reviewed inputDigest > '
snoop_owner_request "actions/$id/approve" --data "{\"inputDigest\":\"$digest\"}"
snoop_owner_request "actions/$id"
unset owner
```

To reject an undispatched proposal instead, use `snoop_owner_request "actions/$id/cancel" --data '{}'` before unsetting the token. Running work cannot be cancelled through this route. Transport, playback and panic tools retain their app-specific behavior and risk checks.

`POST /v1/policies` accepts a single eligible write tool, exact resources (song IDs or MIDI ports), an expiry in Unix milliseconds up to 30 days away, and a budget of 1–1000 actions. The tool descriptor gives its `resourceKey`. Missing ports and unmatched resources require review. Use `GET /v1/policies` and `DELETE /v1/policies/{id}` to inspect and revoke grants. Destructive operations, including output replacement, always require individual approval.

## Model access

The owner can use [model profiles, chat and slash commands](models.md) through this host. The scoped credential cannot set a model, read its settings, post messages or invoke the owner command interface. In particular, external MCP clients do not need the owner's model credentials.

## Use the tools

The MCP list starts with each available core set and four discovery tools. `snoop_list_toolsets` reports counts. `snoop_search_tools` takes a query and returns schemas. `snoop_enable_toolset` takes a toolset such as `lmms.notes` and emits `notifications/tools/list_changed` on change. Clients with a static list can use `snoop_call_tool` with `name`, `arguments` and optional `idempotencyKey`. Direct calls can supply the same key as `_meta["snoop/idempotencyKey"]`. Both paths validate the same inputs and enforce the same owner settings. Discovery operates on the local catalogue. Every provider or song action has a Spiderman receipt. There are no approval tools.

1. Call `snoop_capabilities` and `snoop_list_songs`. To edit, call `snoop_inspect_song` with `songId` and numeric `revision`.
2. Call `snoop_plan` with a full song and the latest `baseRevision` for an edit. Omit the base for a new song. An example new song follows.

```json
{
  "song": {
    "schema": "snoop.song/1", "id": "first-take", "title": "First take",
    "tempos": [{"tick": 0, "bpm": 120}],
    "meters": [{"tick": 0, "numerator": 4, "denominator": 4}],
    "lengthTicks": 1920,
    "parts": [{"kind": "midi", "id": "keys", "name": "Keys", "channel": 0,
      "notes": [{"tick": 0, "duration": 480, "pitch": 60, "velocity": 80}]}]
  }
}
```

3. Review `result`. Pass its `planId` to `snoop_apply_to_copy`. A receipt with `state: running` has a job ID equal to its receipt ID. Pass `{"id":"…"}` to `snoop_status` and inspect the **inner receipt** in `result`. The outer receipt describes the status query. Stop polling on success, failure, cancellation or uncertainty. An approval request needs the owner.
4. Use `snoop_export` with `{"songId":"first-take","revision":1,"format":"midi"}`. Use `mix` or `stems` to render through LMMS. Rendered WAVs and transfer manifests are saved alongside the immutable revisions under `<song>/transfers/rev-NNN/`. LMMS projects remain in its workspace. Inspect the alignment and residual report. For projects containing imported audio, both `mix` and `stems` produce native solos for verification. This requires additional time and disk space. The host checks for silence, short differences and missing source audio. See [audio verification](verification.md#audio-and-native-app-checks). A silent mix cannot establish reconstruction. A residual above −60 dB can reflect mute states, effects or master processing.
5. For a new transfer, send the latest `songId` and `revision` to `snoop_send_to_garageband` (MIDI into a new project), `snoop_send_to_lmms` (MIDI and aligned audio) or `snoop_send_to_mpc` (an import bundle with one to eight MIDI tracks and up to two audio parts). Specify `partIds` to select stems or exclude doubled parts. MIDI-only routes report omitted audio. Repeating the same application, export or send returns the original receipt. After inspection, supply a new explicit idempotency key for a deliberate new transfer.
6. For capture use `snoop_capture_from_akai` with a source revision, exact input `port` and `durationSeconds` from 0.1 to 180. The new revision retains raw messages and two MIDI takes. Set `useGroove` to add the quantized take to the song. For GarageBand use `snoop_collect_from_garageband` with the revision and `expected` project name and path from the open project. Stop playback, recording and Cycle first. The result adds committed audio while retaining editable parts.

## Storage and configuration

The default songs folder is `~/Music/Snoop` (`SNOOP_SONGS_DIR`). The app workspace overrides are `GARAGEBAND_MCP_DIR`, `SNOOP_AKAI_DIR` and `LMMS_WORKSPACE`. Keep state and app workspaces separate from individual revisions. Set toolset and network opt-ins on the host before startup. A provider allowlist can disable a dependency of a transfer. A missing dependency fails the operation.

The default database is `~/Library/Application Support/Snoop/host.sqlite` (`SNOOP_STATE_DIR` changes the directory). The encryption key is stored in the macOS Keychain under a profile derived from that directory. Receipts and policy metadata persist. Encrypted inputs, outputs, errors and plans expire after 24 hours. Song and app files have their own lifetime. `SNOOP_EPHEMERAL=1` uses memory for host state and a random key. It still writes song and app files, so use a disposable songs folder during testing. Run `npm run qualify:host` for a temporary end-to-end check with the installed LMMS executable.
