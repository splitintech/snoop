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

The execution started from `4828e6a`. The candidate code is in `8f216fb3096e05b5dc6b181845e1344c3668735f` with source fingerprint `caf5c999b8899aa9d627b77de9b0a7a62e2eff0b5b88cb7edb9c78213cb1d713`. The rebuilt LMMS bridge has SHA-256 `26567adbe4f7edbec31a8aa1aaa212a0d7a53428582187ba9595db1a5022496e`.
| Step | Qualification on this candidate | Open acceptance |
| --- | --- | --- |
| 1. Freeze candidate | Recorded the source build, Node 24.13.0, macOS 27.2.1 (26B131) on arm64, installed GarageBand 10.4.15, and native LMMS 1.3.0-alpha.2 linked to Qt 5.15.19. All 13 session and qualification tests passed. The prior [December bridge receipt](../evidence/bridge-qualification-2026-12-18.json) remains available for comparison. | Recheck the hosts and every qualified operation against the final signed distribution. |
| 2. GarageBand and inter-DAW return | Passive preflight found GarageBand installed and closed. The terminal's Accessibility check returned `false`. The synthetic GarageBand adapter and real LMMS bridge verified a reviewed LMMS session pull. A separate host run under Node 25.6.1 verified a three-part editable MIDI transfer, mixed MIDI and WAV LMMS readback, and three aligned stems of 743,226 frames each. The reconstruction had a residual of −72.27 dB, zero detected gaps and an unchanged source. A pinned-runtime rerun was started separately. | Grant and verify Snoop's Accessibility and Automation permissions and Screen Recording as applicable on the dedicated profile. Open and edit a disposable GarageBand project, collect native audio and an editable copy, then complete and inspect the supported return in both editors. Continuous two-way synchronization stays open. |
| 3. LMMS and Akai | The rebuilt plugin passed 13 native operations using a private LMMS process with dummy audio and MIDI. It preserved the saved project, rejected ten malformed or stale requests and a partial message, and refused the old token after reconnecting. It also verified the host approval before applying an edit. CoreMIDI was available and reported zero MPK music, DAW, plug-in, control and DIN ports. MPC 3 Beats was absent. | Observe physical note, velocity and pad input separately from DAW transport, then record actual device, firmware, USB/DIN and vendor profiles. |
| 4. MCP and optional runtimes | Added a packaged Inspector exercise for tool discovery, revision readback and cancellation of an approval-gated GarageBand proposal. OpenAI-compatible and Anthropic-compatible loopback providers passed six fixture checks, including cancellation and refusal of unreliable tool use. | Remote model/provider accounts and opt-in runtimes need operator configuration and independent evidence. |
| 5. Failure and recovery | All six Phase 9 engineering drills passed, covering stale revision, duplicate prompt, surprise dialog, missing patch, killing a native render and simulated MPK disconnection. The bridge redistribution packet was generated with review pending. | An independent reviewer must assess attribution, undo, restore and transfers. Repeat the live workflow and recovery on the signed candidate. |
| 6. Distribution | `npm run release:gate` blocked release on absent live and exact-candidate qualification receipts. The local Keychain reported zero valid code-signing identities. | Release owner must supply Developer ID signing and notarization, then verify the exact download hash and workflow on a separate clean Mac before approval and publication. |

## Recovery and handoff

Work on copies and retain the unmodified originals. Restore the previous signed app, host configuration and bridge together if qualification fails. Keep the public download on the last owner-approved artifact.

## Source and test references

- [docs/qualification.md](https://github.com/splitintech/snoop/blob/5626e61328cffd303a000f4b5b93df9d90025d23/docs/qualification.md)
- [docs/garageband-production.md](https://github.com/splitintech/snoop/blob/5626e61328cffd303a000f4b5b93df9d90025d23/docs/garageband-production.md)
- [docs/mpk-mini-iv.md](https://github.com/splitintech/snoop/blob/5626e61328cffd303a000f4b5b93df9d90025d23/docs/mpk-mini-iv.md)
- [docs/release.md](https://github.com/splitintech/snoop/blob/5626e61328cffd303a000f4b5b93df9d90025d23/docs/release.md)
- [tests/session.test.mjs](https://github.com/splitintech/snoop/blob/5626e61328cffd303a000f4b5b93df9d90025d23/tests/session.test.mjs)
- [tests/qualification-gaps.test.mjs](https://github.com/splitintech/snoop/blob/5626e61328cffd303a000f4b5b93df9d90025d23/tests/qualification-gaps.test.mjs)
