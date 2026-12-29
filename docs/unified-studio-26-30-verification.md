# Unified Studio implementation and evidence for Phases 26–30

28 December 2026 · Apple silicon · Local engineering preview

**Acceptance is open.** This record covers 49 numbered steps. Some capabilities have only fixture evidence or require manual transfers. The hard live gates include all earlier phases, app permissions, hardware, independent timing and three witnessed workflows. No public build is authorized.

The source requirements come from the 28 December unified Studio plan. The numbered list, matrix and mode-specific steps are preserved in [the locked inventory](../scripts/unified-studio/inventory.json). Earlier work is described in [the 21–25 record](unified-studio-21-25-verification.md). A fixture demonstrates behavior under controlled inputs. Live qualification requires the actual installed apps, physical controller, verified playback and a reviewed candidate.

## Using the preview

1. Open Production. Start a song, or connect manually opened projects. Verify the track mapping before continuing. Keep personal sessions closed for tests.
2. In Instruments & prints, review the desired player, original sound and preset. Use an exact Library path. Leave the Library visible on the selected software instrument. A proposal changes no patch. Load, check selection, audition at a low monitoring level and accept separately. For opaque panels verify the sound manually. Keep drums on their original kit if assignments differ.
3. Use Plan edits & review activity for a manual plan or the selected model. Tell the planner the MIDI part ID. Review steps and affected parts. Velocity and transpose apply to the entire part. Edits create Snoop revisions. Review any native transfers separately. The regular Music queue handles paid generation and references.
4. Select and isolate one USB route. Arm MIDI explicitly. Stop transport pauses playback and keeps the recording running. Mark take adds a time marker. Disarm and save original flushes the take. Release MIDI monitoring, inspect a take and save an editable copy. Stop ends forwarding and treats any armed recording as interrupted.
5. Scan the return folder, then place separate stereo WAVs there. Include one independent additive reference mix per contributing application and one combined reference mix. Rescan, choose one source or an exclusion reason per part, enter start offset and any silent latency in 48 kHz frames, then confirm the current mix. Keep all tails. The app preserves the original MIDI.
6. In Sessions, review the master and settings and approve explicitly. Check the measured values and audition the verified master. The output folder includes editable MIDI, stems, mix, master WAV, report and checksums. Retain the source library with the raw performances. A package is for private review until the owner clears all rights.
7. If interrupted, inspect Recovery & storage, check native changes, keep both copies where necessary and reconnect all peers. Review the take list and save a recovered prefix as a new revision. Re-arm only after checking the route. Restoring an earlier Snoop revision creates an unlinked copy. Back up the full library and private host state before reverting a build. Open newer sessions only with a compatible build.

## Phase 26 · Sounds

| Step | Evidence and limits |
| --- | --- |
| 26.1 | The v2 link stores sound proposals, original patch, per-app preset names, observed path, verification method, accepted route, lock and print digest. A chat draft carries no verification. |
| 26.2 | Exact-match selection in sound.ts prioritizes a lock, verified selection, Library and AU candidates. The review form supplies an explicit candidate. Automatic discovery across all installed presets and plugins remains limited. Drum proposals require matching assignments entered by the owner. |
| 26.3 | routing.ts uses one focused software track. A selected app lock and track identity are checked. Use prints for independent sounds, samples, audio and Drummer. Actual concurrent routing is unqualified. |
| 26.4 | The Swift helper reads the visible Library path. native.ts and sound.ts check the selection, send a quiet bounded note only on request, and offer a separate GarageBand-only meter. Opaque panels need a manual check. Hardware audibility and AU activation remain open. |
| 26.5 | returns.ts, repository.ts and master.ts compare timing, song, link, source and audio digests, invalidate stale returns and exclude duplicate playback. Unobservable native effects and automation require a new owner-confirmed export. |
| 26.6 | ProductionReview.tsx exposes the editor, player, original, print, proposal, audition and previous choice. Manual inspection is required where the application hides controls. |

## Phase 27 · Workflows

