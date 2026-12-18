# Snoop: build the whole app as a new public repo `splitintech/snoop`

> Approved on 2026-12-15. This is the public copy; internal planning references are removed.
>
> Changes since approval, all made during Phase 0:
>
> - The upstream projects register **342** tools, not the 343 first counted. The extra name was droplets' `get_info`, which is the server's own handler, not a tool. The numbers below are corrected.
> - The Spiderman tarballs are committed with `SHA256SUMS`, so `git clone` and `npm ci` work without rebuilding Spiderman. Two clean builds gave identical hashes.
> - `tsconfig.base.json`, typecheck, lint and npm workspaces wait for the first TypeScript package in Phase 1. Each package joins the workspaces only after the checklist in [security-review.md](security-review.md).
> - `docs/tool-catalogue.md` is generated from the contract now, and `npm run check` fails if it is stale.


## Context

The owner wants **Snoop**: one Mac app whose MCP backend runs **GarageBand, LMMS and the Akai MIDI software**, so everything in those apps can be done through MCP, from Snoop's own chat or from any MCP client.

Earlier research covered the product rules, reusing Spiderman, and an inventory of the community MCP servers for GarageBand, LMMS and Akai MPC.

Decisions:
- **Public** repo, MIT, like Ozzy and Spiderman. Ozzy's README is the model for Snoop's.
- Target keyboard: **Akai MPK mini IV**.
- In-app chat works with **any model, local or API**.
- **One release with everything.** No v1 tag until the four MCP servers, the desktop app, in-app chat, MPK mini IV, GarageBand, LMMS and MPC Beats all pass together.

**Target machine (checked):** macOS 27.2.1 on Apple Silicon, GarageBand 10.4.15, LMMS 1.3.0-alpha.2 (arm64, headless command line works), Node 24.13.0. MPC Beats and inMusic Software Center are not installed, and no Akai is connected yet.

**MPK mini IV facts** (Akai user guide and GarageBand guide, v1.0):
- **Five USB MIDI ports:**
  1. "MPK Mini IV MIDI Port": keys, pads, wheels, knobs, sustain.
  2. "DAW Port".
  3. "Plugin Port".
  4. "Software Control Port": generic mapping.
  5. "Din Port": 5-pin output; its source is set by DINsrc (USB or Int).
- **Presets:** Plugin, DAW and User. Program Edit is on the hardware only: pad channel, note, program change, CC and colours; knob CC, range and Abs/Rel. No editor app and no documented SysEx.
- **GarageBand control script:** from `inmusic.to/mini4begin`. GarageBand shows "Akai Professional MPK mini IV" under Settings > Audio/MIDI > MIDI Controller, with an Auto Assign prompt.
  - Knob modes: Smart Controls, Volume/Pan, Sends, EQ, Navigation, User.
  - Pad modes: Drum (chromatic from C1), Track Record, Solo/Mute.
  - Transport: undo/redo, loop, play/stop/continue, record/quantize.
- Firmware updater: v1.43.

## Approach

- **One monorepo with npm workspaces**: TypeScript, Node 24.13, MCP SDK v2 (`@modelcontextprotocol/server`), Node's built-in test runner.
- **Upstream code:**
  - Forked with history via `git subtree add` at pinned SHAs: yuta-ron (GarageBand) and Sarutobi (LMMS).
  - Harvested files with headers and notices: visualfart, svedki and Sarutobi, plus extao15, ZipseLu and jeffwoods ported from Python.
- **Spiderman** (core, store-sqlite, vault) provides durable actions, risk levels, approvals and receipts. It is consumed as packed tarballs from pinned SHA `e1aba2b728db`; Spiderman's v1 MCP package is not used.

### Repository layout

