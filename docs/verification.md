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

The manual [preview workflow](../.github/workflows/preview.yml) runs on main. It exercises the build, mounted smoke test and default local packaging rehearsal. It has read-only repository access and publishes no app. Set the repository variable `SNOOP_PREVIEW_RUNNER` to an isolated macOS 27 or newer Apple Silicon runner label if the default hosted image is too old. The job checks the architecture and OS before installing dependencies.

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
* Rehearsal uses a disposable CoreMIDI source with two channels. It submits the same five operations through direct MCP and the production Studio bundle in Chromium with OpenAI-compatible and Anthropic loopback fixtures. The GarageBand adapter uses a simulated project, note change and stereo WAVs. LMMS renders real projects, mixes and individual stems. A package check verifies MIDI and aligned audio for MPC Beats. Only rehearsal code approves fixture requests. Use `SNOOP_KEEP_REHEARSAL=1` to retain the disposable project, WAVs and manifest in the reported temporary folder. A failed run exits immediately and reports the retained disposable folder. Keep those files private while diagnosing a failure.
* `npm run qualify:inspector` runs the same four stdio checks through an installed MCP Inspector CLI. Put `mcp-inspector` on the path or point `SNOOP_INSPECTOR_BIN` at the executable. This check does not download tools.
* `npm run qualify:controls` sends Play and Stop from a virtual CoreMIDI port through the host. It approves the two listener requests and the two resulting transport requests in an isolated session. A simulated GarageBand adapter verifies dispatch. The live identity check must refuse the virtual source.
* `npm run qualify:keychain` creates temporary macOS Keychain entries for a vault key and a random model credential. It restarts the host twice, authenticates to a local fixture, checks the database for plaintext credentials, then removes and verifies the entries. Run it only where creating and deleting disposable credentials is allowed.
* `npm run qualify:host -- --repeat` renders the same MIDI and sample project three times. Check each stereo channel, the first and last mismatches, peak error, stem silence and clipping. Failure retains the working directory for diagnosis.

Run one audio workload at a time. Investigate any failed comparison, including gaps at the start and within a render. Keep failed attempts separate. Sample-track stems render serially. When a completed audio transfer produces aligned files with a finite residual and a failed peak, source continuity or RMS check, the host can make one fresh mix and stem set under new names. It checks source hashes before and after each render and keeps both attempts. A timeout, uncertain outcome, silence, misalignment or changed input stops the operation. A second mismatch fails with the retained manifest path. The verifier compares the full selected files at their original levels.

### Optional LMMS checks

The normal desktop launch forwards `LMMS_ATELIER_DSP`, `LMMS_ATELIER_INSTRUMENTS` and `LMMS_SAMPLE_LIBRARIES` through the host. Configure these in the environment of the process that launches the app. Desktop smoke and qualification launches isolate these paths. The three Atelier tests require the matching local checkouts or linked packages. To run the sampled demo, set `SNOOP_ENABLE_LMMS_VST3=1`, `LMMS_PERSONA_LIVE_SAMPLED=1`, `LMMS_VST3_PYTHON`, `LMMS_DECENT_SAMPLER_VST3` and `LMMS_SAMPLE_LIBRARIES` with a `VSCO-2-CE` subdirectory. Include the core, tracks and VST3 toolsets if filtering. Only opt in to trusted local plugins and workers. Run `npm test -w @snoop/lmms-mcp` and inspect each skip reason. Discovery with placeholder paths tests forwarding and policy only.

Run `npm run qualify:integrations` for the three Atelier tests, the sampled demo and the four public servers through an installed MCP Inspector. Supply `SNOOP_INSPECTOR_BIN` if the executable is outside PATH. Use `-- --record /absolute/new/results.json` to save a new report. Exit 0 requires every test and Inspector read to pass. Exit 2 means a dependency or opt-in is missing. Exit 1 indicates a failing or missing test, an interrupted process or invalid Inspector output. No package downloads occur.

### Audio and native app checks