| Step | Evidence and limits |
| --- | --- |
| 27.1 | StudioModels.planner reads profile metadata only. A submitted request checks eligibility, endpoint and credentials. Fixture clients exercise local and Gemini protocols with no real API traffic. |
| 27.2 | workflow.ts validates up to 12 ordered steps, dependencies, fan-out, selected apps, parameter limits and projected song validity before execution. Allowed operations are velocity, transposition, constant tempo, peer inspection and user waits. No arbitrary tool execution. |
| 27.3 | Review displays the request, endpoint, parts, intended operations, wait points and previous receipts. Removing an optional step validates the remaining graph and changes the approval digest. |
| 27.4 | A named velocity rule applies to one linked MIDI part and project scope with bounds, expiry and use count. It ends on stop or host shutdown. The existing dispatcher policy stays in force for general tools. |
| 27.5 | Owner-only Studio commands sit behind the HTTP owner check. The model can return a proposal only. Mastering has no standing resource grant. Arm, model access, permissions and reference or billing decisions remain separate. |
| 27.6 | Encrypted plans retain the next step, digests and receipts. Changed scope blocks execution. Running steps with missing acknowledgments become unknown. An interrupted model request cannot automatically replay. The plan cannot guarantee completion of external jobs. |
| 27.7 | The separate Music queue, reference consent, clip digest and exact revision import remain in use. No automatic provider retries or billing inference. Cloud reconciliation requires provider inspection. |
| 27.8 | Production activity survives chat changes and retains completed, cancelled and unresolved plans. The existing Activity view still lists dispatcher actions separately. |

## Phase 28 · Recovery

| Step | Evidence and limits |
| --- | --- |
| 28.1 | recovery.ts records a monotonic command journal with prepared, dispatched, observed, committed where applicable, and complete checkpoints. Native substeps also retain existing creation and outbox records. |
| 28.2 | Session generations, route tokens, process ownership, bound track identities and stop checks fence stale callbacks. Live bridge removal and reauthentication still require supervised testing. |
| 28.3 | Revision writes use private staging, file sync, length and digest readback, atomic directory publication and quarantine. Concurrent-writer tests cover revision races. |
| 28.4 | Recovery classifies interrupted work, checks the latest manifest and never retries the interrupted dispatch automatically. A lost external acknowledgment requires inspection. |
| 28.5 | An interrupted active session returns through the readiness barrier. Emergency stop releases notes and attempts to finalize the prefix even after a transport failure. Reconnect stays disarmed. |
| 28.6 | Recovery displays the checkpoints and offers keep both, abandoned-plan handling, a redacted report, restore as copy and reconnection. Inspect and save recovered performances after readiness. |
| 28.7 | Warn at 20 GiB of revision data or below 512 MiB free. Arm checks space. Capture limits are 4,096 buffered events and 500,000 total events per take. Cleanup is restricted to reviewed completed diagnostics. Protected media and unreviewed evidence are retained. |
| 28.8 | tests/production.test.mjs injects a restart at each checkpoint and a failing journal write. The six legacy drills run separately. Additional operator probes cover simulated storage, UI and device faults. The full physical interruption and external service matrix is pending. |

## Phase 29 · Recording and master

| Step | Evidence and limits |
| --- | --- |
| 29.1 | A pending arm request never auto-arms. Capture starts only after the host acknowledges an isolated ready route. The header reports MIDI source, part, elapsed time, take and remaining events. |
| 29.2 | The existing CoreMIDI input streams to a bounded queue. The host keeps elapsed microseconds, source deltas, sequence, device and channel bytes. Checksummed chunks retain the verified prefix. A virtual hour is tested. Real-time endurance remains open. |
| 29.3 | Arm, stop transport, mark, disarm and emergency stop are distinct. MIDI arm starts no microphone, system audio or native recording. |
| 29.4 | The raw journal retains route and transport changes including time while stopped. Editable copies follow elapsed arm time and the saved tempo map. Seeking does not destructively rearrange raw material. Clock discontinuities flag interruption. |
| 29.5 | takes.ts reads the original revision and timing, verifies counts and note round trips, and publishes raw, original, quantized and editable data. An incomplete prefix requires a separate decision. |
| 29.6 | Owner-reviewed isolated stereo WAVs are supported from GarageBand, LMMS and MPC. These leave native mute and solo untouched. Automated three-app return, including MPC export, remains unqualified. |
| 29.7 | The collection form requires one decision per part, digest-bound files and independent references. The host checks channel count, latency padding, preserved tails and stale or duplicate sources. |
| 29.8 | Native groups and the combined mix must reconstruct at or below −60 dB residual and at most four peak sample units with zero clipping, gaps or silent stems. An intermittent native failure was reproduced on the earlier candidate. The precise trigger remains unexplained. |
| 29.9 | snoop_master_review and snoop_master support v2 returns. Settings and inventory are bound to the revision. Default output is −16 LUFS, −1 dBTP, no fade. The host decodes the delivered WAV independently and checks the processor’s measurements. |
| 29.10 | Private staging publishes a unique master folder with hashes and source take references. The host verifies the receipt before audition. The unit test uses a simulated processor. A separate integration check used the real processor twice, including once from the mounted preview. Live owner audition remains pending. |

