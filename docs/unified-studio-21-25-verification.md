# Unified Studio engineering and verification · Phases 21–25

28 December 2026 · macOS on Apple silicon · Local development branch

## What works in this checkout

Choose **Studio → New** to set up a production. Leave all three apps unchecked to work in Snoop alone. **New chat** and ⌘ N keep the selected song. **Open** checks manually opened documents. **Resume** checks the last attached song. **Production** returns to an active setup. Closing the panel keeps the session alive. **Stop** releases owned MIDI routes and stops playback. Finish an armed take separately.

Only the desktop owner receives the Studio control API. The MCP client and model tool catalogue gain no new production commands. No model is required. Automatic project creation requires saved startup preferences. It has a skip window and never automatically arms MIDI. A live session can be ready for a subset of operations while individual edits or timing remain unavailable.

All code paths below refer to this checkout. The source plan is `unified-studio-phases-21-30.md`, dated 28 December. This record covers its 48 numbered requirements through 25.12. The owner’s original plan is unchanged.

### Evidence levels

- **Tested** means the stated scoped behavior passed a local check. Fakes are identified. A simulated app cannot qualify a native operation.
- **Built** identifies source paths that compile and require additional operation-specific testing.
- **Partial** describes a narrower implementation or a specific remaining engineering gap.
- **Live required** identifies a physical or supervised procedure still needed for acceptance.

## Reproduction and evidence

Use an isolated checkout on an Apple silicon Mac with Node 24, the pinned LMMS build and Xcode command line tools. Use a disposable test account for live tests.

1. Run `npm ci`, `npm run build:helper`, and `npm run build`. The helper build includes the Swift digital cursor check.
2. Run `node --test tests/studio.test.mjs` and `npm run check`. The latter includes the focused cases. The local HTTP tests need access to loopback. The LMMS file test needs the application’s dump command.
3. Run `npm run studio:test`. Playwright uses the real host API behind a desktop IPC fixture. It exercises a blank production through end-session and resume, plus the existing app screens.
4. Run `npm run studio:build` and `npm run desktop:stage`. The isolated staged host should start in Idle and reopen the same revision after restart. For the Rust shell, run `npm run desktop:test` with the repository toolchain.
5. Build the optional bridge separately using `bash bridges/lmms-bridge/build.sh`. The script verifies pinned source archives, then compiles against the installed LMMS binary. For desktop-first startup the host checks `Bridge/libsnoopbridge.so` under the Snoop state directory. A prearranged private launcher socket also works with a compatible bridge. The bridge is outside the standard app payload. Installing, distributing or launching it is a separate operation.
6. Run `packages/ax/bin/studio-clock --probe` to exercise the actual cursor without opening an audio device.

| Check | Observed result |
| --- | --- |
| Focused production cases | 26 passed, included in the main run |
| Main Node tests | 337 passed, 2 skipped |
| LMMS suite | 483 passed, 5 skipped |
| Browser suite | 20 passed |
| Build and staged resources | Studio production build succeeded. Node 24.13.0, 28 packages and five native helpers staged. |
| Staged host with isolated state | 382 tools. Idle, New, review, Ready, host restart, Resume at revision 2, capture disarmed. |
| Optional LMMS bridge | arm64 bundle built with verified dependency hashes. Local signature verified. No runtime handshake or live edits claimed. |
| Real LMMS file writer | Blank, keys and drum MMPs produced in temporary folders. Live Open replaced with a test boundary. |
| Digital render cursor | Stereo impulses matched at offsets 0, 101 and 700 using 64, 128 and 512 frame blocks. A second case wraps from a nonzero loop point. No mismatches at a one-frame measurement floor. |
| Native inventory | GarageBand and LMMS present. MPC 3 Beats unavailable in Applications. CoreMIDI returned zero matching physical MPK ports. |
| Rust desktop shell | The test command stopped before compilation because Cargo was unavailable. No rebuilt installer. |

