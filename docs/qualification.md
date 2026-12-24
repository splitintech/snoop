# Qualification

Checks on real apps and hardware, with dated results. Unit tests prove the code; these prove it against the installed apps. `v1.0.0` needs every gate in Phase 9 to pass; until then this page records each phase's real-app evidence.

## December 24 integrated preview

The 2026-12-24 engineering rehearsal used commit `c13ad1f` on Apple silicon. Its source fingerprint was `b2fb59e357d297aadcab9ed3911a37027af686295297189695122e078bd6e8ef`. The [checklist](implementation-plan.md) tracks the work required for release.

| Exercise | Result and scope |
| --- | --- |
| Automated checks | 794 passed and 7 skipped. The interrupted-render drill and OGG test passed separately. A GarageBand donor and four optional LMMS integrations were unavailable. Studio passed 9 of 9 on rerun after timeouts. Five locked Rust tests passed. |
| Runtime | Inspector reached the four server entry points. The ad hoc mounted image exposed 382 tools including 17 shared-session tools. Signature, offline resources, scope and WebView checks passed. |
| Native LMMS | All 13 bridge operations and disconnect recovery passed with dummy MIDI and audio. The GarageBand peer used a fixture. |
| Audio | A fixed checkout completed 30 independent mixed comparisons across three fresh sessions on LMMS 1.3.0-alpha.2. Worst residual −72.18 dB, peak sample difference 3, no gaps or retries. The limits remain −60 dB and 4. An earlier run with a changing source fingerprint was discarded. |
| Master | The same disposable calibration recording produced identical WAV hashes in two runs. The verified stereo output measured 48 kHz, −16 LUFS, −14.59 dBTP and zero clipped samples. A full live return from both DAWs remains open. |
| Models and recovery | Apple on-device inference successfully listed an empty test library. Disposable persistent Keychain rotation and deletion passed across three restarts. Six failure drills passed. |

Eligible static sample projects use one silent bar of pre-roll to avoid a tick-zero startup discrepancy. The renderer verifies silence and tail length before trimming the same lead-in for the mix and every stem. The original intermittent trigger remains unconfirmed.

No live release workflow earned credit. Physical controller and DIN, installed Akai software, native GarageBand grants, authorized provider runs, independent bridge review, Developer ID signing, notarization and owner acceptance remain open. Keep private performance evidence outside the public source tree.

## LMMS: `snoop-lmms-mcp` (Phase 2)

**Run:** `npm run qualify:lmms`. Add `-- --record docs/evidence/<file>.json` to save the results. The script ([scripts/qualify-lmms.mjs](../scripts/qualify-lmms.mjs)) starts the server over MCP on a temporary workspace and deletes it afterwards. It needs LMMS and exits with code 2 without it.

**Last run:** 2026-12-18 on macOS 27.2.1, Apple Silicon (arm64), LMMS 1.3.0-alpha.2, Node 24.13.0. **6 of 6 checks passed** in about 27 seconds. Raw results: [evidence/lmms-qualification-2026-12-18.json](evidence/lmms-qualification-2026-12-18.json).

| Check | Result |
| --- | --- |
| An original 8-bar, 124 BPM song (kick, clap, hat, bass, chords) is written and LMMS reads it | Pass: 8 bars, 15.484 s; `lmms upgrade` loaded it |
| The mix renders to a new WAV at the song's length | Pass: 15.484 s for 15.484 s, peak −0.59 dBFS, −16.2 LUFS |
| The stems line up and add back up to the mix | Pass: 5 stems, all the same length as the mix; the residual is −75.8 dB, which is 16-bit rounding (limit −60 dB) |
| Renders and edits leave every existing file unchanged | Pass: every project and audio file was re-hashed after each of 7 steps; none changed |
| A Snoop edit of an LMMS 1.3 file stays 1.3 and sounds like the 1.2 original | Pass: version 31 and creator version 1.3.0-alpha.2 were kept. The residual is −123.3 dB; two renders of the same file differ by −122.5 dB |
| Every LMMS render gets a new `-o` path, and existing files are never written | Pass: the CLI wrapper refuses a missing, identical or existing output; the server refuses an existing output; a real render aimed at an existing file left it unchanged |

### What qualification found

- **The mix was shorter than its stems.** LMMS stops a loop render up to one audio buffer (256 frames, 1.2 ms at 48 kHz) short of the arrangement. `render_stems` fitted each stem to the exact length but `render_mix` did not, so the mix was 58 frames shorter than its stems. `render_mix` now fits a `cut` mix to the exact length too.
- **What LMMS does without `-o`.** `lmms --help` says `render` overwrites the input file. LMMS 1.3.0-alpha.2 left the project alone and instead wrote `<project>.wav` beside it, replacing a file that was already there. Either way, Snoop's rule stands: always pass `-o` with a new path.

### Not covered yet

- **OGG output.** It needs ffmpeg with libvorbis, and the build Mac's ffmpeg has no libvorbis. WAV, which these checks use, does not need ffmpeg.
- **Songs from GarageBand, the MPK or MPC Beats.** These arrive with Phases 3, 4 and 9.