## Phase 30 · Qualification record

The code revision for this test set is `efcaba9f57983ac5adb8f1ff5af9df47574f130a`. The verification note is a later documentation change. Use that exact code revision when recreating the environment. Previously built images and earlier test results cannot be combined with it.

| Step | Observation and remaining verification |
| --- | --- |
| 30.1 | Apple silicon, macOS 27.2.1 (26B131), Node 24.13.0, npm 11.6.2. The private identity includes dependency lock hashes and the separate plugin hash. The built-in stereo output was set to 44.1 kHz. Aligned playback requires 48 kHz. Buffer options, installed patches and the MPC edition still need confirmation. |
| 30.2 | Used isolated application state, disposable projects, calibration signals, fixtures and temporary test credentials. No personal project changes, vendor installs, firmware, account operations, paid inference or owner acceptance. Live preflight blocked. |
| 30.3 | [Local runner](../scripts/unified-studio/candidate.mjs) uses a read-only mount, checks the actual sidecar and binds the source, image, bridge and inventory. `audit` requires individual receipts, remeasures retained PCM and rejects incomplete sets. Tests in [production.test.mjs](../tests/production.test.mjs) also verify legacy release rejection. No live receipt was issued. |
| 30.4 | [Frozen cases](../scripts/unified-studio/inventory.json) cover 97 numbered requirements, 23 matrix rows and 27 mode steps, plus separate bridge and DIN conditions. The regression and measurement added after a late native dropout on 28 December retain the original failure and thresholds. |
| 30.5 | Clean offline checkout built from the same code commit with matching source and lock digests. The packaged and staged runtime manifests match. Five Swift helpers and 28 runtime packages were staged. A second byte-identical DMG is unproven. |
| 30.6 | 355 primary and 484 LMMS tests passed. Six skips listed below. Five Rust tests and all 21 Playwright checks passed. The browser suite uses the host with an IPC fixture. VoiceOver review remains pending. The 105-page manual covers 382 standard and 13 optional tools. The four MCP Inspector probes passed. |
| 30.7 | The exact DMG passed both packaging and standalone desktop qualification. Read-only mount, ad hoc signature, resources, manual, WebView startup, scoped API and sidecar lifecycle were checked. Launcher attribution identified Snoop. Accessibility remained unobserved and effective grants are unverified. |
| 30.8 | Rebuilt the optional LMMS plugin independently and ran all 13 live bridge tools in a fresh owned process. The saved project remained unchanged. Repeated through the mounted runtime, with new-token readback, stale request and incompatible version rejection. Full three-app relaunch and physical removal and reinstallation remain open. |
| 30.9 | Zero MPK ports observed. GarageBand 10.4.15 was already running. Terminal Accessibility was off. MPC 3 Beats was unavailable. No assertion of live hardware, AU activation, mapped transport, third-party plugin, inMusic activation, Keychain, inference or generator success. The codec check passed with the installed full FFmpeg. |
| 30.10 | All six existing drills passed, including the killed render. Five journal boundaries have restart tests. Fourteen additional controlled fault checks passed against the frozen source. See measurement notes for scope. |
| 30.11 | All 30 comparisons passed in three new native LMMS sessions on this code and installation. Each of the ten rounds per host rendered a mix and four stems. All were aligned, with zero gaps, clipping, silent stems or retries. The worst residual was −72.1772097 dB and the maximum absolute sample difference was 3. Independent readback of the archived WAVs reproduced all 30 results. These were disposable native CLI tests, separate from the supervised image workflows. |
| 30.12 | Local model A–I blocked by hardware, installed apps, permissions, verified model profile and physical performance. |
| 30.13 | Gemini A–I blocked by those same conditions and separate API, budget and data authorization. No API traffic was initiated to qualify the model. |
| 30.14 | Claude Code 2.1.285 detected. Scoped API tests exercise access controls. The physical MCP workflow and owner decisions are pending. Three legacy rehearsals passed with fixture providers. They used MCP, OpenAI and Anthropic routes and cannot qualify these live modes. |
| 30.15 | Rebuilt and retested after diagnosing a parallel asset-build race and a native sample dropout. Kept the previous build and failure evidence distinct. Recheck the entire matrix after further source, signing or packaging changes. |
| 30.16 | Engineering delivered for local review. The mandatory live matrix is open. Unverified optional capabilities are excluded. USB MIDI and DAW control each need independent proof. The separate physical five-pin DIN release condition remains open. |
| 30.17 | Owner decision pending on 28 December 2026 for the digest below. The local package includes the private evidence index, exact preview, a source snapshot and a synthetic calibration project. Actual musical audition and screenshot review require the supervised runs. Public release remains separate. |