The seven skips cover the pinned GarageBand donor, killed-render drill, three optional Atelier tests, the sampled VST3 route and a Vorbis encoder. These skips remain open. Browser fixtures, offline project validation, a compiled bridge and digital sample tests each have distinct limits.

## Phase 21 · Startup

| Step | Evidence | Implemented behavior and remaining work |
| --- | --- | --- |
| 21.1 | Partial | The host test checks passive state, no new song directory or adapter mutations and independent automatic startup. Browser tests cover passive boot. Complete the process and filesystem trace with each installed-app condition in an isolated macOS account. |
| 21.2 | Tested | Studio offers New, Resume and Open. The browser test retains song context across chat reset and verifies its explicit removal. |
| 21.3 | Built | Owner preferences, dated sequence preview, last linked ID, startup delay, skip, failure counter and recovery journal live in the encrypted host store. Exercise missing-volume recovery and two cold-start failures on the desktop. |
| 21.4 | Tested | The coordinator separates setup, review, active playback, capture, recovery and close. A request UUID survives retries. Epoch changes fence cancelled responses. Take state and transport state are independent. |
| 21.5 | Partial | App cards expose readiness, project, tracks, permissions or blocker, input and clock where available. Edition, activation, controller and audio readiness remain unknown where the app lacks reliable evidence. |
| 21.6 | Built | New launches missing processes once per request. Existing documents block provisioning. Open requires explicit identity and mapping review. Test macOS restoration, consent sheets and launch races with real apps. |
| 21.7 | Built | The worker receives a reserved private socket before startup. The optional bridge checks owner, permissions, signature, Qt and LMMS build, socket and protocol. Actual startup and restart on the target Mac remain open. |
| 21.8 | Tested | Fixtures cover seven nonempty selections, explicit Snoop-only, a denied third participant, cancellation, stale scans, owner exclusion, repeated polls and recovery. A selected peer cannot disappear from the barrier silently. |
| 21.9 | Partial | Keyboard-accessible controls, status text, dialog dismissal, reduced motion, profile display and Stop are present. Verify the new panel with VoiceOver, native focus changes and minimum-size desktop windows. |

## Phase 22 · Common production

| Step | Evidence | Implemented behavior and remaining work |
| --- | --- | --- |
| 22.1 | Built | The Adapter interface and coordinator split inspection, preflight, launch, creation, identity, field updates, readback, monitoring, transport and disconnect. Unsupported capabilities stay unavailable. |
| 22.2 | Live required | Each licensed application needs an observed create, save, supervised close, reopen, native edit, host edit and independent readback. No fixture counts toward this experiment. |
| 22.3 | Partial | Durable request and production UUIDs precede launch. Names use a validated title, date, sequence and independent slug. Path collision and setting checks exist. Some native layouts and key signatures require manual confirmation. |
| 22.4 | Built | All selected apps and workspace capacity are checked before song creation. Unrelated documents block New. Native chooser and activation behavior still need supervised testing. |
| 22.5 | Tested | New goes through the existing song plan and immutable apply-to-copy operations. Empty songs have no dummy notes. Keys and drum arrangements have stable part IDs. |
| 22.6 | Partial | GarageBand checks the chooser and untitled identity, applies timing, checks tracks and uses Save Copy. Confirm language support, software instrument, track assignment, audible starter arrangement and package persistence. |
| 22.7 | Built | Blank and populated MMP files pass local validation. The new bridge Open command accepts only an idle clean instance, matching token, reserved workspace filename and file digest. Verify actual loading and subsequent save in the same process. |
| 22.8 | Partial | MPC uses guarded Accessibility actions for New and Save As, then verifies XPJ identity, visible sequence, pad bank, tracks and asset checks. A missing or ambiguous control stops the operation. Activation, version-specific controls, assets and supervised reopen remain unverified. |
| 22.9 | Live required | Adapters implement conservative readback and transport checks. Prove both edit directions, hardware response and heard output on each installed version. |
| 22.10 | Tested | Review verifies the entire selected set again and writes a version 2 link revision. Fake peers cover an empty link map and confirmed assignments. Absolute native paths stay out of the portable link. |
| 22.11 | Tested | A simulated lost MPC acknowledgement after Save resumes using the same request and already verified files. Ambiguous attempts require inspection. Cancellation retains recoverable work. |
| 22.12 | Tested | Open and Resume use inspected saved documents, without automatic replacements. Changed selection requires explicit review. Existing MIDI, audio and project transfers remain deliberate actions. |