## GarageBand MCP, Phase 3

| Check | Evidence on December 18, 2026 |
| --- | --- |
| Swift helpers | Built on Apple Silicon. The AX helper answers the protocol check and the GarageBand helper passes code signature verification. |
| Server and actions | MCP tests use a simulated GarageBand for menus, settings, regions, dialog handling, Loop Browser gestures and project saves. They also check the UI lock, stale targets and partial plans. |
| Local media | Tests read the installed Apple Loops database and convert a loop to WAV. The annotation test renders a synthetic Retina-sized PNG. |
| Live GarageBand 10.4.15 | Pending. The test process lacks Accessibility permission. No project was opened or edited. Automation and Screen Recording access remain unverified. |

The live qualification still needs a disposable MIDI import, tempo and sound changes, mix and per-track exports, and checks that the original files stayed unchanged. Keep these results separate from simulated UI tests.

### GarageBand verification update

Run `npm run qualify:garageband` for a stdio preflight and an offline MIDI draft. A missing prerequisite or a pending live run returns exit code 2. Close existing projects and complete first-run setup before `npm run qualify:garageband -- --live`. The live run edits a disposable import and leaves the results available for inspection. It checks tempo, patch selection, exported audio, aligned stems, restored switches and the source MIDI checksum.

On December 18 the preflight listed 85 tools and wrote the MIDI draft. GarageBand 10.4.15 was installed. Accessibility was denied. A separate real Vision run read all 36 notes of a synthetic six-line guitar tab after separator correction. The tool returns the raw text for review. MusicXML and score tests read the MIDI back. WAV tests measure a generated sine wave, fit long and short stems, and exercise failure and restoration with a simulated UI. These tests do not certify the live app.

## Akai and MPC Beats, Phase 4

On December 18, 2026 all 44 handlers completed a test call, including the 12 Droplets adapters using a simulated plug-in. A real virtual CoreMIDI source reached the MCP recorder. Tests verify the raw timings and quantized notes independently. Simulated devices cover ambiguous ports, disconnects, transport, DIN routing and panic. Other tests read back drum and keygroup programs, sample references, sequence durations and project metadata.

| Check | Result on the build Mac |
| --- | --- |
| `npm run qualify:akai` | No MPK ports or registered Studio Instrument Collection found. Physical recording, mapped controls and DIN are pending. |
| `npm run qualify:mpcbeats` | Eight MIDI parts, original MIDI bytes and two aligned 186,000-frame WAVs verified. MPC Beats was absent. No controller map, live Accessibility measurement or in-app import verified. |
| Droplets | The local protocol was exercised with simulated responses. Live plug-in playback is pending. |

For hardware checks, connect one MPK mini IV, run `npm run qualify:akai -- --live`, play eight bars at 120 BPM and press the transport buttons when prompted. DIN is a separate physical loopback check. Set DINsrc to USB and connect DIN Out to a dedicated interface input with no MIDI thru. Include `--din-usb --return-port "exact interface input name"` on the live command to send a test note and confirm note-on, note-off and panic.

With MPC Beats installed and a disposable project, run `npm run qualify:mpcbeats -- --live`. The script checks mapping files and measures the visible Accessibility controls. Verify the active mapping in MIDI Learn, import the saved bundle, and confirm eight parts and the one-second offset in the second WAV. The automated result covers file generation and inspection only.

The three preflights use exit code 2 for blocked checks and 1 for failures. Add `--record /path/to/new.json` after npm's `--` to save a report. Live runs retain their temporary workspaces. Review reports for local paths before sharing.

### Offline transfer between the two stdio servers

On December 18 a synthetic six-line tab was read with the installed Vision helper. The GarageBand server generated MIDI with 36 guitar notes, six bass notes and 15 drum notes. The Akai server read back all three counts and the tempo. The bundle retained the MIDI bytes and aligned a 44.1 kHz mono test tone and its normalized copy to two 48 kHz stereo WAVs of 114,000 frames each. The second WAV had 12,000 frames of leading silence. File hashes matched the manifest and the source files were unchanged. Neither DAW was opened.

The loudness tests compare short and gated signals with the LMMS meter, check a preview without file writes, then read back a 24-bit WAV at a target of −16 LUFS. Peak measurement uses 4× interpolation near high samples. Mastering applies constant gain capped by that estimate. This path leaves dynamic range intact and can undershoot the requested loudness.

## Phase 5 local host

On 2026-12-18, `npm run qualify:host` passed all six checks with Node 24.13.0 on Apple Silicon and LMMS 1.3.0-alpha.2. The [recorded results](evidence/host-qualification-2026-12-18.json) include the measured residual and registry counts. The script uses a temporary SQLite store, a disposable encryption key and the scoped loopback client. It cleans up the workspace. Use `-- --record <new-file.json>` to retain another report.

