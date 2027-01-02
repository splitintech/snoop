# snoop implementation and acceptance plan

30 December 2026 · Proposed work · [Functional readiness audit](https://github.com/splitintech/snoop/blob/5626e61328cffd303a000f4b5b93df9d90025d23/docs/audits/2026-12-30-functional-readiness.md) · [Planning baseline](https://github.com/splitintech/snoop/commit/5626e61328cffd303a000f4b5b93df9d90025d23).

**Starting point.** Engineering preview. The application builds and session checks pass. Full physical studio and signed Mac acceptance remain open.

**Accountable roles.** MCP and native bridge maintainers own host parity. A Mac operator, hardware tester and release owner provide physical, signing and clean-install evidence.

**Prepare before starting.** Use a dedicated supported Mac, the documented GarageBand/LMMS versions, owned MPK/MPC equipment, a clean profile and original or synthetic test material. Obtain explicit OS automation permissions for that test profile.

## Remaining audit items

| Audited workflow | Open work recorded in the audit | Steps |
| --- | --- | --- |
| Use a local session | Continuous session synchronization and an end-to-end live return across both DAWs cannot be inferred from a transfer or one qualified host. | 1, 2, 4, 5 |
| Control GarageBand and Akai | Qualify an authorised GarageBand project, then check MPK instrument input and transport/control mappings independently on the specified device. | 2, 3, 5 |
| Install a release | Confirm clean-machine signing, notarization and the exact downloadable desktop artifact before advertising general release. | 1, 5, 6 |

## Implementation sequence

### 1. Freeze one source and application candidate

Build the MCP backend, helper, LMMS bridge and Mac app from a recorded revision. Re-run the local session/qualification checks, inspect tool discovery and compare each bridge capability with the packaged build. Preserve prior real LMMS evidence as a baseline.

**Acceptance.** The candidate, host versions and release artifacts can be identified from a single manifest. The supported operations and open host/device gates are visible.

### 2. Qualify GarageBand and the inter-DAW return

Grant the documented Accessibility, Automation and Screen Recording permissions to the intended test app. Import an original short fixture, edit tempo/patch as supported, export aligned stems and a mix, transfer an editable copy to LMMS, then perform the supported return. Compare durations, timing, stems and original-project identity.

**Acceptance.** Both real DAWs complete the discrete round-trip. The untouched original reopens, and the result distinguishes rendered audio from editable project data and continuous sync.

### 3. Qualify LMMS bridge and physical controllers

Repeat the native LMMS bridge operations and reconnect drill using the release candidate. Test MPK note, velocity and pad input separately from transport/DAW mapping. Exercise USB/DIN and the supported Akai software profiles where applicable, recording actual device, firmware and host.

**Acceptance.** Each advertised device/control has a verified observed effect. Missing or unsupported mappings are visible, and a disconnect/reconnect preserves session consistency.

### 4. Check integrated agent and optional runtime paths

Use the actual supported MCP client/Inspector to enumerate and execute a bounded session task through the packaged app. Exercise local models and opt-in tools with synthetic fixtures under the documented qualification procedure, and record unavailable providers as such.

**Acceptance.** Provider, bridge and hardware results have independent receipts. Failure of an optional runtime cannot be presented as a successful DAW edit.

### 5. Run failure and recovery rehearsals

Interrupt a render, remove an optional peer, restart the app and recover the reviewed session. Have an independent bridge reviewer inspect how operations, undo/restore and transfers are attributed. Re-run the Phase 9 rehearsals on the same candidate.

**Acceptance.** The source project is preserved, the operator can identify incomplete output and resume safely, and the recorded evidence meets the repository release gate.

### 6. Sign and test the downloadable build

Apply Developer ID signing and notarization using the release owner, staple and verify the final distribution, then install it on a separate clean Mac. Verify first-run prompts, permission refusal, a real permitted workflow and uninstall. Publish the downloadable candidate only after owner sign-off.

**Acceptance.** The clean machine verifies the exact distributed hash, opens the app and reproduces the chosen cross-host flow. The download link and advertised platform requirements match the released asset.

## Verification

- Build the candidate from the pinned checkout. `npm run build`.
- Check the session and qualification contracts. `node --test tests/session.test.mjs tests/qualification-gaps.test.mjs`.
- Run the documented GarageBand preflight before any separately authorised live run. `npm run qualify:garageband`.
- Exercise the bundled MCP server against the mounted desktop sidecar. Run `npm run inspector:setup`, then `npm run qualify:desktop -- --inspector [path-to-dmg]`. The probe verifies the default tool inventory and session discovery, inspects a disposable session, and checks that a GarageBand proposal stays pending until the owner cancels it. The engineering preview workflow runs this probe against its own disk image.
- Evaluate the Phase 9 evidence on the exact candidate. `npm run release:gate`.

## January 1, 2027 execution

The execution started from `4828e6a`. The candidate code is in `97c8c0b71477c5e39d7d0bfb839d9d9ad084ef4b` with source fingerprint `956096bfec2a5c34dc1b10d83e7fadd804bac9e136e15a941ddb687822323bfe`. The rebuilt LMMS bridge has SHA-256 `26567adbe4f7edbec31a8aa1aaa212a0d7a53428582187ba9595db1a5022496e`.

| Step | Qualification on this candidate | Open acceptance |
| --- | --- | --- |
| 1. Freeze candidate | Built the MCP servers, native helpers, LMMS bridge, Studio frontend and desktop app with Node 24.13.0 on arm64 macOS 27.2.1 (26B131). The installed hosts were GarageBand 10.4.15 and LMMS 1.3.0-alpha.2 with Qt 5.15.19. The full check passed 389 main and 484 LMMS tests, with 2 and 5 skipped respectively. All 13 focused session and qualification tests and all five locked Rust tests passed. The prior [December bridge receipt](../evidence/bridge-qualification-2026-12-18.json) remains available for comparison. | Recheck the hosts and qualified operations against the final signed distribution. |
| 2. GarageBand and inter-DAW return | The GarageBand MCP preflight exposed 97 tools and wrote a disposable MIDI draft. GarageBand was closed, Accessibility was denied, and Automation was unobserved. The GarageBand fixture and real LMMS bridge verified a reviewed LMMS session pull. A pinned-runtime host run verified a three-part editable MIDI transfer, mixed MIDI and WAV readback in LMMS, and three aligned stems of 743,226 frames each. Reconstruction measured −72.27 dB with zero detected gaps and a peak difference of two PCM units. The original revisions and transfer checksums passed verification. | Verify Accessibility, Automation and Screen Recording as applicable. Perform and inspect the native GarageBand edit, exports and editable return in both DAWs on a dedicated profile. Continuous two-way synchronization stays open. |
| 3. LMMS and Akai | The rebuilt plugin passed 13 native operations in private LMMS with dummy audio and MIDI. It verified host approval before an edit, preserved the saved project, refused ten malformed or stale requests and a partial message, and invalidated the old token on reconnect. CoreMIDI was available and reported zero MPK music, DAW, plug-in, control and DIN ports. MPC 3 Beats was absent. | Observe physical note, velocity and pad input separately from DAW transport. Record the device, firmware, USB/DIN and vendor profiles. |
| 4. MCP and optional runtimes | Real MCP Inspector 2.13.0 discovered and read all four entry points (GarageBand 97, Akai 64, LMMS 175, unified 70 tools). Inspector completed the same scoped workflow from the mounted app’s bundled Node and sidecar. It matched 70 default and 17 discoverable session tools, read three lanes from a disposable revision, observed owner cancellation of a pending GarageBand proposal, and verified that the source revision remained intact. Apple on-device inference passed the two-turn capability challenge and read the empty test library on retry. The first host probe returned HTTP 503. The native helper independently answered a synthetic prompt and returned an exact nonce with structured arguments. OpenAI-compatible and Anthropic-compatible loopback providers passed six fixture checks, including cancellation and refusal of unreliable tool use. The Anthropic-compatible Phase 9 fixture stopped during setup on its first attempt. The independent Phase 9 OpenAI-compatible fixture completed all five operations on the first render using virtual MIDI, fixture GarageBand and native LMMS. All 48 original files were verified. The four stems aligned with the 768,000-frame mix at −65.20 dB, with zero gaps and a peak difference of three PCM units. Atelier and Decent Sampler dependencies or opt-ins were unavailable. | Run live model tool workflows and external providers with operator-configured accounts. Obtain independent receipts for each required runtime. |
| 5. Failure and recovery | All six engineering drills passed, including stale revision, duplicate prompt, surprise dialog, missing patch, termination of a native render and simulated MPK disconnection. A separate Phase 9 MCP rehearsal rejected the first 864,000-frame export after detecting a 12-frame gap in both channels of one stem at frame 95,488 (−56.55 dB). The independent retry had no detected gaps and measured −65.18 dB. The Phase 9 verifier still refused to qualify that attempt. The bridge packet awaits independent review. The separate Anthropic-compatible Studio rehearsal initially stopped during CoreMIDI initialization. On retry it completed all five operations, rendering 768,000 aligned frames at −65.21 dB with zero detected gaps, no clipping and all 48 original files preserved. | Complete a fresh rehearsal without a failed initial export. An independent reviewer must assess attribution, undo, restore and transfers. Repeat live workflows and recovery on the signed candidate. |
| 6. Distribution | The Apple Silicon `Snoop_0.0.0_aarch64.dmg` passed read-only mount, ad hoc signature verification, offline resources, scope and WebView startup. Its SHA-256 is `7959f95e15e73db564233cf25953b124be7f06dd5e6b809e6c1b04e91beba00e`. The WebView reached 382 tools. Passive startup launched zero DAWs and created zero documents. The local Keychain reported zero valid code-signing identities. The release gate exited 2 on absent live and signed-candidate qualification receipts. | Release owner must supply Developer ID signing and notarization, then verify the exact download hash and workflow on a separate clean Mac before approval and publication. |

## Recovery and handoff

Work on copies and retain the unmodified originals. Restore the previous signed app, host configuration and bridge together if qualification fails. Keep the public download on the last owner-approved artifact.

## Source and test references

- [docs/qualification.md](https://github.com/splitintech/snoop/blob/5626e61328cffd303a000f4b5b93df9d90025d23/docs/qualification.md)
- [docs/garageband-production.md](https://github.com/splitintech/snoop/blob/5626e61328cffd303a000f4b5b93df9d90025d23/docs/garageband-production.md)
- [docs/mpk-mini-iv.md](https://github.com/splitintech/snoop/blob/5626e61328cffd303a000f4b5b93df9d90025d23/docs/mpk-mini-iv.md)
- [docs/release.md](https://github.com/splitintech/snoop/blob/5626e61328cffd303a000f4b5b93df9d90025d23/docs/release.md)
- [tests/session.test.mjs](https://github.com/splitintech/snoop/blob/5626e61328cffd303a000f4b5b93df9d90025d23/tests/session.test.mjs)
- [tests/qualification-gaps.test.mjs](https://github.com/splitintech/snoop/blob/5626e61328cffd303a000f4b5b93df9d90025d23/tests/qualification-gaps.test.mjs)
