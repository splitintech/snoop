# Phase 9 release procedure

The release target is `v1.0.0`. The app remains an engineering preview while [qualification](qualification.md#phase-9-release-gate) is open. Staging and mounted-image checks reject native LMMS plugin files and symbolic links in the bundled runtime. The optional LMMS plugin stays separate.

## 1. Prepare one candidate

Complete [verification](verification.md). Use a trusted local build, including freshly compiled Swift helpers and MCP entry points. Keep the specified DMG unchanged. The runtime contains a SHA-256 fingerprint of the source files, workspaces, build inputs and vendored dependencies. The same files must be present during live qualification and release review. Changes to those inputs require a new candidate.

Keep the current candidate's sanitized files in `docs/evidence/phase9/`. Archive superseded records together outside that directory before starting a replacement set. The tools create files exclusively. A repeated run cannot replace existing evidence. Record the six drills for the same source once. Check the hash in `drills.json` against the packaged smoke check.

## 2. Set up the Mac

1. Connect one physical MPK mini IV. Use its MIDI music input. Disconnect duplicate or virtual devices with the same name. Have GarageBand in English, LMMS and MPC Beats installed. Run `npm run qualify:preflight`. The live runner checks the connected CoreMIDI device and endpoint before and after the take. It rejects virtual sources, ambiguous matches and changed identities. Confirm the physical setup in person.
2. Close personal projects. Use a clean GarageBand session with no project open. Dismiss the chooser and other dialogs. Verify Accessibility and Automation for Snoop.app with the owner present. Avoid recording other personal material.
3. Prepare a tool-capable local model (see [on-device inference](verification.md#on-device-inference)), a remote HTTPS API profile and Claude Code. Check model costs and data sharing before making calls. Use a disposable profile for each launch. The journal stores local paths and arguments in the private session. Keep chat, pictures, music and credentials out of Git.

## 3. Run the proof three times

Use the absolute path of the tested engineering image for `DMG`. Start each command only after the previous session has ended.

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
| 5. Import | Import the bundle into a new MPC Beats project. Load the sequence and aligned audio at the beginning, check the track count and listen. Capture the resulting arrangement as a new PNG. Confirm the actual device, client, edit and playback. Exit the qualification app and Claude Code when prompted. |

Completion revalidates all retained source hashes. The launcher saves a private verified summary and a sanitized mode record. Keep the original screenshots and private workspace for owner inspection. A failed or interrupted run needs inspection before a fresh session. Never merge steps from different attempts. Quit the qualification app to release the mounted image.

## 4. Review and gate

Inspect the private session receipts, controller source, model or Claude Code session, all nine original screenshots and the playback results. Check the screenshot SHA-256 digests with `shasum -a 256`. The hashes detect reuse and changes. A person must confirm what the images show.

```sh
npm run release:gate -- --review "$DMG"
```

The owner confirms the checks interactively. Add the emitted dated review line to `docs/qualification.md` with the live results. Run `npm run release:gate` without options. Exit 2 blocks release. Only a successful evaluation of the exact evidence set and a passing [release workflow](../.github/workflows/release-gate.yml) on the reviewed commit qualify it. Run the workflow manually **before** any tag. A push event checks an existing tag and cannot prevent its creation.

The evidence relies on trusted operator review and repository access controls. It is not a cryptographic attestation of hardware or client identity. The scripts never create a tag, upload a binary, approve a distribution license or publish a release. Obtain separate authorization for those actions.