## Phase 23 · Durable links

| Step | Evidence | Implemented behavior and remaining work |
| --- | --- | --- |
| 23.1 | Tested | Version 1 fixture retains mix, clip and print references. Missing, disconnected, incompatible and malformed bindings are covered. Existing linked-audio tests check stale media. |
| 23.2 | Tested | Legacy normalization and version 2 separate song participants from track membership and accept empty prepared sessions. Duplicate tracks and unknown players fail validation. |
| 23.3 | Built | A new revision contains the versioned link. The chooser lists verified committed manifests. Older strict version 1 readers reject the newer shape. Check historical version 1 migrations against real archived projects. |
| 23.4 | Partial | Fingerprints, native IDs and track inventories gate reuse. Unique names and roles generate suggestions for review. Richer content similarity, rename and duplicate scoring remain open. |
| 23.5 | Partial | Canonical paths, file identity and guarded workspace creation prevent silent substitutions. Manual reattachment handles changed identities. Persistent macOS access grants and complete missing-media checks across external volumes remain open. |
| 23.6 | Tested | Reopen acquires fresh live tokens and checks the expected participants. Simulated host restart does not restore recording, prior consent or active MIDI outputs. |
| 23.7 | Built | New revisions invalidate affected prints, stale reviews and mismatched links. Removing one participant and copying an older revision preserve historical manifests. Audit legacy patch and print reuse in the field. |
| 23.8 | Tested | Single-host lock, generation fencing, immutable parent checks, migration reference, copyable assignments and rollback as a disconnected revision are present. Tests cover competing host and revision recovery. |

## Phase 24 · Controller

| Step | Evidence | Implemented behavior and remaining work |
| --- | --- | --- |
| 24.1 | Partial | CoreMIDI discovery filters physical inputs by identity, direction and role. Virtual sources are excluded. Verify actual device naming, aliases and hot replug with the MPK. |
| 24.2 | Partial | The router enforces channel masks, one owned virtual output and a separate capture tap. LMMS can expose active inputs. Other apps still require explicit owner confirmation that direct monitoring is isolated. |
| 24.3 | Built | Part selection follows its assigned player or an explicit lock. GarageBand selection is read back. LMMS and MPC require a confirmed native listener or track. Verify actual sound from every target. |
| 24.4 | Tested | The synthetic loop tests release sustain, held notes and bend on the old route, reject stale callbacks and preserve interruption markers in armed capture. Repeat with real USB reconnects. |
| 24.5 | Partial | Unknown control ownership fails closed. GarageBand controller status is consulted. Snoop accepts bounded Play and Stop messages and ignores Record. Full MPC, LMMS and physical transport ownership mapping is unqualified. |
| 24.6 | Live required | Synthetic tests cover pads, keys, pressure, CC, sustain, pitch bend, channel filtering and rapid switches. Capture isolated audio and physical MIDI through each app before claiming one audible listener. |
| 24.7 | Live required | USB and DIN are separate. Use only a supervised, isolated five-pin return path with a matching interface. No DIN claim follows from USB detection. |

## Phase 25 · Editing and playback

