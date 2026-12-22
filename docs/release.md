# Phase 9 release procedure

The release target is `v1.0.0`. The app remains an engineering preview while [qualification](qualification.md#phase-9-release-gate) is open. Staging and mounted-image checks reject native LMMS plugin files and symbolic links in the bundled runtime. The optional LMMS plugin stays separate.

## 1. Prepare one candidate

Complete [verification](verification.md). Use a trusted local build, including freshly compiled Swift helpers and MCP entry points. Keep the specified DMG unchanged. The runtime contains a SHA-256 fingerprint of the source files, workspaces, build inputs and vendored dependencies. The same files must be present during live qualification and release review. Changes to those inputs require a new candidate.

Keep the current candidate's sanitized files in `docs/evidence/phase9/`. Archive superseded records together outside that directory before starting a replacement set. The tools create files exclusively. A repeated run cannot replace existing evidence. Record the six drills for the same source once. Check the hash in `drills.json` against the packaged smoke check.

### Packaging and signing

Use a clean, trusted checkout on Apple Silicon with macOS 27 or newer. Build the helpers and app before packaging. Each package operation works on a new copy and verifies a mounted disk image. A preview requires no signing credentials.

```sh
npm ci
npm run build:helper
npm run desktop:build
npm run release:package
```

The default command creates a local ad hoc rehearsal in `apps/desktop/src-tauri/target/candidates/`. Its directory contains a DMG, `candidate.json` and `SHA256SUMS`. Use the printed path for verification. Keep the entire directory together. Never promote a rehearsal.

For a production candidate, obtain authorization for Apple submission first. Set `SNOOP_DEVELOPER_ID` to the full Developer ID Application identity, `SNOOP_TEAM_ID` to its ten-character team ID and `SNOOP_NOTARY_PROFILE` to an existing notarytool Keychain profile. Keep credentials out of the repository. From the clean committed checkout, run the following command after building.

```sh
npm run release:package -- --production --version 1.0.0
```

This signs the native add-ons, helpers, Node and app in order. The Node executable alone receives the JIT entitlement. The command submits the app archive and then the signed DMG to Apple, staples each accepted ticket, checks Gatekeeper and runs the mounted preview checks. Resolve a failed step before starting a new candidate. Select the final notarized DMG for all three supervised sessions. Repackaging changes its checksum.

## 2. Set up the Mac

1. Connect one physical MPK mini IV. Use its MIDI music input. Disconnect duplicate or virtual devices with the same name. Have GarageBand in English, LMMS and MPC Beats installed. Run `npm run qualify:preflight`. The live runner checks the connected CoreMIDI device and endpoint before and after the take. It rejects virtual sources, ambiguous matches and changed identities. Confirm the physical setup in person.
2. Close personal projects. Use a clean GarageBand session with no project open. Dismiss the chooser and other dialogs. Verify Accessibility and Automation for Snoop.app with the owner present. Avoid recording other personal material.
3. Prepare the Apple on-device model (see [on-device inference](verification.md#on-device-inference)), a Google Gemini profile and Claude Code. Check model costs and data sharing before making calls. Use a disposable profile for each launch. The journal stores local paths and arguments in the private session. Keep chat, pictures, music and credentials out of Git.

### Verify each prerequisite

Set `DMG` to the exact final notarized image alongside its candidate record. Run each supervised check individually from the matching checkout. The command below takes one check name per invocation. It never starts a batch. Run the standalone commands in [verification](verification.md) during development.

```sh
npm run qualify:criterion -- inspector "$DMG"
```

| Check name | What to prepare |
| --- | --- |
| `inspector` | Local Inspector CLI for all four servers |
| `keychain` | Disposable account round trip and deletion on this Mac |
| `reliability` | Same native LMMS installation for three fresh sessions with ten independent comparisons each |
| `inmusic` | Installed software and owner-confirmed registration and activation |
| `akai` | Append `--return-port "Interface name"` for the isolated physical DIN return. Check DINsrc and connect it first. Optional `--bindings` follows the port. |
| `garageband` | Empty session, Accessibility and Automation, MPK assignment, native editing and AU checks |
| `mpc3` | Activated Beats edition, MPK DAW preset, disposable XPJ and audible playback |
| `sic` | Studio Instrument Collection AU panel open on the only armed disposable track |
| `ace-step` and `lyria-4` | Run separately with the matching [private settings](music-studio.md). Review each action and any charges before proceeding. |

A successful check saves a sanitized receipt for this source and DMG. Any blocked check, failed process, changed source or changed DMG prevents recording a pass. The receipts bind the command output by digest. Keep the original terminal output private for owner review. The reliability receipt also binds three distinct session reports with the render counts, worst residuals and maximum peak differences. Any unresolved failure still needs investigation before approval. Archive the previous set before replacing a candidate.

## 3. Run the proof three times

Use the absolute path of the exact candidate image for `DMG`. Start each command only after the previous session has ended.

```sh
npm run qualify:session -- local "$DMG"
npm run qualify:session -- api "$DMG"
npm run qualify:session -- mcp "$DMG"
```

Each session mounts the DMG read-only, checks the identity and source fingerprint, and starts an isolated Snoop.app with a new eight-bar song. The private directory is under `~/Music/Snoop-qualification/`. Configure a single model for an in-app session. For MCP, use the printed `npm run qualify:claude` command in a second terminal in this checkout. It starts Claude Code in a fresh directory with a session-specific MCP config. The scoped token cannot approve work. Check that Claude Code is connected to Snoop. Do not give the model access to the parent session directory.

Follow the five prompts from the launcher, using normal chat messages. Review exact parameters in Snoop and approve the first three requests once each. Commands, policy grants, direct owner tool submissions and the wrong model route cannot qualify the run.

| Step | Operator action and evidence |
| --- | --- |
| 1. Capture | At 120 BPM, play eight bars in 4/4 for 16 seconds. Play notes in each bar, with a brief rest at the beginning. Use one or two channels, keeping the MPC Beats two-audio-track limit in mind. |
| 2. Open and edit | Open revision 2 as a fresh GarageBand project. Capture a PNG of the piano roll, move one note by hand and capture the changed view. Enter each new PNG path at the prompt. Leave the project name and path unchanged. |
| 3. Collect | Stop playback and recording, turn Cycle off, and keep one or two audible tracks. Collect individual WAVs into revision 3. Check mute and solo restoration. |
| 4. Render | Export stems. The host constructs an LMMS project with the original MIDI and GarageBand WAVs and renders both mix and stems. A failed reconstruction stops the run. |
| 5. Import | Import the bundle into an activated MPC 3 Beats project and enter the distinct visible Arrangement track names in order for readback. Load the sequence and aligned audio at the beginning, check the track count and listen. Capture the resulting arrangement as a new PNG. Confirm the actual device, client, edit and playback. Exit the qualification app and Claude Code when prompted. |

Completion revalidates all retained source hashes. The launcher saves a private verified summary and a sanitized mode record. Keep the original screenshots and private workspace for owner inspection. A failed or interrupted run needs inspection before a fresh session. Never merge steps from different attempts. Quit the qualification app to release the mounted image.

## 4. Review and gate

Inspect the private session receipts, controller source, model or Claude Code session, all nine original screenshots and the playback results. Check the screenshot SHA-256 digests with `shasum -a 256`. The hashes detect reuse and changes. A person must confirm what the images show.

```sh
npm run release:gate -- --review "$DMG"
```

The owner confirms the checks interactively. Add the emitted dated review line to `docs/qualification.md` with the live results. Run `npm run release:gate` without options. Exit 2 blocks release. Only a successful evaluation of the exact evidence set and a passing [release workflow](../.github/workflows/release-gate.yml) on the reviewed commit qualify it. Run the workflow manually **before** any tag. A push event checks an existing tag and cannot prevent its creation.

The evidence relies on trusted operator review and repository access controls. It is not a cryptographic attestation of hardware or client identity. Qualification and review create only local evidence. The optional native LMMS plugin stays excluded pending separate distribution review.

## 5. Publish only with separate owner authorization

After owner approval, commit the sanitized evidence and review line. Deliver the reviewed change through the repository's normal review process with explicit permission. Wait for the main push CI run and a manual release-gate run on that same commit. Use a clean local main checkout, authenticated GitHub CLI, the signing identity and team settings, and the directory containing the exact notarized image.

```sh
npm run release:publish -- --candidate "$CANDIDATE_DIR"
```

This command can create a public GitHub release and tag. It checks the gate, source fingerprint, reviewed image hash, signed app, notarization, remote main, workflow conclusions and absence of the tag. Confirm only after reading the full repository, version and SHA-256 prompt. It creates a draft on the reviewed commit and checks the uploaded DMG digest before making it public. It then checks the tag target and public digest. A failure after draft creation or publication requires inspection of GitHub state before taking further action. Never reuse a tag or bypass missing evidence.

## Audio evidence and bridge review

Each live run records the number of original audio inputs compared to their rendered solos, any detected gaps and the peak difference between the stereo mix and summed stems. The verifier rebuilds the expected padded WAV from each immutable revision file and checks its hash. The gate rejects missing track checks, nonzero gaps, excessive peak differences and residuals above −60 dB.

Bridge redistribution has its own review. The desktop release excludes the GPL bridge binary. After building and testing a specific bridge, create a private input packet.

```sh
npm run qualify:bridge -- --record "$PRIVATE/bridge-test.json"
npm run review:bridge -- --qualification "$PRIVATE/bridge-test.json" --packet "$PRIVATE/bridge-inputs.json"
```

Exit 2 indicates the decision is pending. The packet identifies the binary, qualification receipt, source, build script, notices, license and platform. Retain these exact inputs. Supply a decision only after an authorized reviewer has assessed source availability, notices and third-party redistribution. A decision file includes `kind` set to `bridge-redistribution-review`, `digest` copied from this packet, `reviewer`, `reference` for the underlying approval, UTC ISO `at`, `decision` set to `approved` and true values for `sourceAvailability`, `notices` and `thirdPartyReview`. Recheck with `npm run review:bridge -- --qualification "$PRIVATE/bridge-test.json" --decision "$PRIVATE/decision.json"`. The verifier checks correspondence to these inputs. It cannot authenticate an approver or replace independent review. This command has no publication or bundling step.