### Interpreting the evidence

On the earlier code revision `5ff0d4a`, round five of the first reliability session failed on stem four. The two channels dropped frames 56,600 through 56,612, repeated frame 56,613 and then lagged the reference by one frame. The additive check measured −49.961257 dB and a peak difference of 837 units. No clipping was found. The new diagnostic verifies the entire prefix, gap, repeated frame and shifted tail against a separate render. It never repairs or shifts a failed render. The previously used lead of one silent bar was shorter than the observed time to failure. The revised guarded LMMS path schedules whole silent bars targeting eight seconds, capped at 32 bars. It still checks the pre-roll and preserves the intended grid. Only plain constant-tempo imported samples in eligible projects receive this change. A timing reset is consistent with the data, but the precise origin of the interruption is unproven.

The clean suite skipped the following cases. These are tracked individually even where another command exercised the feature.

- The pinned native Save Copy donor requires a disposable approved project.
- The destructive process interruption drill is separately enabled and passed under `qualify:drills`.
- Atelier groovebox creation and rendering require `LMMS_ATELIER_DSP`.
- Linked Atelier MIDI, preset and curve rendering also require `LMMS_ATELIER_DSP`.
- The real instrument checkout requires `LMMS_ATELIER_INSTRUMENTS`.
- Sampled VST3 output requires explicit opt-in, the Python worker, Decent Sampler and the VSCO library.

The four dependency blocks explain the nonzero optional integration command. Preflight reported missing hardware and MPC. Neither command was counted as a pass.

### Additional measurements on the frozen source

[Host/Studio scenarios](../tests/studio.test.mjs) and [candidate and recording tests](../tests/production.test.mjs) are maintained tests. The separate private review folder includes the expanded operator probes and their logs. In a checkout of the code revision, run the supplemental JavaScript files with `node --input-type=module < PATH`. The offline Swift exercise compiles the same Cursor with a test driver. These timings reflect this Mac under build load, with simulated app responses and immediate review.

| Origin of 100 tempo edits | Median ms | p95 ms | Worst ms | Destination writes | Lost |
| --- | ---: | ---: | ---: | ---: | ---: |
| LMMS fixture | 264.96 | 521.24 | 1425.54 | 200 | 0 |
| GarageBand fixture | 331.58 | 802.68 | 1274.07 | 200 | 0 |
| MPC fixture | 362.03 | 718.59 | 787.45 | 200 | 0 |
| Snoop | 398.49 | 782.48 | 1270.37 | 300 | 0 |

- Digital cursor at 48 kHz completed 100 starts and 86,400,000 loop frames per buffer size (64, 128 and 512 frames). Each offline 30-minute equivalent had zero samples of drift or channel skew. Hardware latency, real-time overruns, device changes and the prior-build CPU and memory comparison are open.
- A virtual hour used two destinations and 115,249 ordered events across 900 chunks. Recovery verified elapsed microseconds and sequence order. Original and quantized MIDI each measured 464,862 bytes. The raw take measured 13,699,348 bytes. No physical hour-long performance occurred.
- Simulated bridge token replacement, GarageBand denial, MPC exit, missing volume and stale observation after wake stopped dispatch. Following restart, Retry checks and explicit link review reopened the original revision with no duplicate creations. The first supplemental driver called the separate unfinished-setup command in error. That attempt and the corrected rerun are both retained.
- Fault injection covered a full disk, denied writes, removed storage, overrun, clock reversal, device loss and UI interruption. The interrupted capture stayed incomplete. Two unacknowledged execution states remained unknown without replay. These simulations did not revoke macOS permissions, disconnect hardware, interrupt a paid service or force an OS shutdown.
- [Master measurement](../scripts/unified-studio/measure-master.mjs) used three separately identified calibration inputs and the real processing providers. The frozen checkout and mounted runtime produced the same two-second 48 kHz stereo WAV at −16 LUFS, −9.57 dBTP and zero clipped samples. All seven transfer entries were checked and preview readback succeeded. Use low volume for calibration noise. This test did not capture any third-party app's sound.
- The mounted bridge check used the exact image's Node, server and host. The development test client and project fixture came from the checkout. The plugin verified fresh connection tokens, stale token rejection and an unchanged saved project, with dummy audio and MIDI drivers. GarageBand was a fixture in the linked pull. No installed application was modified.

