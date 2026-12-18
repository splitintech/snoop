# Architecture

*Status: design. Phase 0, the shared libraries (`@snoop/song`, `@snoop/midi`, `@snoop/ax`) and `snoop-lmms-mcp` are built; everything else on this page is planned. See the build status in the [README](../README.md#verification-and-release-status).*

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

\* The LMMS live bridge is a separate GPL program reached over a local socket (Phase 7).

| Package | Role |
| --- | --- |
| `@snoop/song` | Song schema (tempo map, meter, PPQ, parts, integer ticks), revision folders, manifests, hashes |
| `@snoop/midi` | Standard MIDI files (`@tonejs/midi`), live ports and the "Snoop" virtual port (`@julusian/midi`); panic on every stop |
| `@snoop/ax` | macOS Accessibility: menu map, element search, click, set value, actions, windows, screenshots; prebuilt Swift helper |
| `snoop-garageband-mcp` | GarageBand tools (`gb_*`), built on yuta-ron's server with the other GarageBand projects merged in |
| `snoop-lmms-mcp` | LMMS tools (`lmms_*`), built on Sarutobi's server with ZipseLu's tools ported in. Runs today as a stdio server; see [its notes](../packages/lmms-mcp/SNOOP.md) |
| `snoop-akai-mcp` | MIDI, MPK mini IV, MPC files and MPC Beats tools (`akai_*`), ported from jeffwoods, plus Droplets |
| `@snoop/models` | OpenAI-compatible and Anthropic adapters, tool-calling probe |
| `snoop-host` | Spiderman engine with Snoop providers; loopback API for the app |
| `snoop-mcp` | Every tool, toolsets, and the cross-app `snoop_*` tools |

The three per-app packages export their tools as a library as well as a server. `snoop-mcp` and `snoop-host` load them in process, so every call takes the same path through the engine.

## A tool call

1. A client calls a tool, either from the in-app chat or over MCP.
2. `snoop-mcp` validates the input against the tool's schema and hands it to the Spiderman engine with the tool's risk level.
3. The engine applies the owner's standing policies. A write or destructive action that needs approval waits; Snoop.app shows it, and only the owner can approve it.
4. The provider runs the action. It reads the app's state back first, because the MPK's DAW mode or the owner can change GarageBand between calls.
5. The result and a receipt are recorded. If a UI action cannot be confirmed, the outcome is `unknown_outcome`; Snoop inspects it rather than retrying.

Spiderman allows one running action per connection with a 120-second lease. Renders, exports and live recording therefore run as `start` and `status` pairs and never hold the lease.

## Songs and revisions

```text
~/Music/Snoop/<song>/
  rev-001/  song.json  manifest.json  parts/*.mid  audio/*.wav  exports/
  rev-002/  …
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

The full list is in [tool-catalogue.md](tool-catalogue.md), generated from [`contracts/parity-map.json`](../contracts/parity-map.json).

## Trust boundaries

- **Loopback only.** The host listens on `127.0.0.1` and requires a per-launch token. Nothing listens on the network.
- **Approval stays with the owner.** It is never an MCP tool, so a model cannot approve its own action.
- **Content is data.** App UI text, files, MIDI and tool results cannot grant permissions.
- **One permission holder.** The Accessibility and Automation permissions belong to the signed Snoop.app. The Swift helper ships prebuilt and signed.
- **Secrets in the keychain.** Each upstream tool gets only the environment variables it needs, never the whole parent environment.