| Step | Evidence | Implemented behavior and remaining work |
| --- | --- | --- |
| 25.1 | Partial | Field rows report observe, write, readback, precision, state and prerequisites. Runtime adapter support has no standing as per-version live qualification. Record measured evidence for each supported build. |
| 25.2 | Built | Serialized adaptive polling bounds work and checks full current state. Gaps, permission loss and changed identities interrupt propagation. Prove sleep, bridge loss and stale replies under live app load. |
| 25.3 | Partial | Rational absolute timing conversion rejects collapsed or unrepresentable LMMS notes. Unsupported expression needs reviewed transfer. Independent identity for ambiguous repeated notes remains conservative. |
| 25.4 | Tested | Reconciliation retains local, prior and incoming candidates in a checked revision before native writes. Nonoverlapping notes merge. Conflicts keep Snoop by default. Tests restore a prior incoming tempo as a new revision. Unsupported edit types remain manual. |
| 25.5 | Tested | Writes use per-destination identity and state checks, readback, origin receipts and a persistent incomplete-delivery record. A restart after simulated MPC failure updates only the missing destination. |
| 25.6 | Built | Mixer rules bind a specific mapping and fields with a 24-hour expiry and bounded uses. Default changes require review. Destructive whole-clip writes are excluded from rules. |
| 25.7 | Partial | Simulated tempo edits cover all six ordered paths. LMMS can expose one simple clip per track. GarageBand and MPC live note edits, wider expression and automation rely on reviewed handoffs. No automatic donor or XPJ import. |
| 25.8 | Built | Native playback checks stable identity, reviewed mappings, recording, cycle, solo, fixed tempo and meter, then coordinates seek and Play. An uncertain acknowledgement initiates guarded Stop. Verify actual playback ownership and changing maps separately. |
| 25.9 | Partial | Native playhead ranges incorporate read time and tick or beat resolution. Three same-direction intervals beyond 100 ms trigger a drift indication. Physical clocks, real latency and safe re-cue need measurement. |
| 25.10 | Partial | A 48 kHz Swift render callback uses prebuffered PCM, verified prints and optional dry preview voices. Device changes interrupt playback. Native isolation is explicitly confirmed. Seamless live buffer replacement and hardware compensation still need qualification. |
| 25.11 | Tested | Software cursor tests cover stereo lane offsets, start, seek, sustained playback and loop wrap with zero digital mismatches. Hardware loopback and device jitter are unmeasured. |
| 25.12 | Partial | Injected startup refusal, stale identity, cancellation, lost acknowledgement and partial delivery are covered. Exercise actual rate changes, sleep recovery, moved playheads and bridge termination during playback. |

## Supervised acceptance sequence

1. Use an isolated owner account and fresh workspace. Record the exact host, OS, app editions, bridge build, MIDI ports, audio interface and device rate. Confirm no personal project is open. Protect the recordings and absolute paths locally.
2. Observe passive launch with missing and offline dependencies. Then choose each nonempty app subset and explicit Snoop-only. Deny the last permission and confirm no project, capture or playback crosses the barrier. Test automatic startup, skip, failed launch, restored documents and repeated Ready notifications.
3. With disposable documents only, record each native filename, identity and asset check. Manually close and reopen the documents in a different order. Compare saved and reopened settings and tracks. Interrupt one save and verify no duplicate or overwritten counterpart.
4. Change one mapped field at a time in each direction. Review exact values and changed revisions. Create simultaneous conflicts and interrupt one destination. Verify all alternatives remain recoverable and that a successful destination receives no duplicate write.
5. Enable one monitored track. Capture USB events with explicit arm. Hold a note and sustain while switching through all three apps and changing the lock. Disconnect and reconnect the controller. Verify one note-on, one release and one isolated audio response per intended event. Test DIN separately only with the correct loop.
6. Run native start, seek and stop at constant tempo and meter. Log each peer’s uncertainty and drift measurements. Trigger Stop during a delayed operation. Separately record the 48 kHz common-clock output with independently observable impulses. Log measured offsets, skew, jitter, dropouts and hardware latency. Change device rate and verify playback stops.
7. Keep a result per step with the build, expected and actual result, evidence digest, affected app and recovery action. A missing dependency stays unqualified. Three-way live editing, device precision, owner acceptance, installer signing and public release remain separate decisions.
