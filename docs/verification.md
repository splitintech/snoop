# Verify Snoop

Work on Apple Silicon with the [pinned prerequisites](../README.md#1-install-prerequisites). Use an isolated checkout. Close personal projects before device work. Keep the same candidate DMG for all three [live runs](release.md).

## Build and test

```sh
npm ci
npm run build:helper
npm run check
npm run desktop:test
npx playwright install chromium
npm run studio:test
npm run desktop:build
npm run qualify:desktop -- apps/desktop/src-tauri/target/release/bundle/dmg/Snoop_0.0.0_aarch64.dmg
```

The root check runs Oxlint on the maintained workspaces, scripts and tests. It starts each app server twice over stdio to compare default and owner-enabled tools, toolsets and JSON input schemas with the contract. A schema change runs the upstream schema diff and fails the check. After reviewing compatibility, use `npm run generate:schemas` to update `contracts/tool-schemas.json`. Set `SNOOP_TEST_BAND` to an expendable copy of the pinned upstream `test/fixtures/band/donor-av.band` to exercise project readback and rebuilding. The test uses a temporary copy.

The regression suite checks mapping, the catalogue, vendored archives, TypeScript, the host, adapters, model fixtures, gate validation and LMMS. Check individual skips. The default test suite leaves the interrupted native render to the explicit drill run. The packaged smoke test checks the current sources against the bundled runtime, mounts the DMG read-only, tests a private scoped connection, verifies cleanup, and checks the actual WebView. A passive privacy attribution observation cannot establish consent.

The manual [preview workflow](../.github/workflows/preview.yml) exercises the build and smoke test. It has read-only repository access and publishes no app.

## Local integrations

```sh
node scripts/phase9/servers.mjs
npm run qualify:preflight
npm run qualify:host
npm run qualify:drills
npm run qualify:rehearsal
```

* The server probe starts all four public entry points over stdio, enumerates tools, calls one read operation on each and checks the responses. A manual Inspector session can use the same entry points. The unified server exposes a smaller initial tool list than the complete desktop registry.
* Preflight checks installed apps, the MPK music input and Claude Code availability without requesting a grant. Exit 2 reports missing prerequisites. Terminal Accessibility and Snoop.app Accessibility are distinct. Profile access and real model availability require an actual chat turn.
* Host qualification checks transfers and renders with the installed LMMS. See [dated results](qualification.md) for individual GarageBand, Akai, MPC Beats, models and optional bridge checks.
* The drill runner requires a successful timed termination of a real local LMMS subprocess and an actual disappearing CoreMIDI virtual source. It also exercises the real dispatcher with a stale approval and a duplicate proposal, and GarageBand tools with simulated dialog, existing project and missing patch states. Any failure, skip, missing drill or timeout prevents recording. The normal command prints JSON. Use `npm run qualify:drills -- --record` for a new candidate record.
* Rehearsal uses a disposable CoreMIDI source with two channels. It submits the same five operations through direct MCP and the production Studio bundle in Chromium with OpenAI-compatible and Anthropic loopback fixtures. The GarageBand adapter uses a simulated project, note change and stereo WAVs. LMMS renders real projects, mixes and individual stems. A package check verifies MIDI and aligned audio for MPC Beats. Only rehearsal code approves fixture requests. Use `SNOOP_KEEP_REHEARSAL=1` to retain the disposable project, WAVs and manifest in the reported temporary folder. A failed run exits immediately.

Run one audio workload at a time. Investigate any failed comparison, including gaps at the start and within a render. Keep failed attempts separate. Sample-track stems render serially. When a completed audio transfer produces aligned files with a finite residual above the limit, the host can make one fresh mix and stem set under new names. It checks source hashes before and after each render and keeps both attempts. A timeout, uncertain outcome, silence, misalignment or changed input stops the operation. A second mismatch fails with the retained manifest path. The verifier compares the full selected files at their original levels.

## Evidence boundaries

The verifier follows revisions 1 through 3, checks port and packet timing, re-reads both MIDI takes, inspects the GarageBand project identity and exported files, validates LMMS note and track counts, then compares each stereo sample at 48 kHz. Residual is `10 log10(sum((mix − sum(stems))²) / sum(mix²))`. A silent track, unequal frame count, or residual above −60 dB fails. After the MPC import, the verifier hashes the original files again. The manual review covers the physical device, actual client, visible change, MPC import and playback.

Only `npm run release:gate` evaluates release evidence. Local tests, rehearsal transcripts, and status checks alone cannot satisfy it.