```text
apps/studio/                 React/Vite chat UI: composer, song/revision picker, readiness pills, approval sheet, model settings
apps/desktop/                Tauri 2 shell (Ozzy pattern): keychain, Node sidecar, permission onboarding, dmg
packages/song/               @snoop/song: song schema, revisions, manifests, sha256
packages/midi/               @snoop/midi: SMF (@tonejs/midi), live I/O and "Snoop" virtual port (@julusian/midi)
packages/ax/                 @snoop/ax: macOS Accessibility/menu engine + prebuilt Swift helper
packages/garageband-mcp/     snoop-garageband-mcp (subtree of yuta-ron + merged/ported tools)
packages/lmms-mcp/           snoop-lmms-mcp (subtree of Sarutobi + ported ZipseLu tools)
packages/akai-mcp/           snoop-akai-mcp (ported jeffwoods + MPK mini IV + MPC Beats)
packages/models/             @snoop/models: OpenAI-compatible + Anthropic adapters, tool-calling capability probe
packages/host/               snoop-host: Spiderman Engine + Snoop providers + loopback API for the app
packages/snoop-mcp/          comprehensive MCP: all tools, toolsets, snoop_* cross-app tools
bridges/lmms-bridge/         GPL-2.0-or-later macOS port of Jx9x LMMS plugin (own LICENSE; socket only, never linked)
contracts/                   upstream-tools.json (342), parity-map.json, generated tool catalogue, host API schema
vendor/spiderman/            pinned Spiderman tarballs + SHA256SUMS
scripts/                     check-parity, diff-schemas, notices, pack-spiderman, build-helper, qualify-*
tests/                       original fixtures only (8-bar 124 BPM drums/bass/chords), unit/integration/e2e
docs/                        approved-plan, architecture, tool-catalogue, qualification, verification, release, repository-policy, mpk-mini-iv
.github/workflows/           ci.yml (macOS arm64), preview.yml (app build), release-gate.yml
```

## Step-by-step build

**Phase 0: repo, imports, README (first execution step after approval)**
1. Record the approved plan. `docs/approved-plan.md` is the public copy.
2. Create the public repo `splitintech/snoop`. Add the MIT `LICENSE` ("Snoop contributors", as Ozzy does), `.nvmrc` 24.13.0, root `package.json` workspaces, `tsconfig.base.json`, and `npm run check` (typecheck, lint, test, parity).
3. Subtree imports with full SHAs (resolved via `gh api`):
   - yuta-ron `3f2e8c80dee0` → `packages/garageband-mcp`
   - Sarutobi `d79c64647371` → `packages/lmms-mcp`
   - Each keeps an `upstream` subtree pull command recorded in `docs/repository-policy.md`.
4. Copy harvested files with per-file headers (source repo and SHA):
   - visualfart `832e59fbf773`, svedki `72acd9ed1059`, extao15 `f3d12e8b2488`, ZipseLu `7ebc3f48eae5` (check its TypeWolf provenance first), jeffwoods `f8fbd5941288`, droplets `e2cb7ebebab8`.
   - Generate `THIRD_PARTY_NOTICES.md`.
5. `scripts/pack-spiderman.mjs`: clone Spiderman at `e1aba2b728db`, run `npm run pack:all`, store the tarballs in `vendor/spiderman/` with `SHA256SUMS`.
6. `contracts/upstream-tools.json`: all upstream tool names. `contracts/parity-map.json` maps each to a canonical tool or an exclusion reason. `scripts/check-parity.mjs` fails CI on any gap.
7. Security review before running any imported code: install scripts, Swift helper build, network endpoints. Turn off by default: Freesound, freepats, R2, svedki's AI generation and stem models.
8. Write the README (outline below), `CONTRIBUTING.md`, `SECURITY.md`, `docs/repository-policy.md`, `docs/architecture.md`, `.env.example`, and `ci.yml` (macOS arm64 runner: `npm ci`, `npm run check`).
9. Commit and push `main`. Steps 1–9 are what runs on approval; Phases 1–9 continue on feature branches with PRs.

**Phase 1: shared libraries**
- `@snoop/song`: schema v1 (tempo map, meter, PPQ, parts, integer ticks), revision folders `~/Music/Snoop/<song>/rev-NNN/`, manifests marking each part as editable MIDI, committed audio or missing.
- `@snoop/midi`: SMF read/write; live ports; "Snoop" virtual port. Panic and all-notes-off are always run on stop.
- `@snoop/ax`:
  - TypeScript port of extao15's `garageband_bridge/core.py` (menu map, AX tree search/click/set/action, window and screenshot).
  - Reuses yuta-ron `native/helper.swift` + `src/jxa.ts` and visualfart `src/tools/inspect.ts`.
  - The Swift helper is prebuilt (arm64), never compiled on first use.

**Phase 2: `snoop-lmms-mcp`**
- Move Sarutobi `server.mjs` + `tools/*.mjs` to SDK v2.
- Default `LMMS_EXECUTABLE=/Applications/LMMS.app/Contents/MacOS/lmms`.
- **Always pass `-o` to a new path**: the CLI overwrites the project otherwise. (Phase 2 found that 1.3.0-alpha.2 writes `<project>.wav` beside the project instead, replacing any file there; the rule stands.)
- `.mmp` written directly, then verified with `lmms dump` (`--import` is GUI-only).
- Port ZipseLu's 48 tools into Sarutobi's XML engine, avoiding duplicates.
- Off by default: `publish_to_r`, `list_r`, `fetch_kit`, `render_vst`.
- `live_*` tools report "bridge required" until Phase 7.

