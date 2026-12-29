# Snoop unified studio | Engineering plan for Phases 21–30

**28 December 2026 · Design and implementation backlog · macOS engineering preview**

Start or resume a named production in Snoop. Open the selected compatible applications, show which project belongs to each, preserve the original performance and prepare a traceable final WAV. Keep the song usable when an application is offline.

This document extends the product roadmap through Phase 20. The separate session milestones numbered 10–17 describe earlier engineering work. Numbers 21–30 below refer to the product roadmap. Every unchecked item is planned work. A requirement, proposed interface or test case here is not evidence that it shipped.

**Jump to a phase**

[21 — Startup](#phase-21) · [22 — New projects](#phase-22) · [23 — Persistent links](#phase-23) · [24 — MPK](#phase-24) · [25 — Sync and timing](#phase-25) · [26 — Instruments](#phase-26) · [27 — AI workflows](#phase-27) · [28 — Recovery](#phase-28) · [29 — Recording and master](#phase-29) · [30 — Qualification](#phase-30)

[Acceptance matrix](#test-matrix) · [Evidence and handoff](#evidence-template)

## 1. What success looks like

A producer chooses **Start studio**, names the song, chooses GarageBand and LMMS, selects an MPK mini IV and sets a tempo, meter and key. Snoop shows what will open and what will change. On acceptance it creates or verifies the linked native projects, checks that each application has the right project, assigns each part a single player and reports anything it could not verify. The producer can record one take, compare variations, save, close, resume, reconcile an edit and review the WAV without guessing which copy they are hearing.

A second producer selects only LMMS with its compatible live bridge. They can create, edit and export without installing GarageBand add-ons, configuring a model, paying for a service or connecting a keyboard. With no bridge, saved-project tools remain available as a separate workflow. If a required peer is offline, the requested live session stays in Waiting.

**Terms used throughout**

| Object | Meaning and lifetime |
| --- | --- |
| Conversation | Temporary Studio chat and selected context. Resetting it leaves musical work and outstanding jobs intact. |
| Song | Versioned notes, audio, tempo, key, meter, parts and provenance. One revision is the latest accepted state. |
| Studio session | Durable association of a song with selected applications, native project references, device preferences and recovery state. |
| Project | An application-owned document. A GarageBand package, LMMS file and MPC project remain separate. |
| Run | One attempt to open, reconnect, record, sync or finish a session. Each step has an outcome. |
| Link | A reviewed connection between one song part, native tracks, optional clip and the app responsible for playback. |
| Print | Rendered audio from a particular part and sound. It can go stale even when the MIDI did not change. |

### Evidence and reuse

Baseline for this plan is [Snoop main at 67aba6c](https://github.com/splitintech/snoop/tree/67aba6c2188a926afaf887b7bc00e8e2e066e62a). The 24 December Red-Black ad hoc Mac rehearsal traces to `d9f9d19`. The intervening diff covers landing work, documentation and associated scripts. Recheck the working base before the first implementation change.

| Area | Existing evidence | Remaining engineering obligation |
| --- | --- | --- |
| Desktop | First host request starts a bundled sidecar. Boot reads tools, songs, model profiles, access, devices and Activity. In an isolated packaged-host check zero songs became one after explicit creation, with no binding or new editor. | Provide intentional project startup, readiness, cancellation and resume. Test the actual packaged UI. |
| Sessions | 17 session operations in a 382-operation default registry. The optional launcher can start LMMS and Snoop. The launcher's prerequisite check and prior bridge fixture do not establish a real two-editor session. | Support a user starting directly in Snoop, optional bridge discovery, real projects, durable identity and reconnection. |
| Files and sound | GarageBand receives playable MIDI as a fresh project. LMMS receives a new project with supported MIDI and audio. MPC receives a bundle. | Distinguish create, attach, open, sync, import and export. Verify return paths and prevent duplicate playback. |
| Hardware | USB music endpoint detection works. Software Control, DAW presets, MIDI input and DIN are separate capabilities. | Prove selection, ownership, note release, transport and hot-plug behavior on hardware. |
| Models | Prompts, model probing, tool discovery, dispatcher approvals and music jobs exist. A write, long job or pending approval can end a model turn. | Persist a bounded workflow beyond a conversation and resume only verified steps. |
| Audio and release | Earlier native comparisons and calibration mastering passed. Full live return, the original intermittent trigger, hardware and public release remain open. | Preserve legacy evidence requirements and add multi-app acceptance on a fixed candidate. |

Read the [architecture](https://github.com/splitintech/snoop/blob/67aba6c2188a926afaf887b7bc00e8e2e066e62a/docs/architecture.md), [session contract](https://github.com/splitintech/snoop/blob/67aba6c2188a926afaf887b7bc00e8e2e066e62a/docs/shared-session-plan.md), [product checklist](https://github.com/splitintech/snoop/blob/67aba6c2188a926afaf887b7bc00e8e2e066e62a/docs/implementation-plan.md), [qualification record](https://github.com/splitintech/snoop/blob/67aba6c2188a926afaf887b7bc00e8e2e066e62a/docs/qualification.md) and [release procedure](https://github.com/splitintech/snoop/blob/67aba6c2188a926afaf887b7bc00e8e2e066e62a/docs/release.md) together. Preserve all existing gates unless their owners explicitly revise them. An enabled tool, successful connection or simulated peer earns only the corresponding level of evidence.

## 2. Product decisions

The following choices came from the owner. Proposed numerical targets, type names and module boundaries in later sections are engineering recommendations to validate, not new owner commitments.

| ID | Decision | Consequence for implementation |
| --- | --- | --- |
| D01 | Show New, Resume and Open at launch. Automatic startup is optional. | Preserve a passive first run. Expose the chosen session and selected applications before enabling automatic startup. Provide a one-launch bypass. |
| D02 | GarageBand, LMMS and MPC 3 Beats are equal live participants from the first unified release. | Design for a set of participants, including all three together. A bundle export, visible window or MIDI send alone cannot qualify MPC as a live peer. |
| D03 | Launch the selected applications and create a common new project. This later clarification supersedes manual-only creation for New and automatic startup. | One Snoop song and linked, separate native documents share an identity. Existing work retains a manual attach path. Open and Resume must never create replacement projects implicitly. |
| D04 | Wait for every selected application. | Never drop a selected peer to reach Ready. Retry, cancel, or explicitly change selection and start a new readiness check. |
| D05 | Continuous bidirectional editing and sample-accurate playback wherever technically possible. | Measure each operation, direction and clock independently. Keep unsupported cells visible. No blanket timing or editing claim. |
| D06 | Prefer GarageBand sounds for all playable parts. | Route to a verified GarageBand instrument where possible. Keep source edits and native sound alternatives. Ask before substitution or loss. |
| D07 | MPK mini IV follows the selected Snoop track with a manual app lock. | Changing foreground windows alone cannot switch routing. Select one monitored destination and keep a visible lock indicator. |
| D08 | Allow saved, narrowly scoped automation rules for repeated sessions. | Bind the exact project, permitted operation, tracks, bounds, expiry and revocation. Keep destructive, paid and protected operations under individual control. |
| D09 | Reuse the last selected model profile when a prompt is sent. | No model prompt, cloud fallback, generation or paid probe at startup. Manual operation works without an available model. |
| D10 | Start MIDI capture at the start of each expressly armed session. | Arm is an intentional action for that session, separately from Play and app launch. No capture before arm or silent re-arm after restart. |
| D11 | Deliver original takes, editable MIDI, aligned stems and a reviewed stereo WAV. | Preserve original events independently of edits. Verify each deliverable and supply a manifest and review record. |
| D12 | Apple silicon Mac first and a separately verified optional LMMS bridge. | Keep the plugin outside the DMG. Live LMMS requires a working bridge. File-only LMMS cannot satisfy a selected live peer. |
| D13 | Complete testing after implementation, deliver a live-tested local candidate for owner review, keep public release separate. | Run incremental tests and a complete post-integration suite. Preserve blockers and a separate release ledger. No publication, signing changes or paid work is authorized by this document. |

### Startup, timing and conflict decisions

| ID | Confirmed behavior | Test that protects it |
| --- | --- | --- |
| F1 | New and optional automatic startup launch selected apps and create one common production. | A double click, recovery restart or retry never creates two productions. A previously open unrelated document is untouched. |
| F2 | Use one Snoop engine for sample-aligned playback of prepared audio. Label native live timing independently. | Prove frame placement digitally and validate native clocks separately. |
| F3 | Keep the trio connected when a particular edit is unsupported. Offer reviewed transfers and mark that capability unqualified. | An unsupported edit never becomes an automatic file replacement or a claimed live pass. |
| F4 | Save both sides of a conflict and prefer the Snoop version. | No losing edit is discarded. Prove recovery of both versions before any authorized write-back. |

**Implementation interpretation.** Existing projects remain manually attachable. The chooser is the default on a fresh install. The opt-in automatic path is equivalent to New with stored launch settings. It may execute only the bounded fresh-project actions covered by an existing owner rule. If any operation still needs individual approval, show the pending step. Never silently bypass a required review. Resume after a crash takes precedence over automatic New.

### What a user can expect

| Request | Observable outcome |
| --- | --- |
| “Start a new three-app session at 105 BPM in D minor.” | Show applications and prerequisites. Launch the selected apps. Create one Snoop song plus three uniquely named native counterparts. Verify document IDs and supported project settings before enabling play. |
| “Resume yesterday’s song.” | Load the latest valid revision and expected document descriptions. Recognize already open or manually reopened projects and recheck their identities. Show the previous routing without arming or pressing Play. |
| “Use this GarageBand synth for the part I edited in LMMS.” | Keep the LMMS clip editable, choose the verified GarageBand sound, prevent both from playing the part and mark old audio stale. |
| “Start capturing my MPK now.” | Present source, track, destination, capture scope and remaining capacity. Begin only on an explicit arm gesture while the required peers are ready. |
| “Stop, keep the take and give me a master.” | Stop safely, finalize the take, commit a new revision, reconcile source changes, present the master inventory and wait for the required review before rendering. |

## 3. Delivery architecture and order

### Work sequence

1. **Before coding** identify the exact base commit and create an isolated local implementation branch. Rebuild from the lockfile, capture current tests and failures, and prepare disposable licensed sessions. Keep the older concept checkout and the previous DMG intact.
2. **First vertical slice** implement 21.1–21.5, the observation probes in 22, 23.1–23.3, the read-only part of 24 and 25.1. Demonstrate three real project identities and one harmless observable change per application. Investigate MPC and GarageBand precision immediately. Resolve unsafe or opaque operations before investing in automatic writing.
3. **Foundation** finish 21–23 and the durable journal and fencing portions of 28. Feed synthetic disconnections through them before enabling live writes.
4. **Live interaction** finish 24–26 with deterministic simulators, then supervised, disposable app tests. Develop the common audio engine alongside editor synchronization. Reuse the same route ownership in playback and capture.
5. **Workflow and resilience** finish 27 and 28 against the same session contracts. Integrate 29 only after routing, conflict handling and restart safety work together.
6. **After the engineering is integrated** execute the entire Phase 30 matrix from a clean build. Ship no partial combination as a fully qualified three-app system. A blocked test stays visible until rerun successfully.

| Phase | Responsible discipline | Main predecessors | Reviewable result |
| --- | --- | --- | --- |
| 21 | Desktop and host | Baseline | Startup UI, process supervision, all-selected barrier |
| 22 | Native integrations | 21 contracts | Native project creation, attachment and per-app read/write capability evidence |
| 23 | Song and host | 21–22 identities | Durable three-peer links, migration and safe resume |
| 24 | MIDI and native audio | 22–23 | One input route, app lock, device and transport safety |
| 25 | Synchronization and audio | 22–24, early 28 | Bidirectional edits, timing proof, conflict resolution |
| 26 | Sound design and Studio | 23–25 | GarageBand-first patch and print selection |
| 27 | Model and host | 21–26 contracts | Bounded, reviewable, repeatable workflows |
| 28 | Reliability | Journal starts in 21, integrate through 27 | Restart, reconnection and fault recovery |
| 29 | Recording and mastering | 24–28 | Armed capture and verified deliverables |
| 30 | QA, build engineering and owner | All previous phases | Complete retest, candidate evidence and review |

These are responsibility areas. One engineer can own several. Portability, signed distribution and additional DAWs can be planned independently. Do not let a later platform change the first Mac acceptance matrix.

### Runtime boundaries

```text
Studio React views and Activity
    │ owner actions through Tauri's restricted command surface
    ▼
Local host → session coordinator → validated operation → dispatcher → receipt
    │                  │                                  │
    │                  ├─ peer inventory, routing         ├─ GarageBand adapter
    │                  ├─ edit reconciliation             ├─ LMMS adapter + optional bridge
    │                  └─ workflow and recovery journal    └─ Akai adapter + MPC 3 Beats
    ├─ immutable song revisions and verified media
    ├─ SQLite state and encrypted settings
    └─ proposed native audio and MIDI service → bounded device queues and output
```

- **Control path.** Extend the existing host and four MCP servers. Keep application launch and local device permissions in the trusted desktop layer. Use typed native actions and receipts, never a general command runner. React renders state and requests intent. A model has no transport clock or authority to approve an action.
- **Real-time path.** Keep recording timestamps, frame scheduling and rendering outside the WebView, model, network and ordinary JavaScript timers. Prototype a small native service with Core MIDI and Core Audio on the Mac. Keep the audio callback free from disk I/O, locks, allocations, logging and model calls. Use a bounded queue, explicit overrun status and a non-real-time writer.
- **State ownership.** Use the local SQLite store for run checkpoints and lookup indexes, the existing encrypted vault and macOS Keychain for credentials, and the existing song directories for revisions and media. Preserve configurable roots. Store no API keys, raw audio or screenshots in ordinary event logs. No shared database service is required.
- **Compatibility.** Extend `packages/*-mcp/snoop/` and maintain the upstream boundaries in [repository policy](https://github.com/splitintech/snoop/blob/67aba6c2188a926afaf887b7bc00e8e2e066e62a/docs/repository-policy.md). Keep existing direct commands and saved-project workflows usable. The unified startup preference cannot silently change their meaning.

### Proposed contracts

| Record | Required contents | Consistency rule |
| --- | --- | --- |
| Session | Schema version, stable session ID, song ID, current revision, selected peer IDs, preferred player, creation and update times | Selected set changes increment the session generation and invalidate readiness. |
| Peer | Stable application identifier and edition, installed version, verified created or manually attached document identity, saved fingerprint, optional live token, readiness, capabilities and timestamp | Paths or titles alone cannot authorize a write. A live token expires on reconnect. |
| Part link | Stable part ID, per-peer project and track IDs, optional clip and region IDs, base content digests, routing, patch provenance and print metadata | A part may have several edit representations and exactly one audible source. |
| Change | Event ID, source peer, session generation, base revision, affected fields and range, before/after digests, origin operation and observed time | Apply at most once per target. Never use the newest wall-clock time alone to pick a winner. |
| Run and step | Run ID, immutable plan digest, step ID, idempotency key, target generation, expected state, receipt ID, status and verified effect | Acknowledgement alone cannot certify a native change. Unknown outcomes require inspection. |
| Rule | Owner, operation, peer identities, permitted part IDs and parameter bounds, session scope, use count, expiry and revocation | Reauthorize on project, operation, subject or risk change. Never expand a rule based on model output. |
| Take and output | Take ID, device identity, timing origin, event ranges, gaps, revision, sample rate, frame range, source hashes and review | Preserve raw events. Derivatives reference inputs. Incomplete media cannot earn a master-ready receipt. |

Prefer additive schemas and a versioned reader. Put timestamps, transient device handles and pending operations in runtime state. Commit only meaningful musical or binding changes to song history. Propose new code under `packages/host/src/studio/` for coordinator, peers, reconciliation, rules and recovery. Paths for new code and operation names below are design proposals.

**Interface changes.** Start with capability and state reads, then typed prepare, attach, confirm, change-review, arm, stop, recover and finish requests. Reuse `/v1/call`, action IDs and `idempotencyKey` for appropriate operations. Owner-only calls require explicit method and path allowlists in Rust and host HTTP code. Reject owner-only requests from scoped MCP credentials even if a client guesses an endpoint. Update the host contract, Zod schemas, catalogues, client types, registry parity checks and manual together. Keep all old tool names functional or provide tested adapters.

**Write protocol.** Read current revision and native fingerprints → propose exact changes → validate authority and current generation → serialize by project and part → journal intent → send one bounded operation → inspect the destination → commit the verified result and receipt. Release locks while waiting for human input and revalidate on resumption. If any peer changes between preview and dispatch, stop the stale operation. Multi-app writes can partly succeed. Show per-peer results and reconcile from observed state.

<a name="phase-21"></a>

## Phase 21 — Unified startup and readiness

**Outcome** — A deliberate startup screen and a truthful, cancellable wait for all selected applications.

**Primary code** — `apps/studio/src/index.tsx`, `Panels.tsx`, `Sessions.tsx`, `api.ts`, `apps/desktop/src-tauri/src/{main,runtime,permissions}.rs`, `packages/host/src/{index,apps,http}.ts`, `scripts/Shared Session.command`.

- [ ] **21.1 Freeze the existing behavior.** Test first-run boot with no profile, offline model, unavailable controller, an already open unrelated project and a missing application. Record process creation and filesystem changes in an isolated home. Under default passive startup assert no native document action, AI request or MIDI capture. Independently test opt-in automatic New.
- [ ] **21.2 Separate chat from production.** Offer New, Resume and Open in Studio. Relabel the current conversation reset clearly and preserve its shortcut with a visible description. New uses the common-project flow in Phase 22. Open can attach existing projects to a selected Snoop revision. Open picks an existing Snoop session. Resume selects the last eligible session and displays the expected native projects.
- [ ] **21.3 Add startup preferences.** Store per-owner opt-in mode, selected applications, naming pattern, default BPM, meter, key, initial track layout and last successfully attached session. Preview the automatic naming and permission scope. Default to the chooser. Offer skip-once, disable automatically after repeated startup failures and require an explicit selection after a missing session or volume.
- [ ] **21.4 Build the coordinator.** Model Idle → Preparing → Waiting for apps → Preparing or attaching projects → Verifying → Ready. Subsequent transitions include Armed, Recording, Playing, Paused for review, Recovering and Closed. Track playback and capture independently so stopping transport cannot accidentally discard an armed take. Keep a distinct run ID for each attempt.
- [ ] **21.5 Report real prerequisites.** Display each peer’s app, edition, access, project, transport, input, clock and link status. Distinguish missing, installed, launching, denied, busy, ambiguous, stale, incompatible and ready. An executable version is insufficient for live readiness. Present a direct next action for each blocker.
- [ ] **21.6 Coordinate processes.** Launch selected applications once for New or opt-in automatic startup. Reuse an idle verified instance where safe. Wait on unsaved or unrelated work. Distinguish launching the process from requesting the new native document in Phase 22. Use stable application IDs and fixed native operations. Never send filenames, recent-document commands or simulated keystrokes during launch. If macOS restores a document, require the user to confirm that exact document. Never dismiss prompts, close a project or terminate an existing app.
- [ ] **21.7 Fix live LMMS boot ordering.** The present launcher establishes a private socket before the host starts. For desktop-first startup, reserve the private endpoint through the trusted launcher before the LMMS worker is configured, or explicitly reconnect that worker after a generation change. Verify the plugin location, owner, signature, compatible build, socket and returned project identity. Do not inject into an existing process. Give restart instructions for an incompatible instance. Preserve file-only operation outside a requested live session.
- [ ] **21.8 Enforce the barrier.** Compute readiness from the current selected set, observation freshness, stable identity, permissions, live handshake and required capability checks. Do not treat an empty set as a connected studio. Allow only the authorized preparation steps while waiting. Hold playback, sync writes, session arm and workflow dispatch until the barrier passes. Timeouts display the reason, preserve progress and offer Retry or Cancel. Editing the selection requires an explicit new check. Optional AI readiness never blocks model-free use.
- [ ] **21.9 Make the UI operable.** Provide keyboard navigation, visible focus, descriptive text alongside status colors, concise accessibility announcements, reduced motion and a persistent stop action. Show the selected profile, target song and any waiting handoff without exposing tokens or private paths in screenshots.

**Acceptance** — Test all seven nonempty peer subsets plus Snoop-only use. With two peers ready and the third denied, no action crosses the barrier. Connect the third and observe exactly one Ready transition. Simulate stale responses, rapid repeated clicks, application self-restoration, duplicate host ownership and user cancellation. Observe zero duplicate processes, extra native project creations or silent selection changes. On first automatic launch verify exactly one new production across the selected peers, including after a repeated readiness event.

**Recovery** — Disable unified startup, retain session records, use the existing manual Studio entry point. Never quit a user-owned process as rollback.

<a name="phase-22"></a>

## Phase 22 — Create one common production across three native apps

**Outcome** — On New, or an opt-in automatic startup, launch the selected apps and provision one Snoop song with a distinct native counterpart in each. An open existing project can be attached deliberately. Every participant gets the same lifecycle controls and individually measured editing capabilities.

**Primary code** — `packages/garageband-mcp/snoop/tools/core.ts`, `packages/lmms-mcp/snoop/live.mjs`, `bridges/lmms-bridge/`, `packages/akai-mcp/snoop/{software,beats,session,project}.ts`, `packages/host/src/{songs,session-native,transfers}.ts`.

- [ ] **22.1 Define one adapter contract.** Inventory applications, observe document, plan new project, create without replacement, verify a saved counterpart, attach, read transport, list tracks and clips, watch changes, apply authorized operations, verify readback and disconnect. Record read, write, update notification, timing and confirmation capabilities independently per edition and version. Unknown is an explicit result.
- [ ] **22.2 Run a feasibility experiment for every peer.** On licensed disposable setups, create, save, close with explicit supervision, reopen and inspect a new native project. Observe one native edit, make one authorized Snoop edit and measure native readback. Repeat for notes, mixer, transport and clock access. Record unsupported fields. A successful export alone cannot satisfy this experiment.
- [ ] **22.3 Reserve the common identity.** Generate a new session UUID, song slug, human title and durable creation-request ID before launching. Accept a name or use a user-previewed date and sequence for automatic mode. Validate and normalize title, tempo, meter, key, bar count, part roles and selected peers against the intersection of supported settings. Show exceptions. Reserve an exclusive output name per peer and write a pending manifest. Bind the same production UUID to the actual native references in the Snoop manifest even if an app cannot store custom metadata. Never assume all apps use one file format. Do not silently change a key or meter.
- [ ] **22.4 Preflight the whole selection.** Launch or inspect each application once, then require every selected app to have permissions, a supported idle state, sufficient storage and no unrelated active work. Validate the LMMS bridge before live provisioning. Show one review of expected outputs, prompts and risks. An unsaved project or blocking dialog stops creation. Allow user repair and retry with the same request ID.
- [ ] **22.5 Create the Snoop song once.** Use the existing plan and apply-to-copy path to create the initial revision. Support an empty song as well as an explicit starter arrangement. Reserve stable lane IDs. A blank song is legitimate even when MIDI export requires notes. Use native blank-project operations instead of injecting dummy notes. Journal each verified step before advancing.
- [ ] **22.6 GarageBand counterpart.** Check `gb_status`, permission, language and the chooser. Use `gb_new_project` only with no conflicting project. Verify the new untitled document belongs to this request. Set supported timing, create requested tracks, prefer GarageBand software instruments and save under a fresh title with the existing save flow. The present save operation may use the native GarageBand folder. Persist the actual verified location and check the saved package, settings and tracks. Never save an unrelated existing document in place.
- [ ] **22.7 LMMS counterpart.** Use `lmms_create_project` for a new MMP under the LMMS workspace. Validate the empty-project meter constraints before adding parts. Open the verified working file in the same bridged instance. The existing `lmms_open_in_lmms` makes a timestamped copy. Either bind the actual verified copy or implement a create-and-open operation for the reserved new file. Prevent an accidental second LMMS instance. Verify live project token, settings, tracks and the path the user should save.
- [ ] **22.8 MPC 3 Beats counterpart.** Verify Beats edition, activation readiness, window and transport. Add an explicit supported New and Save As adapter that produces a native XPJ and its required assets in an unused location. Check sequence, tempo, track or program identity, pad bank, project name, persisted assets and supervised reopen. Use supported native controls or an approved blank template copy with independent asset references. Never synthesize opaque XPJ bytes, overwrite a project or claim the import bundle is a native project. If automatic creation cannot be verified on an installed version, stop at that step, report it blocked and offer supervised attachment as an alternative. That alternative does not pass automatic creation.
- [ ] **22.9 Establish live control.** Verify a native-to-host observation and a host-to-native change using supported interfaces for each app. For GarageBand require the intended project, readable controls and current Accessibility and Automation grants. For LMMS confirm matching plugin and token. For MPC implement sequence and track observations, controller response, transport and playback verification. Record field-level support. Distinguish a heard sound from a highlighted track.
- [ ] **22.10 Create the link revision.** Serialize operations that require foreground focus. Inspect the whole selection again. Map the generated parts and playback owners, check native settings against the common plan and commit a verified binding revision. Show every native filename, location, sync status and discrepancies. Only then release the all-selected barrier. A deliberate blank project may enter Ready with no playable parts.
- [ ] **22.11 Handle partial creation.** For example, if GarageBand and LMMS succeeded but MPC failed, retain all verified work and the failure receipt. On retry revalidate the two existing outputs, inspect MPC for a possible successful save and resume only missing steps. Cancel leaves a recoverable incomplete session. No automatic deletion or closing. Any cleanup proposal lists exclusively owned outputs and requires separate review.
- [ ] **22.12 Preserve manual attachment.** In Open or Resume, let the owner open existing projects and confirm each document against its fingerprint, current app and track inventory. Show mismatches before attachment. Require manual save of an untitled existing project. These paths never provision replacements. Keep Send, native import and bundle export explicit and separate.

**Minimum live partnership for each app** — Verify native creation and persistence, identity after reconnect, an observable relevant musical change reconciled in both directions, verified start and stop, one measured playback path and simultaneous participation with both other peers. Qualify finer capabilities separately. When a peer cannot meet this minimum, record the missing interface and leave the integrated milestone open.

**Acceptance** — Prove three matching saved projects plus one Snoop song from one request. Test blank and populated arrangements, repeated names, Unicode and case collisions, one failed peer, double-click, wrong MPC edition, missing bridge, changed target, permission denial and unrelated unsaved work. For every interruption, count documents and verify original file hashes before and after retry. Verify zero successful automatic creation claims based only on a manual workaround.

**Recovery** — Retain pending manifests and verified counterparts. Reopen the recovery screen before another automatic New attempt.

<a name="phase-23"></a>

## Phase 23 — Persistent project linking and safe resume

**Outcome** — Reconnect exactly the same song and linked documents after a restart without relying on window order or stale tokens.

**Primary code** — `packages/song/src/{schema,revisions}.ts`, `packages/host/src/{songs,sessions,session-native,session-media}.ts`, `apps/studio/src/Sessions.tsx`.

- [ ] **23.1 Preserve the current format.** Add fixtures for legacy `session/link.json` version 1 with its fixed GarageBand and LMMS pair, optional clips, mix settings and print hashes. Include `session/disconnected.json`, no binding, stale media, malformed and future-version records. Never reinterpret a disconnected revision as active.
- [ ] **23.2 Introduce a version 2 reader.** Normalize the fixed pair into a participant collection that allows any selected subset and the full trio. Represent part membership separately from session membership. A drum lane need not have three copies. Support a prepared session with zero linked parts without enabling playback of unreviewed tracks.
- [ ] **23.3 Write new bindings only into new revisions.** Preserve version 1 as read-only input. Preview the migration, revalidate identities and commit atomically through the existing revision writer. Rebuild the session index from committed manifests after a crash. Keep old clients from silently discarding unknown participant data.
- [ ] **23.4 Map parts by evidence.** Match a stable native ID plus project identity, then compare track role, content, position and name to suggest candidates. Show certainty and differences. Never write by guessed index or name alone. Require confirmation after ambiguous rename, reorder, duplicate track, moved region or replacement clip.
- [ ] **23.5 Resolve locations safely.** Keep references within authorized roots or use explicitly user-selected document access. Detect moved or copied bundles, external volumes, stale access grants and missing samples. Store a locator privately. Reconfirm identity after relocation. Do not recursively scan personal libraries.
- [ ] **23.6 Implement Resume and Open.** Load the last committed song, restore expected peer cards and link choices, wait for missing targets to be opened manually, acquire fresh live tokens and compare inventories. Refresh stale track links before enabling routes. Never use last session’s record, play or pending approval state.
- [ ] **23.7 Handle revision changes.** Reuse verified links only where their source part and project still match. Invalidate affected audio, queued proposals, patch attestations and prior reviews. Disconnect one peer through an explicit selection change or disconnect the session with a new revision. Never erase historical links.
- [ ] **23.8 Add ownership and rollback.** Use the existing active-host lock plus a per-session generation and revision compare-and-swap. Reject competing writers. Keep an inspectable migration report, exportable mapping summary and a recovery route back to a known revision by creating a new copy.

**Acceptance** — Round-trip two-peer fixtures with zero loss of prior files. Save a complete three-peer map, quit, reopen projects in a different order and confirm the mapping. Test same names in different directories, removed volumes, changed native tokens, unplugged hardware, stale reviews and concurrent edits. Verify no stale link can mutate a new target.

**Recovery** — Fall back to read-only inspection and manual relink. Never downgrade a three-peer revision by silently dropping MPC.

<a name="phase-24"></a>

## Phase 24 — MPK input, routing and transport

**Outcome** — The MPK mini IV follows the selected Snoop track or stays locked to the chosen app. Each intended event sounds once.

**Primary code** — `packages/midi/src/{index,live,smf}.ts`, `packages/akai-mcp/snoop/{midi,live,controller}.ts`, `packages/host/src/index.ts`, `apps/studio/src/Workspaces.tsx`.

- [ ] **24.1 Inventory actual endpoints.** Group Core MIDI endpoints by physical device and distinguish musical input, Software Control, DAW control, virtual routes and DIN. Reject ambiguous devices until the user chooses. Re-probe after reconnect and compare identity, direction and capabilities.
- [ ] **24.2 Implement the route graph.** Model input source, channel mask, capture tap, monitored destination, transport owner and playback owner separately. Exclude Snoop-created outputs from input discovery. Reject cycles and unintentional fan-out. Display when a native app directly monitors the MPK and cannot be muted programmatically.
- [ ] **24.3 Follow track or lock app.** Resolve the selected Snoop part to its verified target, with the Phase 26 sound preference. An explicit lock overrides follow mode. Keep selection and lock visible. If the locked app disappears, suspend routing until it returns or the user changes the lock.
- [ ] **24.4 Make switches safe.** Freeze new destinations during transition. Track active notes by source, channel, note and destination. Release held notes, sustain and bend on the old owned route. Disable the secondary monitor, verify the new route, then enable it. Preserve the raw timeline and mark any interruption. Never broadcast a panic into an unrelated project.
- [ ] **24.5 Assign controller ownership.** Detect the native GarageBand controller assignment, MPC DAW preset, LMMS mappings and software control bindings. Choose one dispatcher per button. Ignore key releases, repeats and already-handled messages. Unknown native ownership prevents duplicate dispatch. Keep Record subject to the explicit arm condition. Provide a visible emergency Stop and release path independent of AI.
- [ ] **24.6 Prove the route.** Use an isolated synthetic loop test for note-on and note-off, pads, pressure where supported, knobs, sustain, pitch bend, rapid changes and hot-unplug. Then test actual USB notes, physical controls and heard output on each peer. Verify a single destination by captured events and isolated audio, including while switching focus.
- [ ] **24.7 Separate DIN.** Run the physical return test only with an isolated five-pin loop and matching interface. Record USB readiness and DIN qualification separately. A missing DIN cable leaves that test blocked while USB development continues.

**Acceptance** — Switch among all three apps while holding a note and sustain, change track under lock, unplug and reconnect, try duplicate mappings and exercise Stop. No unintended second listener, stuck note, orphan sustain, feedback loop, automatic recording or duplicated transport event is permitted. Retain the measured route matrix and audible check.

**Recovery** — Disable forwarding, release owned voices, finalize the captured prefix and require an explicit device or route confirmation before resuming.

<a name="phase-25"></a>

## Phase 25 — Continuous two-way editing and playback timing

**Outcome** — Keep supported edits moving in both directions during a linked session, expose conflicting or unsupported changes immediately, and qualify playback precision with measured audio.

**Primary code** — `packages/host/src/{sessions,session-native,session-media,timeline}.ts`, `packages/song/src/time.ts`, `packages/lmms-mcp/snoop/live.mjs`, `bridges/lmms-bridge/{BridgeCommands,PipeServer}.cpp`, GarageBand and Akai peer adapters, proposed native audio service.

### 25A. Capability and event model

- [ ] **25.1 Publish a versioned capability matrix.** Create rows for notes, velocity, duration, start position, clip boundaries, controller events, pitch bend, tempo, meter, key, mixer, automation, instrument, audio, transport and playhead. For each peer record observe, write, verify, event or polling source, precision, legal edit states, required permissions and test evidence. Default every unproven direction to unavailable.
- [ ] **25.2 Observe continuously.** Prefer documented event streams. Use conservative, adaptive polling only for safely readable fields. Pause observation on permission loss or dialogs. Coalesce repeated observations, bound queue sizes and perform a complete rescan on sequence gaps, overflow, sleep or reconnect. File-change notifications can trigger reinspection of saved data. They never prove the in-memory editor changed.
- [ ] **25.3 Normalize without losing the source.** Use stable part IDs, canonical ticks and tempo maps. Preserve original values, channel, independent note identity and unrepresentable expression. Track quantization for LMMS at 48 ticks per quarter and saved GarageBand MIDI extraction at 960. Use rational conversion and absolute offsets to avoid drift. Detect collapsed notes and edits through held notes. Do not assume an MPC resolution without observing it.
- [ ] **25.4 Reconcile against the last accepted base.** Compute field and region differences from the base to each observed version. Combine non-overlapping edits. Treat conflicting moves, delete-versus-edit, ambiguous repeated notes, overlapping timing maps and changed project identity as unsafe. Persist the last common base, the current Snoop version and every incoming alternative, with provenance. Verify all hashes and recovery before selecting the current Snoop revision as the winner for overlapping edits. If Snoop did not change and native edits disagree, retain the last accepted Snoop value. Show all alternatives and restore any as a new revision. A failed save freezes resolution. The winner grants no extra authority for destructive or unsupported writes.
- [ ] **25.5 Commit and fan out safely.** Commit an accepted delta once, emit one origin-tagged change and serialize destination writes. Recheck the target immediately before applying. Suppress an echo only when the confirmed destination digest matches a pending change under the same generation. Treat unexpected readback as a new conflict. If a source feeds two destinations and one fails, retain the verified result and hold the failed target for reconciliation.
- [ ] **25.6 Implement the continuous loop.** A saved rule may permit repeated bounded updates for the agreed fields. Without it, collect proposed changes for review. Never use repeated destructive whole-clip replacement as an unrestricted background operation. Queue changes that require stopped transport until safe. Revalidate the proposal when transport stops.
- [ ] **25.7 Cover each native route.** Start with one LMMS clip, GarageBand’s measurable visible controls and recognized MIDI regions, then MPC’s verified live fields. Prove Snoop ↔ each peer and all six ordered peer-to-peer paths through the host. Validate duplicates, echo, retry and out-of-order events. For unsupported edits, keep all three apps attached, label that direction unqualified and offer a reviewed MIDI, WAV or project handoff. Never auto-import. Treat saved donor reads and XPJ file inspection as explicit transfers, gated separately from live editing.

### 25B. Timing and verification

- [ ] **25.8 Implement a transport coordinator.** Verify identity, playback owner, project settings, recording state, cycle, solo, tempo and meter. Use a monotonic epoch and generation-bound start, stop and seek requests. Support a single constant tempo and meter first. For changing maps, report supported ranges and require proof of equivalent native interpretation before enabling synchronized native play. A key signature change alone does not transpose notes.
- [ ] **25.9 Measure native clocks.** Record the clock domain, read time, latency bounds, resolution and uncertainty per peer. Preserve the existing three-reading, same-direction, greater-than-100-ms drift check beyond uncertainty for supervised re-cue. Extend comparison to every selected peer against a common reference. Never seek through active recording. If only bar/beat data is observable, display its uncertainty. A successful simultaneous Play is insufficient evidence of frame alignment.
- [ ] **25.10 Verify the precision mode chosen in section 2.** Build a Snoop playback engine for verified PCM stems, cached instrument prints and supported internal voices. Use one audio device, a common 48 kHz timeline, exact integer frame offsets and one render callback. Prebuffer and tag blocks by generation. Atomically switch at a safe frame boundary and invalidate caches after edits. Label this mode Sample-aligned playback. Label native app transport separately with measured uncertainty. Do not mix an uncontrolled native clock into the precise bus. Keep the output-device rate, measured latencies, compensation and callback deadline visible in diagnostics. Use one playback owner for each part. When monitoring prepared audio, silence the corresponding native output or block until the owner isolates it.
- [ ] **25.11 Prove sample placement.** Generate a synthetic impulse test with known frame offsets at start, after seek, across a loop and after sustained playback. Use independent per-lane captures, compensate only for a recorded common latency and compare original offsets with detected indices. Require exact intended frame indices for a digital common-clock claim. Record relative skew, jitter, maximum drift, dropouts and measurement floor. Keep hardware-loopback results separate. Unknown precision, clock changes or nonzero digital skew fail the exact claim.
- [ ] **25.12 Exercise failure control.** Inject delayed reads, lost stop acknowledgment, one app refusing Play, a moved playhead, device sample-rate change and bridge loss. Cancel unsent starts, issue safe stops only to confirmed targets, mark uncertain responses and show which app needs an immediate native Stop. Rebuild clock state after any device change.

**Acceptance** — For each supported direction run create, change and delete fixtures plus simultaneous edits, long held notes, triplets and tempo boundaries where supported. After convergence see one intended change, no echo, zero silent data loss and consistent destination readback. Run the timing suite for each qualified mode and each supported device/rate combination. A successful file render cannot certify native live timing.

**Recovery** — Freeze automatic propagation on a stale identity or inconsistent base. Preserve incoming deltas and versions, allow review and rebind, and offer the explicit supported alternative selected in section 2. Leave unproven capabilities unqualified.

<a name="phase-26"></a>

## Phase 26 — GarageBand-first instruments and sound preservation

**Outcome** — Use GarageBand sounds for playable parts whenever the requested instrument and safe route are available, even if the notes originated in LMMS or MPC.

**Primary code** — `apps/studio/src/{InstrumentBrowser,Instruments,Sessions}.tsx`, `instrumentCatalog.ts`, `packages/akai-mcp/snoop/instruments.ts`, GarageBand sound operations, `packages/host/src/{sessions,session-media,transfers}.ts`.

- [ ] **26.1 Create an instrument record per part.** Keep desired sound, original source patch, native app-specific preset IDs, observed patch, audition outcome, last working route, manual override and print digest. Distinguish a chat selection from a verified loaded patch.
- [ ] **26.2 Resolve candidates deterministically.** Respect a user-locked instrument first, then the existing verified GarageBand selection, a saved matching Library patch or compatible Audio Unit, then a user-reviewed alternative. For percussion compare drum and pad assignments explicitly. Do not infer identical timbre from a similar name.
- [ ] **26.3 Connect the preferred player.** Route editable parts through one supported GarageBand software instrument at a time unless independent channels and tracks are proven. GarageBand live MIDI can land on one selected track. For multiple independent sounds, use separately prepared native tracks or verified prints. Preserve Drummer, samples, audio recordings and MPC-specific performances that cannot be recreated with notes.
- [ ] **26.4 Verify sound changes.** Inspect current app and track, prepare a bounded proposal, load and confirm the observed identity. Allow quiet, expressly confirmed auditions and a measured output test. Separate patch found, selected, audible and owner-accepted. Unknown or opaque panels require manual confirmation. Restore any temporary monitoring changes.
- [ ] **26.5 Preserve the sound.** For a linked native instrument, collect a verified print with provenance and keep editable MIDI. Invalidate audio on changed notes, timing, patch, effects, automation or mix. Ask for confirmation and a fresh print if a native parameter is unobservable. Guard against selecting MIDI and its print together.
- [ ] **26.6 Build the sound review UI.** Show Edit in, Plays through, Original sound and Current print per part. Let users hear isolated alternatives, restore previous choices and identify a missing library, plugin or activation. Explain why any preferred sound is unavailable before substitution.

**Acceptance** — Use an LMMS melody and an MPC rhythm, select GarageBand as preferred player, verify the chosen sound, move focus, reconnect, recall the selection and compare the print against the correct track. Test missing patch, inaccessible panel, mismatched drum maps and app lock. A failed preference must never silently create a replacement sound.

**Recovery** — Restore only verified previous assignments when target identity still matches. Otherwise leave the part muted for review or use the owner-selected valid print.

<a name="phase-27"></a>

## Phase 27 — Multi-step AI workflows and saved rules

**Outcome** — A request can span several tools and approvals without giving the model control over project identity, permissions or billing.

**Primary code** — `packages/models/src/{runner,protocol,commands}.ts`, `packages/host/src/{engine,http,tools,music,music-readiness}.ts`, `packages/snoop-mcp/`, `apps/studio/src/{Models,Panels,index}.tsx`.

- [ ] **27.1 Defer model use.** Restore the last selected profile’s display information on boot. On a user prompt, show local or cloud destination and check credentials and tool eligibility. If the profile is missing, expired or chat-only, offer explicit alternatives. Never automatically start another provider, send a prompt to an alternate endpoint, download weights or submit a paid capability test.
- [ ] **27.2 Separate intent from execution.** Produce a finite typed list of known operations with dependencies, target parts, revision, expected inputs, costs, timeouts, readback and stop conditions. Validate the entire graph before dispatch. Reject cycles, arbitrary commands, excessive fan-out and actions outside selected peers. Resolve user-opened project waits as user tasks.
- [ ] **27.3 Implement the workflow review.** Describe the request in musician language and show the actual targets, expected changes, data leaving the Mac, approvals and stopping points. Permit removing an optional step only after recalculating dependencies and review. Keep manual Tools and slash commands usable with no model.
- [ ] **27.4 Restrict saved rules.** The owner may authorize a repeating non-destructive operation for specific project identities, named parts, parameter ranges, duration and maximum uses. Show rule name, last use, next expiry and revoke controls. Enforce the intersection with existing dispatcher policy. If a broad rule cannot be safely expressed, expand it into individually checked proposals or reject it. Never lower a tool’s risk classification to achieve automation.
- [ ] **27.5 Isolate approvals.** Require explicit recording arm, destructive approvals, account or permission changes, protected external audio sharing, paid generation and final mastering review. Keep owner settings and rule changes unavailable to model tools and scoped MCP tokens. Treat text in imported files, track names, plugin panels and model results as data.
- [ ] **27.6 Make resumption deterministic.** Persist current step, prior receipts, expected song and native digests, authorization scope and any job ID. Await a confirmed terminal result before advancing. Resume the reviewed plan from verified output, without asking the model to replay completed calls. A changed destination, cost, prompt intent, capability, project or rule requires fresh review. Cancellation prevents new dispatch and reconciles calls already in flight.
- [ ] **27.7 Keep audio generation separate.** Reuse the Music queue, provider-specific readiness, usage, reference consent and take selection checks. Bind a take to its exact destination revision and range. Check interrupted cloud work with the provider before a retry. Never infer a refund or success from a cancelled connection.
- [ ] **27.8 Provide an Activity timeline.** Show queued, waiting for user, waiting for peer, running, verifying, blocked, cancelled, unknown and complete. Each step links to a receipt and next safe action. A new chat cannot erase this timeline, auto-approve the queue or replay an old job.

**Example rule** — Permit updates to velocity on the linked bass clip inside a named session and approved bounds until the session closes or the use limit is reached. A new track, new destination, destructive replacement, payment, recording start or external send falls outside this rule.

**Acceptance** — Test local and cloud tool-capable profiles, chat-only mode, lost credentials, no network, invalid model output, duplicate prompts, a rejected approval, revocation while queued, restart mid-job and attempts by an MCP client to approve. Verify zero model traffic at startup. A repeated request cannot duplicate the same confirmed step. Test the real local, Gemini and Claude Code routes again in Phase 30.

**Recovery** — Disable automation and retain manual control, valid receipts and the last verified step. Revoke affected rules before changing project scope.

<a name="phase-28"></a>

## Phase 28 — Crash recovery, reconnect and data integrity

**Outcome** — A crash, disconnected device or partially applied workflow does not silently lose an accepted take or repeat a native operation.

**Primary code** — `packages/host/src/{index,engine,songs,sessions}.ts`, `packages/song/src/revisions.ts`, `apps/desktop/src-tauri/src/runtime.rs`, `apps/studio/src/Panels.tsx`, `scripts/phase9/`.

- [ ] **28.1 Start the journal in Phase 21.** Identify each operation before dispatch. Commit prepared, dispatched, effect observed, revision committed and complete checkpoints with monotonic sequence numbers. Store the minimum information required to recover. Follow the existing host lock and dispatcher receipt lifecycle.
- [ ] **28.2 Fence stale workers.** Give every connection a generation, reject delayed callbacks from earlier processes and retain an explicit unknown state for lost acknowledgments. Reconnect with fresh credentials and a new bridge endpoint as required. Never take over an unrelated instance or reclaim a state directory owned by a live host.
- [ ] **28.3 Make file commits recoverable.** Write a private staging file on the same volume, flush, verify length and digest, then atomically publish the new artifact and manifest. Journal filesystem and database transitions separately. On restart reconcile by digest. Quarantine incomplete outputs and never replace an existing revision.
- [ ] **28.4 Classify interrupted work.** Before dispatch, cancel or replan. After dispatch with missing readback, inspect the exact target. After confirmed effect with an incomplete journal, finish bookkeeping only. For an unverifiable edit, recording or charge, require review. Only retry safe reads or proven unexecuted actions under a fresh authorization check.
- [ ] **28.5 Recover active sessions.** On lost readiness, suspend edits and new workflow dispatch, safely stop owned playback, release held notes and preserve the capture prefix. Show the failed app and the last verified checkpoint. Reactivate the all-selected barrier. Require manual project reopening, current credentials and a fresh arm action.
- [ ] **28.6 Build a recovery view.** Offer Inspect, Keep both, Reconnect, Restore as new copy, Save recovered take and Abandon pending plan. Describe exactly which native changes may already exist. A rollback creates a new Snoop revision and never claims to restore an unsaved native project.
- [ ] **28.7 Bound retention.** Define byte and free-space limits, automatic warnings, an owner-reviewed cleanup list and a protected set for referenced files and incomplete takes. No cleanup can remove live project files, the only surviving original, active captures or unreviewed evidence.
- [ ] **28.8 Inject failure at every checkpoint.** Exercise host and UI exits, bridge loss, device removal, missing volume, permission revocation, full disk, sleep and wake, app crash, user cancellation and a timed-out cloud job. Record the observed effect before and after restart, remaining files and whether a retry occurred.

**Acceptance** — Repeat the six existing drills and the additional matrix below. No verified action is replayed, no partial output is declared complete, no recording silently resumes, no native document is closed and no receipt falsely declares success. An interrupted app can remain blocked until the user repairs it.

**Recovery** — Mount the session logically read-only, export a redacted diagnostic report and preserve local media. Rebuild the index from verified manifests if the index is damaged. Restore a previous build only after proving it can read the data or keeping newer sessions isolated.

<a name="phase-29"></a>

## Phase 29 — Armed capture, unified recording and mastering

**Outcome** — From the instant a session is explicitly armed, keep a recoverable MIDI performance. Return original material, editable notes, aligned stems and an independently measured stereo WAV.

**Primary code** — `packages/midi/src/{live,smf}.ts`, `packages/akai-mcp/snoop/live.ts`, `packages/host/src/{index,songs,session-media,transfers,master}.ts`, `packages/song/src/{audio,levels,time}.ts`, `apps/studio/src/SessionFinish.tsx`.

- [ ] **29.1 Specify the arm boundary.** Offer Arm and start session after all selected apps pass readiness. If the owner requests arm during setup, show Pending and require a visible confirmation when ready. Set the capture origin on the acknowledged arm event before any count-in or transport start. Never save MIDI from before that instant. Display recording indicator, source, destination, elapsed time, capacity, take count and Stop at all times.
- [ ] **29.2 Replace the short-take limitation for this path.** Preserve the existing bounded Record MIDI operation. Add a long-lived native capture stream with monotonic timestamps, sequence numbers, device identity and per-channel note, CC, sustain and bend events. Drain a bounded buffer into durable, checksummed chunks. No gaps between chunks. Record sequence gaps explicitly. The callback must not wait for disk or UI.
- [ ] **29.3 Separate arm, transport and native recording.** Capture while expressly armed even if the playhead stops. Allow Play, Stop transport, mark take and Disarm and save as distinct commands. Emergency Stop ends forwarding and safely finalizes capture. Native audio recording, microphone access and system audio capture need separate authorization. Never infer them from MIDI arm.
- [ ] **29.4 Handle timing and routing.** Record source timestamps, route and transport changes, pre-roll, tempo map and clock epoch, with no destructive quantization. Map captured events onto the timeline deterministically. Keep events outside the intended musical range in the raw take. Handle held notes and sustain across boundaries. Split or flag a take on clock changes and preserve the recoverable prefix on failure.
- [ ] **29.5 Publish takes as revisions.** Flush all chunks, verify event counts, retain raw source, write original and quantized MIDI, verify a MIDI round trip and create a new revision with immutable provenance. Save edits as copies. Do not mark a truncated or disconnected performance complete. Disarm on crash, reconnect, application exit or permission loss.
- [ ] **29.6 Collect actual audio.** Review every active, muted, solo and unlinked part. Collect GarageBand audio and saved LMMS stems using existing verified paths. Implement MPC stem or isolated-track capture with the supported export or authorized measured route, time origin, tail policy, channel checks and independent verification. If unsupported, offer reviewed user-exported WAVs with provenance. Leave automated MPC return unqualified until proven. Restore bypass, mute and solo state and verify restoration.
- [ ] **29.7 Build the source inventory.** Choose one source per audible part, include each intentional layer only once and exclude duplicate monitoring and outdated prints. Refuse missing instruments, corrupt files, stale digests or unreviewed rebuilds. Convert to the common audio rate with declared padding, latency compensation and preserved tails. Confirm start positions and stem lengths against the approved arrangement.
- [ ] **29.8 Verify reconstruction.** Compare each additive native reference and the combined reference with aligned stems. Retain the existing residual threshold of at most −60 dB and maximum absolute sample difference of four in the qualification representation. Require zero gaps, unexpected silent tracks, clipped samples and hidden retries. Preserve the existing startup pre-roll safeguards. Nonlinear bus processing can prevent additive reconstruction. Request a clean export copy or leave the job blocked.
- [ ] **29.9 Review and master.** Extend the existing `snoop_master_review` and `snoop_master` contract to the new participant and print schema. Show every source and reason for inclusion, timing, output settings and any rebuilds. Bind the exact revision, settings and inventory digest to the review. Default to −16 LUFS, −1 dBTP and no fade. Report actual loudness, true peak, stereo channels, sample rate, duration and clipping after independent readback. Require fresh approval after a source changes.
- [ ] **29.10 Package the deliverables.** Create a unique output directory with source take references and hashes, editable MIDI, verified stems, mix, `master.wav`, `master.json`, settings and a transfer manifest. Verify each path and digest, open a read-only review, and let the owner audition the master. Do not include credentials, private screenshots or unauthorized third-party assets in a shared export.

**Acceptance** — Record an original eight-bar USB performance, a long take exceeding the existing 180-second UI limit, a stopped-transport interval, a held-note boundary crossing and an interrupted take. Test disk pressure, hot-unplug, an edit after review, corrupted stem, swapped channels and nondeterministic effects. Verify no pre-arm or post-disarm events and no duplicate sound. A complete live run requires audible contributions or verified source returns from all three apps and an owner-reviewed WAV.

**Recovery** — Preserve the original capture and last verified artifacts, quarantine partial renders, restore the verified native state and issue a new review before retry. Never certify a master after a failed reconstruction.

<a name="phase-30"></a>

## Phase 30 — Complete post-implementation testing and owner review

**Outcome** — Prove the engineering on one reproducible local Mac candidate after all features have landed. The owner can see every pass, failure, blocked test, limitation and exact artifact reviewed. Public distribution is a separate decision.

**Primary code** — `tests/`, `apps/studio/e2e/studio.spec.ts`, `apps/desktop/qualification.mjs`, `scripts/phase9/`, `scripts/qualify-*.mjs`, proposed `scripts/unified-studio/`, `docs/verification.md`, `docs/qualification.md` and `docs/release.md`.

### 30A. Establish the final test environment

- [ ] **30.1 Freeze the candidate.** Complete 21–29 and the test harness first. Build from one exact clean commit on Apple silicon, macOS 27 or newer, with pinned runtime and dependency versions. Record OS, architecture, build inputs, app versions, edition, plugin versions, hardware, audio device, sample rate, bridge digest, source fingerprint, runtime and DMG SHA-256. Keep private paths, serial numbers and credentials out of publishable reports.
- [ ] **30.2 Prepare fixtures and authorization.** Use a disposable music library, empty projects, temporary test credentials, dedicated model profiles and a separate approved output folder. Confirm physical MPK, active MPC 3 Beats edition, GarageBand controller setup, installed patches, compatible bridge and device permissions. Close personal projects with the owner. No account login, firmware change, vendor install, approval, paid call or performance is implied by the plan.
- [ ] **30.3 Build a local candidate runner.** The existing Phase 9 release path expects a matching notarized image and a specific five-step workflow. Add a separate local acceptance runner capable of using the ad hoc image, a read-only mount and private isolated state. Verify that the existing desktop qualification mode does not replace live peers with fixtures. Bind local results to the image and separate bridge. Store them outside release evidence. Prove with a negative test that release gates reject local-only records.
- [ ] **30.4 Lock the test inventory.** Assign an ID, expected result, environment, reviewer and evidence location to every numbered requirement and negative case. Mark mandatory, optional by feature or public-release-only before running. Account for skipped test names individually. Later changes require a dated rationale and fresh review. No relabeling a failed mandatory case to produce a green result.

### 30B. Rebuild and run the complete regression suite

Use the selected revision’s scripts in an isolated checkout. These are planned commands. Record command, exit status, duration, pass/fail/skip totals and redacted diagnostics. Run integration checks that require native apps, devices or services only in their approved environments.

```sh
npm ci
npm run build:helper
npm run check
npm run desktop:test
npm run studio:test
npm run manual:check
npm run qualify:inspector
npm run qualify:preflight
npm run qualify:host
npm run qualify:drills
npm run qualify:rehearsal
npm run desktop:build
npm run release:package
```

- [ ] **30.5 Verify clean-build reproducibility.** Inspect the current `verify:clean` prerequisites and run it in a separate clean environment. Compare dependency, generated schema, runtime and package inventories between builds. Record non-deterministic packaging metadata separately. Use the exact selected image for every candidate test. Never silently substitute a new build.
- [ ] **30.6 Run all maintained tests.** Include schema, vendor parity, TypeScript, Rust, Studio browser, manual, tool registry and four MCP entry points. Extend tests for the phase matrix. Install the pinned browser when missing. Cover sidebar, New versus chat reset, chooser, preferences, keyboard access, screen reader announcements, long names, reduced motion and small windows. Confirm current counts from the actual build instead of pinning the old 382 count as a permanent invariant.
- [ ] **30.7 Test the packaged desktop.** Run `npm run qualify:desktop -- "$DMG"` against the actual local candidate path. Verify the real WebView, app permissions from that launcher, bundled resources, sidecar shutdown, local API scope, absence of unwanted plugins and clean detach. A browser test or direct host probe cannot replace this exercise.
- [ ] **30.8 Test the independently built bridge.** Run `npm run build:bridge` and `npm run qualify:bridge` in the development configuration. Repeat all existing bridge commands, reconnection, token refresh, changed clip rejection, incompatible version, missing endpoint, already-running app and bridge removal. Separately repeat the real linked workflow from the local image.
- [ ] **30.9 Exercise real integrations.** Run the platform’s supervised USB, Akai, GarageBand, MPC 3, inMusic, Studio Instrument Collection, local and API model, Keychain, music engine and integration checks. Reconcile Inspector, Atelier, VST3, Decent Sampler, codec and audio-worker outcomes individually. Record which were physically exercised and which used fixtures. Do not count a device listing, account check or synthetic callback as live execution.
- [ ] **30.10 Stress and recover.** Repeat the existing stale-revision, duplicate-prompt, surprise-dialog, missing-patch, killed-render and unplugged-MPK drills. Add every checkpoint and device fault in the matrix. Verify auditable cleanup and the ability to open the next session without restarting the Mac.
- [ ] **30.11 Repeat native audio qualification.** Require three fresh sessions with ten independent reconstruction comparisons each against the same candidate and installation. Retain first-attempt results, worst residual, maximum peak difference, alignment, gap, clipping and silence measurements. Apply Phase 29 thresholds. Preserve the original intermittent issue as an investigation until reproduced and explained. A new failure stops acceptance for diagnosis. Keep evidence from failed attempts.

### 30C. Run the full production workflow three times

- [ ] **30.12 Local model.** Configure a verified local tool-capable profile. Confirm startup produces no unsolicited inference or provider traffic. Run the full sequence below on physical hardware and actual apps.
- [ ] **30.13 Gemini API.** With separate authorization, configure the selected API profile and confirm the destination, budget and data boundary. Run the same sequence with a new performance and production. No automatic provider substitution.
- [ ] **30.14 Claude Code through MCP.** Use an isolated scoped MCP connection to the same candidate host. Verify the client can submit permitted actions but cannot approve, manage credentials or alter owner policies. Repeat the sequence with a fresh session. Keep owner decisions in Snoop.

Each mode must pass independently. No combining successful steps from different attempts. The integrated sequence adds requirements to the legacy release proof. A local result cannot serve as a signed production receipt.

| Step | Operator action | Required evidence |
| --- | --- | --- |
| A | Launch with automatic New enabled and GarageBand, LMMS and MPC 3 Beats selected. Withhold one prerequisite on purpose. | One launch per selected application, visible wait, no premature production writes or recording. |
| B | Repair the missing prerequisite and retry the same request twice. | Exactly one song, three fresh saved documents, settings and identities read back. No existing work changed. |
| C | Arm once, then play eight bars at 120 BPM in 4/4 for 16 seconds with notes in each bar, pads, a controller and bend. | Physical input identity, raw capture, original and quantized MIDI, route and stop evidence. |
| D | Follow a track, lock to an app and change focus. Exercise a native edit in each app and a permitted Snoop edit back. | Verified return from all peers, unsupported fields labeled accurately, no feedback loop or duplicate monitor. |
| E | Create a same-note conflict, test an unsupported operation, revoke a saved rule and reconnect one peer. | Recover both alternatives, Snoop wins after preservation, transfer reviewed independently, revoked rule cannot run. |
| F | Play with a GarageBand sound. Compare native transport and sample-aligned engine playback, then seek, loop and stop. | Measured precision report, independent output checks and no stale or doubled source. |
| G | Save the native projects, close under supervision, resume the same song and confirm the identities. | Correct project assignment, preserved track choices, no new native documents and capture stays disarmed. |
| H | Return verified contributions from each application. Review and master, then reopen the files. | Original and editable MIDI, stems, measured stereo WAV, transfer manifest, approved review digest, audibility and file integrity. |
| I | Inspect the MPC sequence, save and reopen the XPJ with assets. End the session. | Physical mapping, audible playback, native persistence, no orphan host or new charges and no unaccounted files. |

Collect at least the existing three private screenshots per mode, including pre-edit and post-edit GarageBand piano roll and the resulting MPC arrangement. Add the three-app readiness, mapping, conflict, clock and master receipts. Preserve distinct originals and hashes privately. Obtain human review of the actual material.

### 30D. Close the work

- [ ] **30.15 Fix, rebuild and retest.** Triage every failure to a named phase and add a regression test. After each candidate-changing fix, rerun the affected checks immediately, then the complete post-implementation matrix on the new final candidate. Never combine old source or DMG evidence with the replacement set.
- [ ] **30.16 Audit the full record.** A critical test that failed, was skipped, was simulated instead of run live or lacks approval remains open. If an optional capability was not verified, exclude that claim explicitly. Report separate engineering, local live qualification, owner review and public-release states. The USB route and a missing DIN loop have independent evidence. Retain the legacy DIN release requirement.
- [ ] **30.17 Deliver for review.** Present the local app and image, hashes, documented setup, compatibility table, release notes, limitations, reproducible evidence index, rollback instructions and an auditionable test project. Ask the owner to verify the three live runs, editing limitations, heard sound, timing and recovery behavior. Record actual approval, rejection or pending status with a date and candidate digest. Only a reviewed passing local candidate completes Phase 30.

**Public distribution remains separate.** Preserve the [existing release gate](https://github.com/splitintech/snoop/blob/67aba6c2188a926afaf887b7bc00e8e2e066e62a/docs/release.md). Independent bridge distribution review, Developer ID signing, notarization, final-image verification, mandatory criteria, legacy local/API/MCP proofs, owner acceptance, hosted workflows and publication require their own evidence and authorization. Changes to signing or packaging require retesting the resulting image. Do not publish or promote a local rehearsal.

<a name="test-matrix"></a>

## Appendix A — Test matrix and sign-off

Every row below is pending. Run both positive and negative cases. For an engineering limit, document the supported surface and attach the measured result. A fallback test cannot turn the original failed capability green.

| Test ID | Phase | Exercise | Required result |
| --- | --- | --- | --- |
| U01 | 21 | First install, manual launch, skip once, repeated login and automatic New | Passive chooser by default. One explicitly enabled automatic start, no unauthorized work. |
| U02 | 21 | Exercise all app combinations, a slow app, denied grant and a disappearing peer | Ready only for the entire requested set. Retry once per request. |
| U03 | 22 | Fresh blank and populated projects with repeating or Unicode names | One production and distinct verified native documents, no filename collisions or fake notes. |
| U04 | 22 | Fail before and after each save, including an XPJ with missing media | Recover exactly once. Preserve unrelated work and never certify a broken package. |
| U05 | 23 | Old binding, disconnected revision, empty link set, malformed record, changed token | Non-mutating legacy read, safe migration and revalidation. |
| U06 | 23 | Reordered tracks, moved project, duplicate names, copied volume and two competing writes | Correct association or an explicit block. Never update the wrong track. |
| U07 | 24 | Notes, pads, velocity, CC, pitch, sustain, focus change and lock | Original event counts preserved, one monitored route and zero stuck notes. |
| U08 | 24 | Physical Play and Stop, native assignment, disconnect, duplicate endpoint and DIN | One transport owner, no double dispatch. Separate physical evidence per route. |
| U09 | 25 | Snoop to and from each app plus each pair in both directions | Record support per field, direction and version. Exactly one converged change per destination. |
| U10 | 25 | Concurrent same-note edit, stale base, out-of-order update and failed alternative save | Preserve each candidate first. Prefer Snoop. Never overwrite on incomplete preservation. |
| U11 | 25 | Unsupported live edit, hidden window or stopped bridge | Keep unsupported edits visible. Pause dependent writes. A lost required peer blocks live operation. |
| U12 | 25 | Start, seek, loop, render, long playback, device-rate switch and native jitter | Verified digital placement in the Snoop engine. Independent measured native timing status. |
| U13 | 26 | Keyboard, Drummer, AU, MPC drums, unavailable patch and changed plugin | Preferred verified playable sound, retained source and refreshed print or clear reason for review. |
| U14 | 27 | Offline, chat-only, cloud, expired credential, unauthorized MCP request | No provider call on boot. Last selected profile on prompt, no unauthorized fallback or approval. |
| U15 | 27 | Replay, changed price, revoked or expired rule, denial and model restart | No duplicate edit or charge. Stop on scope changes. Previous receipt remains inspectable. |
| U16 | 28 | Terminate after each journal boundary, including during commit | Effects reconciled or status unknown. No double apply or invalid manifest. |
| U17 | 28 | Disk full, stale socket, wake from sleep, lost access and missing volume | Safe stop, disarm and preserved verified work. Full readiness check on recovery. |
| U18 | 29 | Pre-arm activity, explicit arm, stop transport, long held notes, disarm and crash | No pre-arm storage. No unintended post-disarm capture. Recoverable raw source with gap markers. |
| U19 | 29 | Missing or doubled stem, stale print, incorrect channel, nonlinear mix, shifted audio | No invalid master receipt. Clear diagnosis and safe recollection path. |
| U20 | 29 | Successful native return, independent waveform check and owner audition | Verify original performance, editable MIDI, aligned stems and a measured stereo master. |
| U21 | 30 | Clean build, packaged app, scoped API, bridge, permissions, dependencies | Exact tested hashes, full results, named skips, no scope leakage. |
| U22 | 30 | Local model, Gemini and Claude Code end-to-end with physical equipment | Three separate complete runs on the same local candidate and matching owner review. |
| U23 | 30 | Supply stale, mixed, missing or local-only evidence to a release check in a test harness | Fail closed. A local pass cannot count as public release qualification. |

### Measurement protocol

- **Editor convergence.** Record source observation, receipt, verified destination and full convergence times. Separate human approval delays from system latency. Start with 100 scripted changes per supported editable direction in fixtures, then repeat a representative subset live. Report median, p95, worst and data loss. Proposed initial target for automatically permitted simple edits is p95 within two seconds on the reference Mac. Classify slower routes honestly. This does not measure audio timing.
- **Audio timing.** Start at 48 kHz with at least three device buffer sizes the hardware actually supports. Exercise 100 starts or seeks, loop boundaries and a 30-minute run. Log frame counts, callback overruns, output-device changes, inter-channel skew and uncertainty. The proposed workload is tunable before qualification. Do not weaken the digital zero-frame-offset assertion.
- **Capture endurance.** Exercise a 60-minute armed session with intentional pauses, dense controller input, transport toggles, destination switches and a simulated low-space threshold. Compare source event numbers, reconstructed timestamps and exact boundary ordering. State measured event and buffer limits.
- **Resource use.** Compare idle, waiting, editing and playing with the previous build on the same Mac. Record CPU, resident memory, disk growth, startup time and audio glitches. Keep queues bounded during observation bursts. Set version-specific budgets after the baseline experiment.
- **Release-critical sound reliability.** Record source, executable, mix and stem hashes, sample rate, length, channel order, first nonzero frame, residual, peak difference, access errors and retry count. Keep negative fixtures separate from the 30 independent positive comparisons.

<a name="evidence-template"></a>

### Evidence template

For each test store a local record with the following fields. Keep raw material in a private evidence directory alongside a redacted index. Never commit personal songs, hardware serials, desktop screenshots, access tokens, prompts containing private data or license details.

```text
case_id / requirement_ids / run_id / timestamp / tester
source_commit / source_fingerprint / candidate_sha256 / bridge_sha256
OS / application_versions / peer_capabilities / device_class / profile_route
preconditions / authorization_scope / actions / expected_result
observed_result / measured_values / units / uncertainty / outputs_and_hashes
status / blocker_or_defect / rerun_reference / reviewer / owner_decision
```

Use **Planned**, **Implemented**, **Fixture passed**, **Live passed**, **Blocked**, **Failed** and **Owner accepted** separately. A blocked row names the missing equipment, access, application capability or reproducible defect, the responsible discipline and next check. A missing required test keeps the relevant milestone open.

### Final handoff checklist

- [ ] All phase steps link to code changes, tests and observed outcomes. All known limitations remain visible.
- [ ] Every required local test, including final regressions after fixes, passed on the reviewed build. All three applications satisfy the minimum live partner definition.
- [ ] The owner has the exact installable local candidate, separate bridge instructions, recovery procedure, tested use cases, example outputs and recorded exceptions.
- [ ] The owner has listened to the output, reproduced the workflows and recorded a decision. No approval is assumed.
- [ ] The public release checklist remains a distinct record. No release tag, package upload, unapproved account operation or production deployment occurs as part of this plan.