### Status by audience

| Concern | Current boundary | What closes it |
| --- | --- | --- |
| Songwriter | Snoop revisions, reviewable MIDI plans, armed take handling and checked WAV imports are available. Native sound controls depend on visible tracks and panels. | Confirm the actual chosen instrument, compare the previous choice and a fresh print, and audition the final stereo mix. |
| Studio operator | A detected application or MIDI port is insufficient to prove control. The hardware and three-app workflow remain open. | Use a disposable library, check the three project identities, verify the MPK music and transport ports separately, monitor only one route and check the output rate before enabling playback. |
| Engineering | The supported plan operations are deliberately bounded. Unobservable plugin state, automatic three-way stem export, full hardware interruption coverage and real-time performance measurements remain open. | Reproduce with instrument and device identities, measure each enabled direction on live peers, retain first attempts and verify a clean recovery without touching personal projects. |
| Release | Local engineering preview with no live sign-off. | Keep owner review, developer signing, hosted checks, independent distribution review and legacy release evidence separate. |

### Review package and rollback

The files below identify the single local engineering preview. Do not mix it with the earlier failed image or the intermediate desktop build. Keep the plugin separate. It has its own distribution requirements.

| Item | SHA-256 |
| --- | --- |
| Snoop_0.0.0_aarch64.dmg | `4c890f284b402a4bc74d029773b85ed9cef62a3d91eea1ef42e0596135053b3a` |
| Source inputs | `be242575a990d04fe315c3e9d05d4c622ac79c8ad47c7c6580d4978f34f7009c` |
| Mounted runtime manifest | `6855d17808bf6047cdccb4c13e8d7ed7157f0cb178964c2f86f61485eec583a0` |
| Separate LMMS plugin | `a5c6f0220806fda407787d7c36c477caf322d83765ae7013edcef83b9fa55228` |
| Calibration master | `e5491a389e79c73d4a0ecd0967df6a4a46d287477eddcd6b2db48868e4a74ab5` |
| Local candidate identity | `bc583f29af51254680087f8adae64525869e6505dd4e4cce555625be045d48de` |

1. Keep the review directory private. Verify the image with `shasum -a 256 -c SHA256SUMS`. The local ad hoc app is on the image. Keep the previous installed build intact. Respect macOS permission prompts. The code has no Windows qualification.
2. To reproduce the checkout, clone the local source bundle and switch to the exact detached commit above. Use the pinned Node and Rust tools, run `npm ci`, `npm run build:helper`, `npm run build`, then `npm run verify:clean`. Compare the source and lock digests. The image is independently hashed. Rebuilding creates another image requiring its own checks.
3. For the optional live bridge use LMMS 1.3.0-alpha.2 with Qt 5.15.19. See [bridge setup](../bridges/lmms-bridge/README.md). Use a separate private project and fresh process. The host checks `Bridge/libsnoopbridge.so` inside its state directory or connects to a configured private endpoint. Inspect and verify the exact plugin digest before enabling the endpoint. The runner does not install a plugin.
4. For a read-only image check from the exact clean commit, create a new empty private folder outside the repository with permissions 0700. Run `node scripts/unified-studio/candidate.mjs inspect "$DMG" "$BRIDGE" "$PRIVATE"`. The identity includes the software environment. Adding missing software changes it. Freeze the new environment before supervised runs. Keep production credentials and all personal DAW files out of test runs.
5. Follow plan steps A–I independently for local, Gemini API and Claude Code through MCP. A live run requires an explicit decision for that mode and local candidate. Use `live` with the same three paths and the approved mode, then inspect the session receipts. Keep the private screenshots and objects with their hashes. Check all case records before `audit`. Missing evidence or a rejected step stops acceptance. A passing automated audit still leaves owner review pending.
6. End the session, release MIDI and quit only the disposable apps. Preserve any incomplete takes, both revisions and unresolved receipts. To revert the preview, eject its volume and use the prior app with a compatible backup. Reopen newer revisions with their matching build. Snoop rollback cannot undo external unsaved changes, vendor charges or account actions.

Owner review is pending. After the three supervised runs, review project identity on resume, heard instruments, physical mapping, motion of notes between editors, recovery after interruption, timing and the final master. Record the decision with the date and exact candidate hash. Signing, notarization, independent bridge licensing review, hosted CI and publication remain outside this local record.