**Phase 3: `snoop-garageband-mcp`**
- yuta-ron base, already SDK v2; its `src/lock.ts` single-project lock is kept.
- Merge visualfart's 44 tools (SDK v1 → v2; easymidi → `@snoop/midi`) and svedki's inventory and analysis tools.
- Port extao15's 69 tools onto `@snoop/ax`. Everything is prefixed `gb_`.
- New tools:
  - `gb_export_stems`: solo each track and export.
  - `gb_set_project_settings`: key and time signature.
  - `gb_midi_controller_status`: reads whether GarageBand has the MPK mini IV selected as MIDI controller.
  - `gb_language_check`: the UI must be English.
- Read back state before every action, because the MPK's DAW mode can change track selection under Snoop.

**Phase 4: `snoop-akai-mcp`**
- TypeScript port of jeffwoods' 21 tools.
- MPK mini IV:
  - `akai_detect_mpk` finds the five ports by name (Phase 0 confirms the exact CoreMIDI names).
  - Capture from the MIDI Port keeps the raw timed take and a separate quantized groove.
  - `akai_listen_controls` uses the Software Control Port, so the MPK transport can drive Snoop.
  - `akai_send_din` sends through the Din Port, which needs DINsrc set to USB.
- `akai_settings_guide`: hardware settings can't be changed over MIDI, so this tool lists what to set on the device (preset, PadCh, DINsrc, Trnspt) and checks the incoming messages.
- MPC Beats: launch and quit, `mpcbeats_export_bundle` (≤8 MIDI tracks + aligned WAVs), controller-map check, measured Accessibility probe.
- Studio Instrument Collection: detect it via `auval` so GarageBand can use it as an AU instrument.

**Phase 5: `snoop-host` + `snoop-mcp`**
- Spiderman `Engine` with Snoop providers. Each provider implements `Provider` from Spiderman's `packages/core/src/index.ts`, with `manifest.operations[].risk` values read, draft, write or destructive.
- Long jobs use start/status pairs, never Spiderman's 120-second lease. Uncertain UI actions raise `ConnectorError(..., true)`, which becomes `unknown_outcome`.
- Comprehensive MCP:
  - All tools namespaced; default core set plus `snoop_list_toolsets` / `snoop_enable_toolset` / `snoop_search_tools` / `snoop_call_tool`, sending `tools/list_changed`.
  - `snoop_*` cross-app tools (capture, send to GarageBand/LMMS/MPC, collect GarageBand audio, plan → apply_to_copy → status → export).
  - Approval stays out of MCP, as in Spiderman's `packages/mcp/src/index.ts`.
- Loopback HTTP for the app: token auth, Ozzy-style.

**Phase 6: `@snoop/models` (any model)**
- Adapters:
  - OpenAI-compatible chat/tools, covering LM Studio `127.0.0.1:1234/v1`, Ollama `127.0.0.1:11434/v1`, llama.cpp, OpenAI, OpenRouter and custom endpoints.
  - Anthropic Messages.
- Keys live in the macOS keychain.
- A tool-calling probe runs on setup. Models without reliable tool calls are chat-only and cannot trigger actions.
- Model-free slash commands cover repeatable operations.

**Phase 7: LMMS live bridge (`bridges/lmms-bridge`, GPL)**
- Port Jx9x's `PipeServer.cpp` (Windows named pipe) to a Unix socket / `QLocalServer`, built against LMMS 1.3.0-alpha.2 arm64.
- Sarutobi's `live_*` tools connect over the socket.
- Legal review before distributing the binary. If it doesn't pass, v1 ships offline LMMS editing plus "open in LMMS", and the README says so.

**Phase 8: Snoop.app**
- `apps/studio`: chat, song/revisions, readiness pills, approval sheet, toolset browser, model settings.
- `apps/desktop`:
  - Copy Ozzy's `apps/desktop/src-tauri` patterns: `tauri.conf.json` CSP and bundle, `src/runtime.rs` sidecar handling, keychain.
  - Ships stock Node 24 + JS + prebuilt `@julusian/midi` + Swift helper as resources.
  - Accessibility and Automation onboarding. Confirm macOS attributes the permissions to Snoop.app.
  - dmg target.

**Phase 9: qualification and the single release gate**
- End-to-end proof:
  1. MPK mini IV 8-bar capture.
  2. Fresh GarageBand project; a manual note edit.
  3. Per-track WAVs from GarageBand.
  4. LMMS project from Snoop MIDI + WAVs, then mix and stems that add back up to the mix.
  5. MPC Beats bundle import.
  6. Originals unchanged.