| Check | Result |
| --- | --- |
| Plan, apply twice, status and export | One revision, three MIDI parts round-tripped |
| GarageBand send | Held for an owner decision without opening the app |
| LMMS mix and three stems | 743,226 frames at 48 kHz, aligned, −72.27 dB residual against a −60 dB threshold |
| MPC Beats import bundle | Verified MIDI and WAV hashes, one-beat WAV offset |
| LMMS project readback | Three MIDI tracks plus one committed audio track, then the selected audio track alone |
| Source and transfer integrity | Both revisions unchanged, all listed transfer hashes matched |

The automated host tests also exercise stdio notifications, owner-only decisions, bounded grants, vault expiry, restart reconciliation, capture and GarageBand collection with test adapters. The readiness check found GarageBand 10.4.15 without Accessibility access, no attached MPK mini IV and no MPC Beats installation at the configured path. Live GarageBand actions, physical capture, MPC Beats import and the production Keychain flow still require separate verification.

## Phase 6 models

On 2026-12-18, `npm run qualify:models` passed six checks on Node 24.13.0, macOS arm64. The [results](evidence/models-qualification-2026-12-18.json) use synthetic loopback HTTP providers and the real host. Both protocol adapters completed the nonce and tool-result checks. Identical prompts produced matching typed inputs, and the host deduplicated the GarageBand proposal. It was cancelled before dispatch. The unreliable provider could not run a tool. A slash command made no model requests.

The integration suite also covers credential separation, failed re-probes, malformed and repeated calls, chat history boundaries, owner and MCP separation, the installed CLI and MIDI export without a model.