Run `node scripts/qualify-host.mjs --repeat --rounds=8` to compare independent LMMS renders of the same MIDI and WAV project. Inspect the mix and each stem when a comparison differs. Automatic sample durations round up to a whole LMMS tick. Explicit trim lengths round to the nearest tick. A completed mix and its solos must agree within the larger of four 16-bit PCM units or the number of stems on **every sample of both channels**, with total residual at or below −60 dB. Imported sample tracks also undergo a continuity check against their original time-padded WAV files. A run of four zero or absent samples in a channel triggers failure when the corresponding input and its adjacent frames have absolute amplitude of at least 16 PCM units. This conservative test can miss changes near silence, zero crossings and partial attenuation. It applies to Snoop's unprocessed imports.

`npm run qualify:audio-replay -- /path/to/preview-directory` checks both original synthetic archive digests and replays the two failed mix and stem sets and two independent LMMS mixes. It succeeds only if both damaged renders are refused and the native difference is localized to frames 41,984 through 42,000. Keep failed audio and logs private. Inspect an uncertain write before any retry. Run the [guarded app workflows](engineering.md) only in disposable sessions. The fixture tests cover UI targeting, file validation, playback state and meter decisions. The packaged probe checks availability and risk classification without executing the edits.

### Optional model checks

`npm run qualify:models` uses local fixtures. To probe a real API with disposable inputs, set `SNOOP_TEST_API_KEY` privately for the process and run `npm run qualify:models -- --remote openai --model MODEL_ID` or choose `anthropic`. The prompt requires the operator to type `SEND` before any provider request. Charges can apply. A temporary in-memory profile sends a synthetic call and result test and a read-only capabilities request. Remove the variable afterward. This probe does not count as the live API session.

Configure the trusted, already installed [worker environments](garageband-production.md) and weights. Run `npm run qualify:audio-workers` to see missing requirements. Set `SNOOP_ENABLE_GB_MODELS=1` and run `npm run qualify:audio-workers -- --live --engine htdemucs`. Repeat separately for `roformer`, `ace_step` or `mulacover`. MuLaCover requires `--noncommercial` as well. Each run uses generated input, checks aligned audible output or polls the specific generation job through completion, then decodes the WAV. Live workspaces are retained for inspection. Snoop does not download or redistribute weights. Check the licenses for each installed engine before use.

## On-device inference

On macOS 26 or later with Apple Intelligence available and an Xcode SDK containing FoundationModels, use the following commands after the normal build.

```sh
npm run build:local-model
npm run qualify:local-model
npm run qualify:rehearsal -- apple
npm run local:model -- --port 8765
```

Qualification checks discovery, the actual tool challenge and a read against a disposable host. The optional Apple rehearsal sends five requests through Studio using local inference, virtual MIDI, simulated GarageBand and real LMMS. It cannot produce live records. The final command starts the separate local process for interactive use. Omit the port to select a free one.

In Studio choose **Custom**, **OpenAI compatible**, base URL `http://127.0.0.1:8765/v1` and model `apple-on-device`. Leave the key empty. Use the printed URL if you picked another port. Stop it with Ctrl-C when finished. The helper runs separately from the DMG. Use it on a trusted Mac because other local processes can reach the endpoint.

If the on-device model selects one advertised operation but returns syntactically invalid argument JSON, the adapter permits one more generation before dispatch. The second request shares the same time limit, requires the same operation and uses typed Swift fields for simple objects. The model supplies every value. No invalid output is sent to a tool. A repeated syntax error returns HTTP 422. A cancelled request, unavailable model, unrecognized tool, ambiguous choice or completed tool receipt cannot trigger this retry. Rebuild the separate Swift helper when updating the adapter.

A turn supports a single named operation followed by an answer. Include the exact tool name and a small set of arguments to fit the model's context. Check the profile capability and review each proposal. A chat-only profile, missing receipt or failed tool challenge needs investigation. Check the host history before retrying an operation that might already have run.

## Evidence boundaries

The verifier follows revisions 1 through 3, checks port and packet timing, re-reads both MIDI takes, inspects the GarageBand project identity and exported files, validates LMMS note and track counts, then compares each stereo sample at 48 kHz. Residual is `10 log10(sum((mix − sum(stems))²) / sum(mix²))`. A silent track, unequal frame count, residual above −60 dB, a single above-tolerance difference on either channel or a detected gap in an imported sample fails the check. After the MPC import, the verifier hashes the original files again. The manual review covers the physical device, actual client, visible change, MPC import and playback.

Only `npm run release:gate` evaluates release evidence. Local tests, rehearsal transcripts, and status checks alone cannot satisfy it.