- Run it three ways: in-app chat with a local model, in-app chat with an API model, and Claude Code over MCP.
- Failure drills: stale revision, surprise dialog, duplicate prompt, killed render, unplugged MPK, missing patch.
- Record dated evidence in `docs/qualification.md`. Tag `v1.0.0` only when every gate passes.

## README (Ozzy structure, honest status)

`# Snoop · Music Studio`, then:
- Tagline.
- Real screenshot only once one exists.
- "Current status: engineering preview".
- Link row.

Sections:
- **What you can do**: compose and edit through chat; drive GarageBand, LMMS and MPC Beats; capture from an MPK mini IV; render and stems; approvals; works with any model or MCP client.
- **Limits**: GarageBand in English; no MIDI out of GarageBand; LMMS 1.3 alpha saves are one-way; MPC Beats keeps ≤8 MIDI tracks; MPK settings are changed on the hardware.
- **Run locally**:
  1. Prerequisites table: macOS 27 Apple Silicon, Node 24.13.0, Xcode Command Line Tools, Rust 1.90.0 for desktop development, GarageBand 10.4.15, LMMS 1.3.0-alpha.2, optional inMusic Software Center ≥1.12 and MPC Beats ≥3.10, MPK mini IV firmware 1.43 + GarageBand control script.
  2. `git clone`, `npm ci`, `npm run build`.
  3. `snoop doctor`, grant permissions, `snoop local`.
- **Connect an MCP client**: Claude Code `claude mcp add`, LM Studio `mcp.json`, per-app servers.
- **Make your first song**: numbered steps, like Ozzy's first take.
- **Tools and toolsets**: table per server, link to `docs/tool-catalogue.md`, parity with 342 upstream tools.
- **Choose a model**: local, API, MCP client; capability probe.
- **Approvals, local storage and keys.**
- **Set up the MPK mini IV**: the five ports, DAW versus User presets, DINsrc.
- **Desktop app.**
- **Development and testing.**
- **Verification and release status**: evidence table.
- **Troubleshooting.**
- **Repository layout.**
- **Upstream projects and licences**: table with SHAs; GPL bridge noted.
- **License and contributions.**

Commands appear only once they exist. A build-status table shows each phase's real state.

## Reuse (existing code)

- **Spiderman:**
  - `packages/core/src/index.ts`: `Engine`, `Provider`, `ProviderContext`, policy logic.
  - `packages/contracts/src/index.ts`: `Operation.risk`, `ConnectorError`.
  - `packages/provider-ozzy/src/ozzy.ts`: local-app provider pattern.
  - `packages/provider-kit`: `localEndpoint`, `json`.
  - `packages/store-sqlite`, `packages/vault`.
- **Ozzy:** `README.md` structure; `apps/desktop/src-tauri/{tauri.conf.json,src/runtime.rs}`; `apps/studio`; `docs/repository-policy.md`; `.github/workflows/ci.yml`.
- **Upstream:**
  - yuta-ron `src/{lock,jxa,midi,export,edit}.ts`, `native/helper.swift`.
  - extao15 `garageband_bridge/{core,score_midi,tab_midi}.py`.
  - visualfart `src/tools/*.ts`; svedki `src/mcp/gb-sound.ts`, `gb-analyze.ts`.
  - Sarutobi `server.mjs`, `tools/*.mjs`, `.github/scripts/{diff-schemas,smoke-server}.mjs`.
  - ZipseLu `src/lmms_mcp/server.py`; jeffwoods `src/mpc_mcp/{server,midi_io}.py`.
  - Jx9x `plugin/agentbridge/*`.

## Verification

- `npm run check` on every PR. Includes typecheck, unit tests, `scripts/check-parity.mjs` (342/342 mapped or excluded) and Sarutobi's `diff-schemas`.
- Each MCP server: `npx @modelcontextprotocol/inspector` lists tools and calls read-only tools. `claude mcp add --transport stdio snoop -- node packages/snoop-mcp/dist/server.js` works from Claude Code.
- Real-app qualification scripts on this Mac: `npm run qualify:lmms` (render/stems, input unchanged), `qualify:garageband` (open MIDI, set tempo/sound, export), `qualify:akai` (ports, capture, panic, DIN), `qualify:mpcbeats`.
- Desktop: `cargo test` for `apps/desktop/src-tauri`, Playwright e2e for `apps/studio` against a fixture engine (Ozzy pattern).
- Release gate: the Phase 9 proof three ways plus failure drills, with dated results in `docs/qualification.md`.
