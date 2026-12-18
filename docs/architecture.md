# Architecture

The local engineering build includes the three app adapters, shared host, unified MCP server, model profiles, optional LMMS plugin and desktop shell. See the [verification and release status](../README.md#verification-and-release-status) for remaining live checks.

## Desktop boundary

The React application renders a local Vite bundle inside a Tauri WebView. Requests go through a Rust command restricted to specific host paths, verbs and ID formats. A single child process starts on first use. Node opens a loopback port and passes a per-launch owner token through an anonymous pipe. Only the native client attaches it to requests. The standalone terminal host remains the separate entry point for a shared MCP session.

The host owns profiles, credentials, jobs, approvals and song files. Studio refreshes activity while jobs run, reads completed revisions back through the host and keeps earlier revisions available. Closing the desktop releases the child input pipe and drains the host. A disconnected client never automatically replays an edit.

## Pieces

```text
Snoop.app (Tauri 2)                         MCP clients (Claude Code, LM Studio, …)
  apps/studio  chat, revisions, approvals          │ stdio
  apps/desktop keychain, permissions, sidecar      │
        │ loopback HTTP + per-launch token          ▼
        └──────────────► snoop-host ◄────────── snoop-mcp (all toolsets + snoop_*)
                          │ Spiderman Engine        snoop-garageband-mcp / snoop-lmms-mcp / snoop-akai-mcp
                          │ policies, receipts      (one app each)
                          ▼
          providers: garageband · lmms · akai · song
             │              │             │
      @snoop/ax        LMMS CLI +     @snoop/midi (CoreMIDI, "Snoop" virtual port)
      (Accessibility,  .mmp files,    MPK mini IV, MPC Beats files
       Swift helper)   GPL bridge*
```

\* The [GPL bridge](../bridges/lmms-bridge/README.md) runs in the LMMS process. The server uses one request and reply per private Unix socket connection. The plugin dispatches on the LMMS GUI thread. The host classifies inspection and parameter or automation reads as read-only and asks for approval on all ten other live tools.

| Package | Role |
| --- | --- |
| `@snoop/song` | Song schema (tempo map, meter, PPQ, parts, integer ticks), revision folders, manifests, hashes |
| `@snoop/midi` | Standard MIDI files (`@tonejs/midi`), live ports and the "Snoop" virtual port (`@julusian/midi`); panic on every stop |
| `@snoop/ax` | macOS Accessibility: menu map, element search, click, set value, actions, windows, screenshots; prebuilt Swift helper |
| `snoop-garageband-mcp` | GarageBand tools (`gb_*`), built on yuta-ron's server with the other GarageBand projects merged in |
| `snoop-lmms-mcp` | LMMS tools (`lmms_*`), built on Sarutobi's server with ZipseLu's tools ported in. Runs today as a stdio server; see [its notes](../packages/lmms-mcp/SNOOP.md) |
| `snoop-akai-mcp` | MIDI, MPK mini IV, MPC files and MPC Beats tools (`akai_*`), ported from jeffwoods, plus Droplets |
| `@snoop/models` | OpenAI-compatible and Anthropic adapters, profile settings, capability probe, chat and slash commands |
| `snoop-host` | Spiderman engine with Snoop providers; loopback API for the app |
| `snoop-mcp` | Every tool, toolsets, and the cross-app `snoop_*` tools |

The [host](host.md) loads each app registry in a worker thread with a separate environment. The unified stdio server can use an embedded host or the scoped client of a shared host. The [local API](../contracts/host-api.json) reserves approval, cancellation and policy administration for the owner. The standalone servers remain independent entry points.

## Model access

The [chat runner](models.md) is part of the local host. A trusted caller selects a profile and sends a user message to the owner API. A successful probe admits structured tool requests for that profile. The runner validates the whole batch, then submits each operation to the same dispatcher that serves MCP. Approval, model setup and Keychain operations have no tool descriptors.

The host handles owner slash commands before contacting a provider. Only structured calls enter dispatch from a model. Tool results are data. A text response that looks like a command remains display text.

## A tool call

1. A client calls a tool, either from the in-app chat or over MCP.
2. The host validates against the enabled operation's schema and submits the request to Spiderman with the effective risk level.
3. The engine applies the owner's standing policies. A write or destructive action that needs approval waits; only the owner can approve it through the local API. The desktop review sheet fetches the trusted preview separately and submits its input digest on approval.
4. The provider runs the action. It reads the app's state back first, because the MPK's DAW mode or the owner can change GarageBand between calls.
5. The result and a receipt are recorded. If a UI action cannot be confirmed, the outcome is `unknown_outcome`; Snoop inspects it rather than retrying.

Spiderman allows one running action per connection with a 120-second lease. Renders, exports and live recording therefore run as `start` and `status` pairs and never hold the lease.

## Songs and revisions

```text
~/Music/Snoop/<song>/
  rev-001/  song.json  manifest.json  parts/*.mid  audio/*.wav  takes/
  rev-002/  …
  transfers/rev-001/<target>-<unique>/  manifest.json  sequence.mid  …
```

- A revision is never changed after it is written. Each change makes the next one.
- The manifest marks each part as **editable MIDI**, **committed audio** (for example a GarageBand track export) or **missing**.
- Transfers to GarageBand, LMMS and MPC Beats are recorded with hashes. Stem sets are checked to add back up to the mix.

## Toolsets

`snoop-mcp` starts with the **core** toolsets and four meta tools:

- `snoop_list_toolsets`
- `snoop_enable_toolset`
- `snoop_search_tools`
- `snoop_call_tool`

Enabling a toolset sends `tools/list_changed`. Clients that ignore list changes can still reach every tool through `snoop_call_tool`, with the same schema and checks. **Owner-opt-in** toolsets (network services and downloaded models) stay hidden until the owner turns them on.

The per-app catalogue includes planned names and is in [tool-catalogue.md](tool-catalogue.md), generated from [`contracts/parity-map.json`](../contracts/parity-map.json).

## Trust boundaries

- **Loopback only.** The host listens on `127.0.0.1` and requires a per-launch token. Nothing listens on the network.
- **Approval stays with the owner.** It is never an MCP tool, so a model cannot approve its own action.
- **Content is data.** App UI text, files, MIDI and tool results cannot grant permissions.
- **One permission holder.** The Accessibility and Automation permissions belong to the signed Snoop.app. The Swift helper ships prebuilt and signed.
- **Secrets in the keychain.** Each upstream tool gets only the environment variables it needs, never the whole parent environment.