No endpoint answered on the standard local ports during this run. Live model inference, paid cloud accounts and production Keychain storage remain unverified. To repeat against a loaded local model, follow the [live qualification instructions](models.md#owner-api-and-qualification). The broader in-app release checks remain in Phase 9.

## Phase 7 LMMS live bridge

On 2026-12-18, **all 13 live tools passed** through the standalone MCP server and the local plugin in LMMS 1.3.0-alpha.2 on macOS arm64 with Qt 5.15.19. See the [recorded checks](evidence/bridge-qualification-2026-12-18.json) and [build and launch instructions](../bridges/lmms-bridge/README.md).

From a built checkout run `npm run build:bridge` and `npm run qualify:bridge`. To retain a new record append `-- --record docs/evidence/<unused-name>.json` to the qualification command. The script needs a logged-in graphical session. It sets a private plugin directory and temporary configuration for its own LMMS process.

- The test read project metadata, arrangement and MIDI notes, then verified seek, play, pause, resume and stop.
- It verified track updates, clip movement, note replacement and clearing, track and mixer effects, and parameter discovery across all five target types. It read back a tempo change after verifying that an invalid batch left tempo untouched.
- It created instrument, sample, automation and pattern tracks and a pattern lane. It loaded a generated WAV and XPF preset and checked the selected plugin and retained track name. It read back linked automation after upsert and replacement.
- The host read the same project token. A track rename stayed pending until the test approved the exact request, then appeared in LMMS. The original project bytes stayed unchanged.
- The plugin refused ten malformed, stale or invalid requests. Separate socket tests cover unsafe endpoints, disconnections, invalid replies, timeouts, concurrent calls, and missing-plugin fallback.

The test confirmed dummy audio and MIDI devices. Physical playback quality, hardware routing and every third-party loader remain unverified. The binary is for local testing pending legal review.

## Phase 8 desktop

See [the local disk image evidence](evidence/desktop-qualification-2026-12-18.json). The preview targets macOS 27 on Apple silicon. The bundle uses an ad hoc signature. Installers for other architectures, Developer ID distribution and notarization remain outside this local test.

| Check | Scope |
| --- | --- |
| `npm run desktop:test` | Native method and path allowlist, startup credential validation, Apple Event descriptor layout and fixed privacy destinations. |
| `npm run studio:test` | Production Web UI in Chromium against the actual host API and dispatcher, temporary song files, simulated devices and a loopback model. Seven scenarios cover commands, readiness and permission intent, song copies and exports, MIDI preparation, tools, model setup and chat, approval and rejection, a stale digest, an uncertain write and a browser without native IPC. Includes axe checks on selected screens and a minimum window check at 830 × 610. |
| `npm run desktop:build` | Bundle JavaScript, Node 24, native MIDI and Keychain modules and three precompiled Swift helpers. Build the app and DMG. The build selects the macOS tools directory first because some Python distributions also install an incompatible `xattr`. |
| `npm run qualify:desktop` | Verify and mount the image read-only, validate the signed app, load both native modules away from the checkout, reject anonymous requests, run six read-only probes, check sidecar shutdown and launch a new app through LaunchServices in disposable mode. The packaged WebView must report the same tool count as the bundled host. Inspect the Snoop-specific privacy attribution result. The image is detached at the end. |

The smoke test uses ephemeral state and never requests an Automation grant. Attribution is a separate observation from user consent. If the log is unavailable or redacted, qualification reports `unobserved`. To verify consent with the owner present, open the built app from Finder and choose **Check devices**. Confirm that macOS names **Snoop** under Accessibility. With GarageBand running, choose **Request Automation** and verify the GarageBand and System Events targets under Snoop in Automation. Confirm both the app and bundled helper status after reopening. Check screen recording separately before testing screenshots. Repeat after a signing or identity change.

Live model billing, persistent Keychain prompts, physical MIDI capture, GarageBand and MPC Beats control, and release acceptance require their own checks. The engineering DMG excludes the separately reviewed LMMS bridge binary.

## Phase 9 release gate

**2026-12-18 · Blocked.** Zero of three live runs have qualified. The [engineering results](evidence/phase9-qualification-2026-12-18.json) and [drill record](evidence/archive/phase9-d78f8b8a/drills.json) are separate from the required live evidence. See [verification](verification.md) and [the operator procedure](release.md).

| Required client | Live result | Remaining proof |
| --- | --- | --- |
| Snoop chat with a local model | Pending | A loaded tool-capable local model and the physical workflow |
| Snoop chat with a remote API model | Pending | An owner-configured remote profile and the physical workflow |
| Claude Code over MCP | Pending | Claude Code 2.1.285 is installed. An actual Claude Code session must complete the physical workflow. |

Passive preflight detected GarageBand 10.4.15 and LMMS 1.3.0-alpha.2. There was no MPK mini IV music input. MPC Beats was absent. The terminal lacked Accessibility. Snoop.app consent for Accessibility and Automation remains unverified. No personal project, real model inference, physical performance, live GarageBand note edit or actual MPC Beats import was used for these results.

### Engineering evidence

The three final rehearsals used virtual MIDI and simulated GarageBand state, two generated WAVs and a simulated manual note change. Studio used the built UI with a loopback model fixture. The MCP client used the real stdio server. LMMS created projects and rendered the mix and four separate stems. The verifier checked the MPC bundle files and rehashed 45 original files per run. Each take contained 64 notes over eight bars. All final renders were 768,000 stereo frames at 48 kHz.

| Rehearsal | Mix residual | Result |
| --- | ---: | --- |
| MCP test client | −65.24 dB | Passed |
| Studio with OpenAI-compatible fixture | −65.31 dB | Passed |
| Studio with Anthropic fixture | −65.33 dB | Passed |

Earlier attempts failed between −42.81 and −40.09 dB. Sample inspection found gaps in the opening of one mix. The simulated audio was adjusted to start with the virtual performance. A subsequent concurrent run showed intermittent gaps within the first two seconds. The final isolated run passed. The cause of intermittent LMMS gaps remains unconfirmed. The test includes the entire render and always enforces −60 dB. A failure blocks that attempt.

### Failure drills

| Drill | Observed result |
| --- | --- |
| Stale revision | Creating a newer revision invalidated an approved transfer before any GarageBand call. Both revisions verified. |
| Surprise dialog | Simulated sheet, project chooser and existing unsaved project prevented a MIDI open. No dialog was accepted. |
| Duplicate prompt | Two identical concurrent proposals shared an ID. Only one approved dispatch reached the adapter. |
| Killed render | A real LMMS process exceeded a deliberately short deadline. The host reported an unknown outcome, required inspection, preserved the revision and left no output WAV, success manifest or render scratch directory. |
| Unplugged MPK | Closing a virtual CoreMIDI source during recording retained the raw messages with a disconnect marker and produced no partial MIDI. Physical cable behavior still needs confirmation. |
| Missing patch | The simulated Library returned only partial matches. The tool stopped before requesting patch selection. The native helper also rejects ambiguous or downloadable choices. |

### Previous candidate and checks

* The ad hoc signed, unnotarized DMG has SHA-256 `ea12670ddb628e58317af140318b8a6fe9fcb867784f9102a32449bff25cf38a`. The source fingerprint is `d78f8b8a84c863b435ba2bcc550c02764684005a28d6f7512b514ecb074cb8f9`. The WebView and 317-tool host passed the read-only smoke test. The scoped client could read a single temporary song and received HTTP 403 on the owner route. Its token file disappeared after both normal sidecar shutdown and termination of the separate isolated app probe.
* The four stdio servers listed 85 GarageBand, 44 Akai, 176 LMMS and 64 initially exposed unified tools. Each answered a read-only call. Separate host qualification passed with a −72.27 dB reconstruction and verified both source revisions.
* `npm run check` passed 214 root and 478 LMMS tests. The default run skipped the native kill drill and five optional LMMS tests. All six drills passed in the explicit native run. All four Rust tests and seven Studio browser tests passed. Swift compilation, rustfmt and Clippy passed.
* `npm run release:gate` returned 2 for missing local, API and MCP live records. Owner review and the release workflow remain outstanding. No tag or distribution was performed.

## Completion checks

**18 December 2026. Engineering preview.** The [local results](evidence/completion-2026-12-18.json) and [six failure drills](evidence/archive/phase9-4050ff5d/drills.json) use source fingerprint `4050ff5df5fb6384337fe22115e6287c6fd29a35aad0dac53519f36354dd39bd`. The ad hoc signed arm64 disk image has SHA-256 `dc47fc88ba1655fa0cb296bc375e115a68531ef142782fb3654208a05344370a`. It is unnotarized.

| Check | Observed result |
| --- | --- |
| Tool contract | 374 upstream entries map to 312 names. With 14 original tools, all 326 have registered handlers and checked input schemas. Default discovery returned 94 GarageBand, 175 LMMS and 44 Akai tools. The other 13 require owner opt-in. |
| Regression suite | `npm run check` passed lint, parity, catalogue, vendor hashes, compilation and schema comparison. The main suite passed 227 tests and skipped one. LMMS passed 480 and skipped five. No tests failed. |
| Skipped tests | The interrupted render passed in the native drills. The real OGG encode passed in a separate 19-test loop-point run with ffmpeg-full. Three optional Atelier checks and the Decent Sampler VST3 check lack configured dependencies. |
| GarageBand | A disposable upstream donor passed save-copy, project construction and independent readback. A native synth rendered a draft. The UI tests use a simulated app. A local fixture exercises the worker protocol. See [worker and donor requirements](garageband-production.md). |
| LMMS and host | The six LMMS checks passed on 1.3.0-alpha.2 with five stems at −75.8 dB. The six host checks passed with 743,226 aligned frames at −72.27 dB. MIDI insertion, FLAC and MP3 output passed. |
| Clients | All four stdio servers listed tools and completed a read. Unified discovery returned 66 tools. Claude Code 2.1.285 connected to the unified server using a temporary local configuration. No model prompt was sent through Claude Code. The separate MCP Inspector check remains open. |
| Desktop | Four Rust tests and seven Chromium scenarios passed. The mounted app passed signature and WebView checks. The host exposed 313 app and 12 song tools. The scoped client received HTTP 403 on an owner route. Helper and Apple Events attribution matched the app. Accessibility attribution was unobserved. |

Each rehearsal used a virtual CoreMIDI source, simulated GarageBand and a real LMMS render. Studio used local HTTP fixtures. Each run made a single render set of four aligned stems with 768,000 stereo frames, kept all 45 original files unchanged and met the −60 dB limit.

| Client | Full-file residual |
| --- | ---: |
| Direct MCP | −65.33 dB |
| Studio with OpenAI-compatible fixture | −65.13 dB |
| Studio with Anthropic fixture | −65.33 dB |

**Release gate blocked, 0 of 3 live records.** Preflight detected no MPK mini IV music input and no MPC Beats installation. GarageBand 10.4.15 was closed. Physical transport and DIN, MPC mapping and playback, GarageBand permissions, real key and meter changes, note editing, Audio Units and exports need live verification. That run did not exercise persistent Keychain use, installed audio engines or real model turns. See the [follow-up](#local-qualification-follow-up) for later coverage. The optional bridge binary stays outside the app pending distribution review. Follow the [release procedure](release.md) for the three runs and owner approval.

## Local qualification follow-up

**18 December 2026. Engineering preview.** The [new local results](evidence/local-qualification-2026-12-18.json), [six passing native drills](evidence/archive/phase9-4bc9d60d/drills.json) and mounted image share source fingerprint `4bc9d60d7d0fa8ffea45016586703ac4d0c48ac26acad2060e23a72bf17ea990`. The arm64 DMG has SHA-256 `004231b2cd82a73ebc92334da1fbb6975e1e2f0f8c367a15e82375c7d40fd0de`. The ad hoc signature, private runtime connection, WebView startup and offline bundle checks passed. The image is unnotarized.

| Phase | Verification on this build |
| --- | --- |
| 0–1 | Lint, vendor hashes, build, catalogue and input schemas passed. The four stdio servers answered read requests. The three app servers expose 313 tools by default and all 326 with opt-ins. The desktop adds 12 host operations to the defaults. Inspector was unavailable. |
| 2 | Real LMMS encoded FLAC and MP3. The full regression run included the real OGG round trip. The short-sample test reproduced an empty WAV, then passed after the renderer extended only the temporary project to a complete bar and fitted the audio to length. |
| 3–4 | The donor project passed save-copy, rebuild and independent readback. A virtual CoreMIDI source triggered two approved transport actions against simulated GarageBand. Live device identification rejected that virtual source. The separate MPC Beats bundle contained eight parts and two aligned stereo tracks of 186,000 frames. |
| 5 | Seven host checks passed. Three fresh native renders of the same MIDI and audio project each reconstructed four stems over 743,226 frames at −72.18 dB. The verifier reports peak errors, affected channels and mismatch ranges. The cause of an older intermittent 129-sample mismatch remains unknown. |
| 6 | Disposable Keychain credentials survived two host restarts and authenticated to a loopback fixture. The cleanup check passed. Apple's on-device system model passed the tool challenge and read an empty song list. Remote model protocols used local fixtures. |
| 7–8 | All 13 bridge tools ran with a local LMMS plugin and dummy audio and MIDI drivers. The original project hash stayed unchanged. The app excludes the plugin pending distribution review. Four Rust tests and seven Chromium scenarios passed. |
| 9 | Stale revision, duplicate prompt, surprise dialog, missing patch, killed render and disconnected virtual source drills passed. The release gate returned 2 for missing live records. |

`npm run check` passed 235 main tests and 482 LMMS tests. An earlier invocation stopped when CoreMIDI initialization returned −304. Five skips remained on the full rerun. The interrupted native render passed in the explicit drills. Three optional Atelier integrations and the sampled VST3 route with Decent Sampler and VSCO-2-CE lacked their dependencies.

### End-to-end rehearsals

Each fresh session used virtual MIDI, a simulated GarageBand edit and exports, and real LMMS. Each verified eight bars, 64 notes, two aligned WAVs, four stems, 768,000 frames and all 45 original files. All four passed on the first render of those sessions against the unchanged −60 dB limit.

| Client | Full-file residual |
| --- | ---: |
| Direct MCP | −65.20 dB |
| Studio with OpenAI-compatible fixture | −65.25 dB |
| Studio with Anthropic fixture | −65.32 dB |
| Studio with Apple on-device inference | −65.29 dB |

Two earlier attempts stopped. An on-device rehearsal returned no receipt for the first requested operation. The cause remains unknown. A separate MCP rehearsal timed out during stem rendering around a storage interruption. The host marked the outcome unknown. The fresh tests used new disposable projects and did not replay those requests.

**Release remains blocked at 0 of 3 live records.** No MPK music input, MPC Beats installation or matching Akai instrument collection was detected. GarageBand 10.4.15 was closed and Terminal lacked Accessibility. Verify the [physical controller and DIN](mpk-mini-iv.md#hardware-acceptance), actual GarageBand permissions, controller selection, edits and exports, Audio Units, installed audio workers, and MPC Beats mapping and playback. The [release procedure](release.md) still requires a local model session, a remote API session, a Claude Code session over MCP, and dated owner review on one candidate.

## Engineering implementation checks

**18 December 2026. Local preview, 0 of 3 live runs accepted.** The [implementation evidence](evidence/engineering-implementation-2026-12-18.json), [native drills](evidence/archive/phase9-98b6d945/drills.json) and mounted app have source fingerprint `98b6d94526974009f6a2bd3d3caed619dda9f40aaaf2b326593802a8a6357834`. The ad hoc Apple Silicon DMG has SHA-256 `0842dd1f44f18a36f7f565aafa392822fa5b42e6bbc7a7d7ee6c0c158076f1da`. Keep it separate from a production candidate. A production image must undergo its own three sessions and review.

| Area | Verified locally | Still needs observation or approval |
| --- | --- | --- |
| Foundation and shared libraries | `npm run check` passed 253 main and 483 LMMS tests. Lint, parity, catalogue, schema and vendor checks passed. All four stdio servers answered read calls. | MCP Inspector was unavailable. Hosted CI and GitHub delivery were outside this run. |
| Audio | The host compared eight independent mixes and their four stems at 743,226 frames per render. Each reconstruction passed near −72.18 dB. No cross-render difference exceeded four PCM units. A 129-sample synthetic error tests the local failure guard. | A separate rehearsal exposed intermittent output gaps. The original failure's exact cause remains unresolved. |
| GarageBand and Akai | The default servers exposed 97 GarageBand and 48 Akai/MPC tools. Fixtures exercised the [seven new app operations](engineering.md). Virtual CoreMIDI dispatched Play and Stop to simulated GarageBand. A test bundle contained eight MIDI parts and two aligned 186,000-frame WAVs. | No physical MPK input or MPC Beats installation was available. GarageBand was closed. Verify the app's own permissions, actual controls, key and meter, exports, instruments, DIN, device mapping, import and audible playback. |
| Local inference and credentials | An Apple on-device tool probe and song read succeeded. An isolated Keychain entry persisted through two host restarts, authenticated a local request and was removed. | Hosted model inference and optional audio engines still require separate testing. |
| Desktop and distribution | Five Rust tests and seven Studio browser scenarios passed. The mounted WebView reached 332 tools, including all seven new operations. The app passed ad hoc signature, host scope and offline bundle checks. | The native bridge stays out of the app pending distribution review. Developer ID signing, notarization, Gatekeeper assessment and publication remain unexercised. |
| Qualification | All six failure drills passed, including interruption of the real renderer. The release check returned 2 because the three live records are absent. | The [release procedure](release.md) requires the same candidate across local-model, remote-API and Claude Code MCP sessions, then a dated owner review. |

The normal suite skips the native interruption drill and four optional integrations. Three need Atelier dependencies. The fourth needs an opted-in VST3 worker, Decent Sampler and the VSCO-2-CE library. The [optional checks](verification.md#optional-lmms-checks) explain how to enable them.

An initial native demo exceeded 180 seconds. Computing spectral windows in one pass preserved the values in a comparison with independent windows. The demo then passed with the original timeout. In a separate local rehearsal, the on-device model produced malformed JSON for the capture command. The adapter now permits a single regeneration before dispatch, using typed Swift fields for simple argument objects. If the output remains invalid or the operation changes, the request stops. No action is replayed.

The final direct MCP, OpenAI fixture, Anthropic fixture and Apple on-device rehearsals each completed five operations. The first three each rechecked 45 files. The Apple run regenerated the capture arguments once before dispatch and retained both sets of render files. The initial mix and stem comparison failed at −41.67 dB. The one permitted new render passed at −65.24 dB. All 50 files were rechecked. They used virtual MIDI, simulated GarageBand, real LMMS and an exported MPC bundle. They produced no live acceptance records.

### Rejected render investigation

A separate Apple rehearsal overlapped with native builds and tests. Both render attempts failed the reconstruction check and the export stopped. The original drum input was continuous after its opening silence. The first drum stem contained 288 exact stereo zero frames starting at frame 19,712. The second drum stem contained 492 starting at 523,008. The second mix contained 372 starting at 48,128. Each gap started on a 256-frame boundary and ended on a 500-frame tick boundary at 120 BPM. Comparing the two attempts localized the changes to the drum stem and mix. The tests do not establish that system load caused them.

I rendered the same disposable LMMS project directly with the installed LMMS 1.3.0-alpha.2 command line in a temporary home directory. Six isolated drum renders alternated with six full mixes. All outputs were new 48 kHz stereo WAVs. The project and the two input WAVs retained their hashes.

Comparing raw mixes 2 and 8 by overall run number showed that frames 41,984 through 41,999 in run 8 matched the two MIDI stems alone within one 16-bit PCM unit. The difference between the mixes matched the sum of both sample tracks within two units. The reference mix matched all four stems within three units across that interval. MIDI continued, so an exact-silence check alone would miss the loss. These files came directly from LMMS, before Snoop decoded or fitted the audio. This identifies a native rendering discrepancy. It does not establish an internal cause or prove that the original 129-sample incident had the same cause.

The [evidence file](evidence/engineering-implementation-2026-12-18.json) includes the per-attempt diagnostics and raw comparison. Keep the local synthetic archives for reproduction. Inspect the failed render before starting another session. Never splice takes, discard failing attempts or reduce the reconstruction standard to accept a session.

## December 19 audit follow-up

**Local engineering preview. The three live sessions and owner review remain open.** The [verification report](evidence/audit-follow-up-2026-12-19.json) records build commit `c8bed0c` and source fingerprint `b6eac53343cd929af6c8be229ec199354dfae979ee9a0915c3bb8e6457390818`. The [current failure drills](evidence/phase9/drills.json) and the mounted desktop runtime have the same fingerprint. The Apple Silicon preview DMG uses ad hoc signing and has SHA-256 `2a31173e3954afcb5073ba435ba0458bc63b894ea8e0f2a607ba2127c074b201`.

| Phases | Checked on this build | Open |
| --- | --- | --- |
| 0–1 | 265 main tests passed. All four stdio probes passed. 320 default app operations and 333 total app operations matched the contracts. | Hosted checks, delivery, device and permission evidence |
| 2, 5 | 484 LMMS tests passed. The mixed MIDI and audio project passed eight native render comparisons. Mix-only export now checks its isolated stems as well. | Three Atelier checks, Decent Sampler with VSCO-2-CE, MCP Inspector and the intermittent LMMS trigger |
| 3, 4 | Tested pitch and timing readback, Audio Unit identity, installer checks, controller events and arrangement verification using fixtures or virtual MIDI. An offline MPC bundle contained eight parts and two aligned 186,000-frame WAVs. | No MPK ports or MPC Beats installation detected. GarageBand 10.4.15 was closed and Terminal lacked Accessibility. Run [supervised checks](engineering.md#supervised-checks) with the actual devices, app controls and audio output. |
| 6 | Apple on-device discovery, tool probe and song-list call succeeded. A disposable Keychain credential survived two host restarts, authenticated on loopback and was removed. OpenAI and Anthropic formats passed using local fixtures. | Paid or external provider inference, configured audio workers and weights |
| 7 | The bridge rebuilt from cached archives and passed all 13 operations on a private LMMS process with dummy drivers. The saved project hash was unchanged. A [separate review packet](release.md#audio-evidence-and-bridge-review) binds the tested binary to its source, notices and receipt. | Redistribution decision pending. The desktop package excludes the plugin. |
| 8 | Five Rust tests and seven Studio browser scenarios passed. The mounted preview passed signature, offline resources, access controls and WebView checks with 332 tools. The registry exposed all seven app operations under approval. | Accessibility attribution, recording access, real app execution, production signing and notarization |
| 9 | Six native failure drills passed, including the interrupted render skipped by the ordinary test suite. The release gate returned 2 for missing local, API and MCP records. | Three separate live sessions on one reviewed image, listening and owner acceptance |

### Sample timing and reconstruction

At 124 BPM the 71,226-frame test WAV occupied a fractional tick count. Rounding to 147 ticks ended the solo at frame 71,129, omitting 96 input frames. Mix and solos agreed within three PCM units. Independent source comparison caught the missing tail. Automatic sizing now uses 148 ticks for that input. A dedicated test preserves the prior nearest-tick behavior when the operator specifies an explicit trim.

Synthetic losses of 1, 16, 47, 48 and 129 frames now fail on either stereo channel, including differences below the whole-song RMS limit. The [replay command](verification.md#audio-and-native-app-checks) rejected both archived failures at −45.86 and −38.57 dB and localized the independent native comparison to frames 41,984–42,000. The timing correction explains the truncated tail. The cause of the earlier intermittent mid-render loss remains unknown. Retain failed attempts and keep the source continuity, peak and total residual checks enabled.

### Rehearsal results

Two sets of four disposable rehearsals completed. Each used a virtual MIDI source, simulated GarageBand, native LMMS and an offline MPC bundle. The last set recorded the new sample checks. Each run verified 45 original files, eight bars, 64 MIDI notes, two imported WAVs and four rendered stems. All four passed on their first render set. The Apple model generated the capture arguments twice before dispatching one action.

| Client in the last set | Mix residual | Peak PCM difference | Source gaps |
| --- | ---: | ---: | ---: |
| Direct MCP | −65.23 dB | 3 | 0 |
| OpenAI HTTP fixture | −65.34 dB | 3 | 0 |
| Anthropic HTTP fixture | −65.13 dB | 3 | 0 |
| Apple on-device | −65.26 dB | 3 | 0 |

The three [live runs](release.md) require a physical device, actual applications, real client sessions and owner observations. The recorded rehearsals grant no live credit.

## Studio preview on December 22, 2026

The [local verification report](evidence/studio-qualification-2026-12-22.json) covers engineering commit `60af595`. The Apple Silicon image is an ad hoc preview. The [release gate](release.md) stays open with **zero of three live runs**. No software was installed, no account was activated and no API inference or external publication was performed in this check.

| Area | Verified here | Still open |
| --- | --- | --- |
| Phases 0–2 | Four direct stdio probes, schema checks for 336 default and 349 total app operations. 277 core and 483 LMMS tests passed. | Hosted CI and GitHub delivery. Seven default skips cover the pinned GarageBand donor, interrupted render, four dependency tests and OGG encoding. The interrupted render passed separately in the six drills. |
| Phase 3 | 97 default GarageBand tools. Tested stereo handoff, refusal of wrong bar and original integrity with a simulated adapter. | Terminal Accessibility was unavailable. Verify real app permissions, MPK selection, piano roll, meter, key, Audio Units, exports and restoration with an expendable project. |
| Phase 4 | 64 Akai tools. One physical MPK mini IV exposed four USB inputs and five outputs. Software Center 1.41.0 was detected in Downloads. | No cue arrived in 90 seconds or the subsequent five-minute check across all four inputs. A silent window is inconclusive. Performance, sustain, physical transport and DIN remain unverified. The owner has no DIN cable. The installed Software Center, MPC 3 Beats and Studio Instrument Collection checks did not pass. |
| Phase 5 | Verified refusal of three bad native renders. Two separate smoke comparisons then passed at about −72.18 dB. The guarded smoke export used one attempt. | The three longer series stopped at comparisons 25, 27 and 1. The 30-comparison requirement remains unmet. |
| Phase 6 | Apple on-device inference executed a read-only tool. Temporary model credentials survived restarts and were removed. Music credentials were restored, redacted and removed. Provider protocol fixtures passed. | Gemini service, ACE-Step, Lyria, optional audio workers and remaining providers need real configuration and supervised checks. MCP Inspector is missing. |
| Phase 7 | All 13 live LMMS bridge operations passed against an isolated project. A separate distribution review packet was generated. | Distribution review remains pending. The bridge stays outside the app. |
| Phase 8 | Eight Studio browser tests and five Rust tests passed. The mounted DMG passed offline bundle, signature, scoped access and WebView checks with 358 host operations, including 22 host-specific operations. | Finder denied the default disk image layout step. The local packager produced the validated DMG without Finder automation. Developer ID signing, notarization and owner permissions remain open. |
| Phase 9 | Six native drills were rerun for the same source fingerprint as the mounted preview. Earlier drill evidence was archived. | The notarized candidate, prerequisites, Apple, Gemini and Claude Code runs, screenshots and owner review are outstanding. |

### Native audio findings

The first series showed an exact one-frame advance of stem four. In the second series the same stem ran one frame early until frame 58,880. Both channels then lost 153 frames. Frame 59,033 repeated the next frame, and the rest matched the reference from frame 59,034 onward. Replaying both recordings reproduced these classifications. In the final series the very first mix failed reconstruction and the failed session report was retained. The historical synthetic fixtures continue to fail as expected.

The detector never shifts a delivered file or changes the acceptance thresholds. The host can attempt one fresh render for a completed, measurable mismatch after verifying the inputs. A guarded retry cannot qualify a clean series. The observations establish the failure patterns. They do not establish an internal cause in LMMS.

### Scope of later integrations

The Akai workspace offers profile guidance and visible-preset search and recall. Profiles require individual hardware tests. The [music interface](music-studio.md) includes native request formats for ACE-Step, Lyria, ElevenLabs and Stable Audio. Four other engines require an owner-provided worker. Suno and Udio are handoffs. None of those music services received a live request during this check.
