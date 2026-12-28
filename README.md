# Snoop · Music Studio

**Keep your GarageBand sound, edit a copy in LMMS and come back to the original take whenever you need it.**

[Tour Snoop Studio](https://www.splitin.net/engineering/snoop#studio) · [How it works](https://www.splitin.net/engineering/snoop#how-it-works)

[![Download for macOS — source ZIP](docs/assets/download-macos.svg)](https://github.com/splitintech/snoop/archive/refs/heads/main.zip)

**Apple silicon · macOS 27 or later · Engineering preview**

The ZIP contains source code. [Build and install the app](#install-on-macos) on your Mac. There is no public DMG or Windows installer yet. [Check GitHub Releases](https://github.com/splitintech/snoop/releases) for future installers.

![Snoop Studio showing the session sidebar, chat, connected apps, Instruments and the offline Manual](docs/assets/studio.png)

*Studio in a disposable workspace. The connection indicators reflect the test setup. Your own instruments and available actions depend on the apps, permissions and devices on your Mac.*

Snoop brings GarageBand, LMMS, MPC Beats and the Akai MPK mini IV into one Mac workspace. Start with the desktop app, use the command line or connect a Model Context Protocol (MCP) client. You can inspect devices and run slash commands without setting up a chat model.

Live GarageBand, controller and MPC workflows still need [qualification](docs/qualification.md). The core is MIT licensed. The optional [live LMMS bridge](bridges/lmms-bridge/README.md) has its own GPL terms.

[User manual (PDF)](apps/studio/public/Snoop-Manual.pdf) · [Get started](#install-on-macos) · [Command-line setup](#run-locally) · [Choose an instrument](#choose-an-instrument) · [Architecture](#architecture) · [Tech stack](#tech-stack) · [Connect an MCP client](#connect-an-mcp-client) · [Tool directory](#tools-and-toolsets) · [Troubleshooting](#troubleshooting)

## What you can do

| What you want to do | Where to begin | What to check |
| --- | --- | --- |
| Find a sound | Open **Instruments** and search a family, preset or plug-in. | Adding a sound to a chat draft leaves the project alone. Review changes separately. |
| Record a keyboard performance | Open **Akai**, check the MPK ports and request a short capture. | Use the playing port for notes and the DAW port for controls. Keep the raw take for comparison. |
| Edit a song without losing a take | Open **Songs**, choose a revision and request an edit in a copy. | Compare the new revision with the original before using it elsewhere. |
| Work across two apps | In **Sessions**, inspect both projects and pair the intended tracks. | Check direction and playback source before transferring. See the [shared session guide](docs/shared-session-plan.md). |
| Prepare a mix or handoff | Ask for LMMS renders, GarageBand audio or an MPC Beats bundle. | Check the track list, destination and export format. MPC bundles have a separate import step. |
| Automate a repeated task | Inspect **Tools**, try a slash command or connect an MCP client. | Review write requests in **Activity**. Check the receipt before retrying any interrupted operation. |

## Choose an instrument

![The Instruments panel showing Current GarageBand track, a search field and the instrument families](docs/assets/instruments.png)

1. Open a scratch GarageBand project and select a software instrument you like.
2. In Snoop, choose **Instruments → GarageBand → Current GarageBand track** to keep that sound. Use the other tabs to explore LMMS, Audio Units or Akai. Browsing a catalogue does not establish that every sound is installed.
3. Try *“Keep the selected sound. Show me what you would change and wait for my approval.”* Use **Model settings** first if you want natural-language chat. To explore offline, type `/help` or open **Tools**.
4. Check the proposed action and target. Approve only the operation you intended. Snoop can preserve a track selection without identifying its patch by ear.

Open **Manual** in the left sidebar for the searchable [105-page user guide](apps/studio/public/Snoop-Manual.pdf). Start on page 6 for the selected synth walkthrough, page 13 for 128 prompt examples, page 39 for the MIDI note reference or page 54 for the tool directory. The guide is bundled with Studio.

[Set up the MPK](#set-up-the-mpk-mini-iv) · [Choose a model](#choose-a-model) · [Build status](#verification-and-release-status) · [Delivery checklist](docs/implementation-plan.md) · [Development](#development-and-testing) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)

## Architecture

Studio runs a local host on your Mac. The host checks each request, asks for [approval](#approvals-local-storage-and-keys) when needed, then sends the work to the relevant app and records the result. The MPK mini IV connects through the [Akai tools](packages/akai-mcp/) for MIDI capture and controller input.

```mermaid
flowchart TD
    Studio["Snoop Studio"] -->|Local HTTP| Host["Snoop host"]
    Client["MCP client"] -->|stdio| MCP["snoop-mcp"]
    MCP --> Host
    Host <-->|Optional chat| Model["Local or remote model"]
    Host --> Apps["App workers"]
    Host --> State["SQLite and encrypted vault"]
    Host --> Songs["Song revisions on disk"]
    Apps --> GB["GarageBand"]
    Apps --> LMMS["LMMS"]
    Apps <-->|MIDI| Akai["MPK mini IV"]
    Apps --> MPC["MPC Beats files"]
```

**How a take moves between apps.** Snoop can keep a keyboard performance as editable MIDI and a GarageBand export as audio in the same song. Transfer the MIDI to LMMS to edit notes, or use the audio to keep the exact GarageBand sound. Each saved revision preserves the earlier take. [Shared sessions](docs/shared-session-plan.md) use explicit transfers. Editing one app does not continuously update the other.

**How clients connect.** Studio starts its own host. Its Rust shell sends requests to `127.0.0.1` with a token that changes each time Studio launches. The unified MCP server can start an embedded host or connect to a separately running [shared host](docs/host.md#start-a-shared-host). The single-app MCP servers also run independently.

## Tech stack

| Layer | Technology | What it does |
| --- | --- | --- |
| [Studio](apps/studio/) | React 19, TypeScript 7, Vite 7 | Displays chat, instruments, approvals and song revisions. |
| [Desktop](apps/desktop/) | Tauri 2, Rust | Runs the macOS app, manages the host process and forwards local requests. |
| [Host](packages/host/) | Node.js 24, TypeScript, Spiderman | Checks policies, tracks jobs and receipts, and runs app adapters in worker threads. |
| [Tool access](packages/snoop-mcp/) | MCP SDK over standard input and output | Exposes the unified tool catalogue to compatible clients. |
| [GarageBand](packages/garageband-mcp/) | Swift, macOS Accessibility and Automation | Inspects and operates GarageBand through macOS permissions. |
| [LMMS](packages/lmms-mcp/) | LMMS CLI, `.mmp` files, optional [C++/Qt bridge](bridges/lmms-bridge/) | Edits project files and renders audio. The bridge supports live edits over a local Unix socket. |
| [MIDI](packages/midi/) | CoreMIDI, `@julusian/midi`, `@tonejs/midi` | Connects hardware and virtual ports, and reads and writes MIDI files. |
| [MPC Beats](packages/akai-mcp/snoop/beats.ts) | MIDI and WAV files | Packages selected parts and aligned audio for import into MPC Beats. |
| [Song storage](packages/song/) | JSON manifests, MIDI and WAV files | Keeps a separate folder for each revision and tracks which parts are editable. |
| [Chat](docs/models.md) | OpenAI-compatible APIs and Anthropic Messages | Uses the model profile you choose. Remote profiles send messages, recent conversation and tool definitions to the provider. Slash commands run without a model. |

### Where your data lives

Snoop stores host state and tracks background jobs in **SQLite** on your Mac. You don’t need PostgreSQL or Redis.

- **Host state** lives in `~/Library/Application Support/Snoop/host.sqlite`. This includes job records, policies and receipts. Set `SNOOP_STATE_DIR` to change the directory.
- **Music** lives separately in `~/Music/Snoop/<song>/rev-NNN/`. Each revision has a manifest, song data and the MIDI or audio files it uses. Set `SNOOP_SONGS_DIR` to change the root. Back up this folder to keep your takes and revisions.
- **Secrets** such as the host vault key and saved model API keys live in macOS Keychain. The host encrypts tool inputs and outputs in its vault.

See the [architecture guide](docs/architecture.md) for the request flow and [storage settings](docs/host.md#storage-and-configuration) for app workspaces, retention and in-memory runs.

## Limits

These come from the apps and the hardware, and will still apply in v1.0:

- **GarageBand** has no real AppleScript dictionary. Snoop controls it through macOS Accessibility, so it needs that permission and an English interface. GarageBand cannot export MIDI, and notes inside an existing region are out of reach, so Snoop keeps the MIDI it wrote as the source of truth. Opening a `.mid` always creates a new project and ignores volume (CC7) and pan (CC10).
- **LMMS 1.3.0-alpha.2** is the tested version. Projects it saves may not open in LMMS 1.2. Without `-o`, its `render` command writes `<project>.wav` beside the project and replaces any file already there (its help says it overwrites the input); Snoop always renders to a new path. Live editing needs the [local GPL bridge](bridges/lmms-bridge/README.md). Without it, edit saved files and open a copy in LMMS.
- **MPC Beats** allows at most 8 MIDI and 2 audio tracks. How far its interface can be automated is unknown until measured.
- **MPK mini IV** settings and Program Edit are changed on the hardware only; Akai ships no editor app and documents no SysEx. Snoop tells you what to set and checks the messages it receives.
- **Intel apps.** macOS 27 is the last macOS that runs Intel apps through Rosetta. Snoop is built for Apple Silicon and does not use Rosetta.

## Install on macOS

Choose **Apple menu → About This Mac**. Look for an Apple M-series chip and macOS 27 or later. You can explore Studio and its offline manual without a keyboard, a music app or a model account.

### Build the current preview

1. Install the [build tools](#1-install-prerequisites). Use Xcode Command Line Tools, Git, Rust 1.90.0 and the official Apple silicon Node.js 24.13.0 distribution with its licence file.
2. [Download the source ZIP](https://github.com/splitintech/snoop/archive/refs/heads/main.zip) and double-click it to extract `snoop-main`. In Finder, Control-click the extracted folder and choose **New Terminal at Folder** under **Services**.
3. Run the commands below. The first command lets Snoop check which source files went into the app. It creates local Git metadata and uploads nothing. If you already cloned the repository, skip that command.

```sh
git init -q &&
npm ci &&
npm run build:helper &&
npm run desktop:build &&
npm run qualify:desktop &&
open -R apps/desktop/src-tauri/target/release/bundle/dmg/Snoop_0.0.0_aarch64.dmg
```

The check opens the app briefly in a temporary workspace. After it passes, Finder highlights your local DMG. This preview uses an ad hoc signature and has no Apple notarization. Keep it on your build Mac.

### Install and open Snoop

1. Double-click the DMG. Drag **Snoop.app** into **Applications** in the Finder sidebar, then eject the Snoop disk.
2. Quit any Snoop host you started in Terminal. Open **Applications → Snoop**. If macOS blocks the app, keep the security settings in place and check [Releases](https://github.com/splitintech/snoop/releases) for a signed, notarized build.
3. Open **Manual** in the left sidebar or **Instruments** in the header. Choose **Check devices** to see which apps and MIDI ports Snoop found.

### Permissions for optional features

In **Check devices**, grant access only for the features you want. You can review or revoke it in **System Settings → Privacy & Security**.

| Feature | What to allow |
| --- | --- |
| Operate GarageBand controls | Choose **Open Accessibility** and allow Snoop. Reopen Snoop if prompted. |
| Send GarageBand commands | Start GarageBand, choose **Request Automation**, then check **Automation → Snoop** for GarageBand and System Events. |
| Measure playback or capture a screenshot | Choose **Open Recording Settings** and review **Screen & System Audio Recording**. Check which app macOS names before granting access. |

Choose **Refresh devices** to recheck access. For a first session, see [Desktop app](#desktop-app).

## Run locally

### 1. Install prerequisites

| Tool | Version | Needed for |
| --- | --- | --- |
| Node.js and npm | **24.13.0**, recorded in `.nvmrc` | Building from source, command-line tools and tests. The packaged app includes Node. |
| Git | Any recent version | Source verification, cloning, subtree pulls and rebuilding Spiderman |
| macOS on Apple Silicon | **macOS 27 or later** | The app and the MCP servers |
| Xcode Command Line Tools | Current for macOS 27 | Building the Swift accessibility helper |
| Rust | **1.90.0** | Desktop app development only |
| GarageBand | **10.4.15** | GarageBand tools |
| LMMS | **1.3.0-alpha.2** (arm64) at `/Applications/LMMS.app` | LMMS rendering and "open in LMMS" |
| inMusic Software Center | **1.12** or later (optional) | Installing MPC Beats and MPK mini IV firmware |
| MPC Beats | **3.10** or later (optional) | MPC Beats tools |
| Akai MPK mini IV | Firmware **1.43**, plus Akai's GarageBand control script (optional) | Capture, MPK transport and DIN output |

### 2. Clone and check

```sh
git clone https://github.com/splitintech/snoop.git
cd snoop
nvm use              # or install Node 24.13.0 another way
npm ci
npm run build:helper # the Swift Accessibility helper; needs Xcode Command Line Tools
npm run check
```

`npm ci` installs the workspace dependencies with install scripts turned off (see `.npmrc`). `npm run check` confirms that every upstream tool is mapped, that the tool catalogue is current and that the vendored Spiderman tarballs match their hashes, then builds the TypeScript and runs the tests. Take a copy with `git clone` or a GitHub fork. See [repository policy](docs/repository-policy.md).

### 3. Start Snoop

Run `npm run doctor` for readiness checks and `npm run local` in a private terminal to start the approval host. The [local setup guide](docs/host.md) covers permissions, tokens, connecting an MCP client and creating a first revision.

## Connect an MCP client

**Unified server.** Run `node "$PWD/packages/snoop-mcp/dist/server.js"` over stdio. To share the review host, configure `SNOOP_PORT` and `SNOOP_MCP_TOKEN` with its port and scoped token. Keep the owner token private. With neither variable, stdio launches a host of its own. See the [host guide](docs/host.md) for owner review.

**Standalone servers** run their app tools directly, outside Spiderman approvals. Use the unified server for policy enforcement.

**LMMS.** After `npm ci`, add the LMMS server to Claude Code from the repository root:

```sh
claude mcp add --transport stdio snoop-lmms -- node "$PWD/packages/lmms-mcp/server.mjs"
```

Other MCP clients start the same command, `node <repo>/packages/lmms-mcp/server.mjs`, over stdio. The server lists 175 `lmms_*` tools by default. It reads and writes only its workspace, `~/Music/Snoop/lmms` unless `LMMS_WORKSPACE` says otherwise, and never overwrites a project: every edit writes a new file. Ask it to call `lmms_environment` first. Settings, rules and troubleshooting are in [packages/lmms-mcp/SNOOP.md](packages/lmms-mcp/SNOOP.md).

**GarageBand preview.** After installing dependencies, run `npm run build:helper` and `npm run build`. Point a trusted MCP client at the following command from the repository root.

```sh
node packages/garageband-mcp/dist/snoop/server.js
```

Start with `gb_check_permissions` and `gb_capabilities`. Set `SNOOP_GB_TOOLSETS=core,compose` to limit the list. Window operations need Accessibility access. Screenshots need Screen Recording access and can include other windows. A connected client can edit the current song, send MIDI and drive the UI directly. Use a disposable project. Approval handling in the Snoop host arrives later.

For UI automation, inspect with `gb_ui_find`, then pass the returned `path` and `expect` to a control tool. For mouse actions, use `gb_window_rect` and provide the observed title, width and height as `expect`. If a command reports a stale target or uncertain outcome, inspect the current project before taking another action. A plan holds the UI lock across its steps and stops on failure. Earlier changes remain in place.

The server lists 97 tools by default. See the [guarded app workflows](docs/engineering.md) for editing a piano-roll note, inserting an Audio Unit and checking its output. Seven optional [local model operations](docs/garageband-production.md) require `SNOOP_ENABLE_GB_MODELS=1`. Set `SNOOP_ENABLE_GB_NETWORK=1` to enable two more, including HTTPS downloads. Freesound requests need `FREESOUND_API_KEY`. Try `gb_score_spec_to_midi` or `gb_tab_to_midi` for offline drafts. Review image recognition before playing a tab. For stems, stop the transport and disable Cycle. The server stores the original exports alongside versions fitted to the mix length.

`gb_analyze_audio` measures integrated loudness and estimates intersample peaks. To preview a new master, pass `master: { "title": "Print", "lufs": -14, "peakDb": -1, "dryRun": true }`. The gain is capped by the peak ceiling, so the result can fall short of the loudness target. Check `plan.peakLimited`. A write produces a new 24-bit WAV and measures it again. Analysis uses 48 kHz stereo 16-bit PCM, so the output bit depth does not restore precision from the original source.

**[Music Studio](docs/music-studio.md)** supports approved music generation, auditioning, excerpt selection and importing into a new revision. Each engine needs its own environment and live check.

**Akai and MPC Beats preview.** After the same build, start the Akai server from the repository root.

```sh
node packages/akai-mcp/dist/snoop/server.js
```

Use `akai_midi_ports`, `akai_detect_mpk` and `akai_settings_guide` first. Choose an exact input if more than one device matches. Call `akai_start_recording` with the tempo, play, then call `akai_stop_recording`. The server keeps timed messages as JSON, the original notes as MIDI and a separate quantized MIDI file. The default output directory is `~/Music/Snoop/akai`. Override it with `SNOOP_AKAI_DIR`.

Use `akai_listen_controls` for the Software Control Port. Check DINsrc on the device before sending a note or timed phrase through `akai_send_din`. Supply `confirmUSB: true` and exactly one of `note` or `phrase`. The phrase accepts the same events, tempo and loop options as `akai_play_notes`. Use `akai_midi_panic` to silence open outputs. The server can control real MIDI devices and request a normal quit of MPC Beats. Connect only trusted clients. Set `SNOOP_AKAI_TOOLSETS=core,files` for basic discovery and MIDI file work.

`mpcbeats_export_bundle` creates a new folder with up to eight MIDI parts, up to two aligned stereo WAVs and a manifest. Import the files in MPC Beats at the project start. Selecting specific MIDI parts exports their notes and the timing map. Whole-file transfer preserves the MIDI bytes. The optional Droplets tools contact a running local plug-in at `http://127.0.0.1:9999/mcp` only when called.

## Make your first song

*Planned flow.* This is also the v1.0 release test:

1. Connect the MPK mini IV and choose its **DAW** preset. Open Snoop and run its readiness check: GarageBand, LMMS, MPC Beats, the MPK and the macOS permissions.
2. Ask for a starting point, for example "8 bars at 124 BPM: drums, bass and chords". Snoop shows its plan.
3. Approve. Snoop writes revision `rev-001` as MIDI and opens it in GarageBand as a new project.
4. Play a part on the MPK. Snoop keeps the raw take and a quantized groove, then adds the one you choose in `rev-002`.
5. Ask for per-track audio. Snoop exports each GarageBand track and records it as committed audio.
6. Send the song to LMMS for a mix and stems that add back up to the mix, or export a bundle for MPC Beats.

## Tools and toolsets

The Studio directory covers **395 tools**. The host registers **382 by default** and **13 more** when you enable optional integrations. The 349 application tools below include those 13. The other 46 manage songs, revisions and workflows across apps. The MCP client starts with a smaller view and four separate discovery controls. A registered tool may still need a local app, model or hardware. See [live checks](docs/qualification.md).

| Server | Toolsets | Snoop tools | Covers |
| --- | --- | --- | --- |
| `snoop-garageband-mcp` | 10 | 97 default, 106 with both optional groups | Projects, tracks, mixing, sounds, loops, live playing, offline composition, UI escape hatch |
| `snoop-lmms-mcp` | 14 | 175 default, 179 with both optional groups | Projects, composition, tracks, notes, drums, arrangement, samples, mixing, rendering, review, live session |
| `snoop-akai-mcp` | 11 | 64 | MPK MIDI, inMusic setup, MPC projects, DAW profiles, Studio Instrument Collection and Droplets |
| `snoop-mcp` | Core sets on startup | 336 default app tools, 46 host tools and 4 separate discovery controls | Available app operations, songs, revisions and transfers |

Hundreds of tool schemas crowd a model's context, especially a local model's. So `snoop-mcp` lists a **core** set by default, plus `snoop_list_toolsets`, `snoop_enable_toolset`, `snoop_search_tools` and `snoop_call_tool`. Enabling a toolset adds its tools and notifies the client. Toolsets that use the network, downloaded models or external VST3 workers (`gb.network`, `gb.models`, `lmms.network`, `lmms.vst3`) stay hidden until the owner turns them on. Set `SNOOP_ENABLE_LMMS_VST3=1` only after qualifying a local worker. `snoop-lmms-mcp` already works this way: `SNOOP_ENABLE_LMMS_NETWORK=1` lists its three network tools, and `SNOOP_LMMS_TOOLSETS=core,notes,mixing` lists fewer tools for a small model.

- [`docs/tool-catalogue.md`](docs/tool-catalogue.md) lists the 349 application tools and their upstream mappings. See the [manual](apps/studio/public/Snoop-Manual.pdf) for the additional host tools. It is generated from the contract.
- [`contracts/upstream-tools.json`](contracts/upstream-tools.json) lists all 374 upstream tool names at their pinned commits.
- [`contracts/parity-map.json`](contracts/parity-map.json) maps each to a Snoop tool and toolset.

`npm run check:parity` re-reads the tool names from the upstream code in this repository. A tool added or removed by a subtree pull fails the check until it is mapped, so no upstream tool disappears silently.

## Choose a model

Use the [model setup guide](docs/models.md) for discovery, Keychain credentials, local profiles and tool permissions. After building, try the following without a model.

```sh
npm run chat -- /help
npm run command -- /songs
```

- **Local:** any OpenAI-compatible server on your Mac, such as LM Studio (`http://127.0.0.1:1234/v1`), Ollama (`http://127.0.0.1:11434/v1`) or llama.cpp.
- **API:** OpenAI, OpenRouter, any OpenAI-compatible endpoint, or the Anthropic Messages API. Keys are stored in the macOS keychain.
- **None** — use the model-free commands or your existing MCP client.

When you add a model, Snoop checks a synthetic tool call and its result. Unreliable models stay in chat-only mode. Use `npm run chat` for a conversation and `npm run models -- list` to inspect your profiles. Remote profiles receive compact receipt metadata by default.

## Approvals, local storage and keys

The [local host](docs/host.md) provides the approval API. Snoop.app uses that API to show the proposed input and request a one-time approval or rejection.

- **Approvals.** Unified app and song calls go through Spiderman. Reads and drafts run automatically. Writes need owner approval or an exact, bounded policy. Destructive actions always require individual approval. MCP cannot approve requests or manage policies.
- **Uncertain outcomes.** When a GarageBand UI action cannot be confirmed, the action is marked `unknown_outcome` and inspected, never retried blindly. Long renders and exports run as start and status pairs.
- **Songs.** `~/Music/Snoop/<song>/rev-NNN/` holds each revision with a manifest. The manifest marks every part as editable MIDI, committed audio or missing.
- **Keys and tokens.** The macOS Keychain holds the host vault key. The local HTTP API uses separate per-launch credentials for the owner and MCP clients.

## Set up the MPK mini IV

See the [routing, button mapping and hardware checks](docs/mpk-mini-iv.md).

*These setup steps come from Akai's MPK mini IV user guide and GarageBand guide.*

1. Choose **Get my MPK ready** in Studio. Review the [inMusic and MPC 3 Beats setup](docs/mpk-mini-iv.md). The owner handles account access, registration, installation and any firmware change.
2. For GarageBand, install Akai's MPK mini IV control script from <https://inmusic.to/mini4begin>. Then open **GarageBand › Settings › Audio/MIDI**, choose **Akai Professional MPK mini IV** as the MIDI controller and accept **Auto Assign**.
3. Choose the **DAW** preset on the keyboard when GarageBand is in control. Knob modes cover Smart Controls, volume and pan, sends, EQ, navigation and user mappings. Pad modes are Drum (chromatic from C1), Track Record and Solo/Mute.
4. To send Snoop's output to external gear, set **DINsrc** to **USB** in the keyboard's global settings.

The keyboard shows up as five USB MIDI ports:

| Port | Carries | Snoop's use |
| --- | --- | --- |
| MPK Mini IV MIDI Port | Keys, pads, wheels, knobs, sustain | Capturing takes |
| DAW Port | DAW control script traffic | Left to GarageBand |
| Plugin Port | Plugin preset traffic | Not used |
| Software Control Port | Generic mapped controls and transport | Monitor or submit a mapped action in the host |
| Din Port | 5-pin DIN output; its source is set by DINsrc | Playing to external gear |

Port names are as printed in Akai's guide. The names reported by CoreMIDI still need confirmation on a physical unit. Settings such as MIDI channel, pad channel, octave, transpose, tempo, aftertouch and velocity curve can only be changed on the keyboard.

## Desktop app

Open **Manual** in Studio’s left sidebar for the offline [Snoop user manual](apps/studio/public/Snoop-Manual.pdf). Use the clickable prompt finder or search by tool name, MIDI note or term. The Mac app opens Preview and a browser build downloads the same file.

Run `npm run manual:check` to check the bundled PDF against the current tool registry and guide content. To update it, install the Playwright Chromium browser used for Studio tests, run `npm run manual:build` and commit the PDF with `scripts/manual/manual.json`. The build reads default and opt-in tool definitions in temporary host profiles. It never calls an instrument, audio engine or model.

Follow [Install on macOS](#install-on-macos) to build and check the desktop preview. You can also open `apps/desktop/src-tauri/target/release/bundle/macos/Snoop.app` directly after the check. The app launches its own host with bundled Node, CoreMIDI support, Keychain integration and Swift helpers.

1. Choose **Create a beat** for an eight-bar song or start with empty bars. Under **Songs**, inspect the notes and files, save a change as a new revision, or prepare an export or transfer.
2. To connect a keyboard, choose **Record MIDI**, select the latest revision and choose an input. Review the command before sending. **Check devices** shows app and port status and guides GarageBand permission setup.
3. Open **Tools** to browse by task or app. Press **⌘ F** to search, or select the star beside a tool to keep it in **Saved**. Choose a tool, check its settings and select **Run tool** or **Continue**. For an editable Studio command, open **Technical details → Insert command**. This replaces the current draft and waits for you to send it.
4. In **Model settings**, select an endpoint, discover or enter a model ID and test a profile. Chat sends your message and any selected song reference to the active endpoint. See [model privacy and credentials](docs/models.md).
5. Review the exact action in **Activity**. Check its destination and input before choosing **Approve once** or **Reject**. Wait for a completed receipt. An unknown outcome calls for checking the destination before any retry.

For development, `npm run desktop:dev` starts the native shell and Vite. Test the shell with `npm run desktop:test`. After the initial build, install the Playwright Chromium runtime with `npx playwright install chromium` and run `npm run studio:test`. See [qualification](docs/qualification.md#phase-8-desktop) for the scope of each check.

## Development and testing

The [Redline source](landing/redline) includes the Studio tour and the audio and MIDI comparison on the [Snoop website](https://www.splitin.net/engineering/snoop). SplitIn serves the public page. The interactive console lets you seek through one loop and compare the original audio with editable notes. The Studio tour advances every 3.5 seconds. The Mac buttons check the latest stable GitHub release for its matching Apple silicon DMG. If it is unavailable, the page shows release information or a retry link. Run the Vite preview server below for the download route.

From the repository root, run `npm ci` and `npm run landing:preview`, then open [the local preview](http://127.0.0.1:4188/engineering/snoop). To run the browser checks, stop the preview, install Chromium with `npx playwright install chromium` and run `npm run landing:test`.

What runs today:

```sh
npm ci
npm run build:helper       # compile and ad hoc sign snoop-ax, gb-helper, gm-render and tab-ocr
npm run check              # parity, catalogue, vendored Spiderman, build, tests
npm run build              # TypeScript project build (tsc -b), also the type check
npm run check:parity       # upstream tools vs. contracts/
npm run generate:catalogue # rewrite docs/tool-catalogue.md after editing contracts/parity-map.json
npm test                   # build, then node:test suites in tests/, each package's test/ and the LMMS server
npm test -w @snoop/lmms-mcp # the LMMS server alone, about 4 minutes
npm run qualify:models     # local HTTP fixtures for both model protocols
npm run qualify:host       # host, transfer checksums, MPC bundle and real LMMS renders
npm run qualify:lmms       # the LMMS server against the real LMMS app (see below)
npm run qualify:garageband # readiness and offline MIDI draft
npm run qualify:akai       # controller ports and Audio Units
npm run qualify:controls   # virtual MIDI through reviewed Play and Stop proposals
npm run qualify:mpcbeats   # bundle and app preflight
npm run qualify:preflight  # Phase 9 hardware and software availability
npm run qualify:drills     # six fault scenarios, including native render interruption
npm run qualify:rehearsal  # virtual MIDI and fixture clients with real LMMS
npm run release:gate       # requires three live proofs and dated owner review
```

Use [supervised app checks and MPC Beats setup](docs/engineering.md#supervised-checks) for a disposable native session. See [local integrations](docs/verification.md#local-integrations) for repeated audio comparisons, Keychain checks and MCP Inspector. The optional [on-device model](docs/verification.md#on-device-inference) uses Apple Intelligence on a compatible Mac. See [qualification](docs/qualification.md) before adding `-- --live`. The three preflights for GarageBand, Akai and MPC Beats use exit code 2 for missing prerequisites or pending live checks.

On macOS the tests also use real system services:

- **CoreMIDI.** A loopback test creates a virtual port and captures from it. Set `SNOOP_SKIP_LIVE_MIDI=1` where CoreMIDI is unavailable.
- **Accessibility.** The Accessibility test reads Finder's menus when the app running the tests has the Accessibility permission. Without it, the test checks that the helper refuses cleanly.

### Shared libraries

The MCP servers share three libraries.

- **`@snoop/song`.** The song schema: a tempo map, meters, keys, PPQ, MIDI parts with integer ticks, and audio parts with hashes. It also converts between ticks, seconds and bars, and keeps revision folders.
  - A revision is written to a hidden folder, then renamed to the next free `rev-NNN` in one step. Its files are made read-only, and its manifest marks each part as editable MIDI, committed audio or missing.
  - `verifyRevision` re-hashes everything.
  - An original 8-bar demo at 124 BPM is included for tests.
- **`@snoop/midi`.** Standard MIDI files in both directions, with tempo, meter, key, track names, channels and programs. It also handles quantizing, live CoreMIDI ports, the virtual `Snoop` port, timed playback, and capture.
  - Capture keeps the raw timed take; quantizing is a separate step.
  - Every stop, abort or close ends with a panic: note-offs for held notes, then sustain off, all sound off, all notes off and pitch-bend centre on all 16 channels.
- **`@snoop/ax`.** A generic macOS Accessibility layer over one prebuilt Swift helper: snapshots of an app's accessibility tree, press, set value, actions, menu maps and menu clicks, windows, mouse, keys, screenshots, launch, quit and app versions.
  - Every action can carry the role and names the caller saw, and the helper refuses with `stale` if the element has changed.
  - A timed-out action is reported as uncertain rather than assumed done.
  - AppleScript and JXA take inputs only through `argv`.

### LMMS server

`snoop-lmms-mcp` (`packages/lmms-mcp`) works today. It is Sarutobi's server moved to MCP SDK v2, with ZipseLu's tools ported onto the same XML engine.

- **Saved projects.** Each file edit reads one project and writes a new one. `lmms_undo` goes back by copying the earlier file to a new name, checked against an edit history with SHA-256 hashes.
- **Reads LMMS 1.3 files.** The engine edits the LMMS 1.2 layout. A 1.3 project is converted on load and written back as 1.3, so LMMS opens it as its own.
- **Renders safely.** Every render passes LMMS a new `-o` path. Stems add back up to the mix.
- **Network tools are off by default.** The optional live tools use a local Unix socket.
- **Live LMMS editing.** All 13 `lmms_live_*` tools work with the [macOS plugin](bridges/lmms-bridge/README.md) on arm64 LMMS 1.3.0-alpha.2. Build locally with `npm run build:bridge` and test a disposable session with `npm run qualify:bridge`. Changes stay in the open window until you save. Binary distribution awaits legal review. Without approval, v1 will ship saved-project editing and `lmms_open_in_lmms` only for LMMS.

Details are in [packages/lmms-mcp/SNOOP.md](packages/lmms-mcp/SNOOP.md). `npm run qualify:lmms` runs it against the real LMMS app; the latest results are in [docs/qualification.md](docs/qualification.md).

**Spiderman** is vendored as npm tarballs built from one pinned commit. To rebuild them, or to confirm that a rebuild gives identical hashes:

```sh
npm run pack:spiderman              # clone at the pinned SHA, build, pack, copy, rewrite SHA256SUMS
npm run pack:spiderman -- --check   # rebuild and compare with the committed SHA256SUMS
```

The rebuild clones into `vendor/spiderman/.build` (ignored by git) and takes several minutes. CI runs the same comparison whenever `vendor/spiderman` or the script changes.

**Upstream code** under `packages/` comes in two forms. `packages/garageband-mcp` and `packages/lmms-mcp` are git subtrees with full history. `packages/*/derived/*` are copied reference files, each starting with a header that names its source. `packages/lmms-mcp` became an npm workspace in Phase 2; `packages/garageband-mcp` joined in Phase 3. `packages/akai-mcp` joined in Phase 4. Before a package becomes a workspace, it goes through the checklist in [the security review](docs/security-review.md). Subtree pull commands are in [repository policy](docs/repository-policy.md).

## Verification and release status

See the [latest local checks](docs/qualification.md#december-24-integrated-preview) for the integrated source and desktop package. The earlier phase results below describe their respective builds.

| Phase | Scope | State |
| --- | --- | --- |
| 0 | Repository, upstream imports, tool contract and parity check, vendored Spiderman, security review, docs, CI | **Done** (2026-12-15) |
| 1 | `@snoop/song`, `@snoop/midi`, `@snoop/ax` shared libraries, TypeScript build, Swift helper | **Done** (2026-12-15) |
| 2 | `snoop-lmms-mcp`: Sarutobi's server on MCP SDK v2, ZipseLu's tools ported, 1.3 dialect bridge, undo, qualification on real LMMS | **Done** (2026-12-18) |
| 3 | `snoop-garageband-mcp` | Implemented locally. Live project and export checks need Accessibility. |
| 4 | `snoop-akai-mcp`: MPK mini IV and MPC Beats | Implemented locally. USB endpoints observed. Physical performance, DIN, mappings and live app checks pending. |
| 5 | `snoop-host` and the comprehensive `snoop-mcp` | Implemented locally. [Host qualification](docs/qualification.md#phase-5-local-host) passed on LMMS. Hardware and live UI checks remain open. |
| 6 | `@snoop/models`, terminal chat and model-free commands | Implemented locally. [Local protocol checks](docs/qualification.md#phase-6-models), [on-device inference and Keychain persistence](docs/qualification.md#december-19-audit-follow-up) passed. Remote model calls and live sessions remain open. |
| 7 | LMMS live bridge (GPL) | Implemented locally. [13/13 live tools passed](docs/qualification.md#phase-7-lmms-live-bridge) with dummy audio and MIDI. Binary distribution pending legal review. |
| 8 | Snoop.app | Implemented locally. See [desktop checks and permission gates](docs/qualification.md#phase-8-desktop). |
| 9 | Qualification on real apps and hardware for `v1.0.0` | [Gate implemented](docs/release.md). [Six drills passed](docs/qualification.md#december-19-audit-follow-up). Three live proofs and owner review pending. |
| 10–13 | [Akai software and controller setup](docs/music-studio.md) | Guided setup, mapping and measurement paths are available. Installed software and physical controller acceptance are pending. |
| 14–16 | Preset recommendations, DAW profiles and switching | Local tests cover ranking, recall and measurement rules. Hardware compatibility requires per-application evidence. |
| 17–20 | [Music Studio](docs/music-studio.md) and provider clients | Queue, approvals, comparison, selection and usage tracking are available. Live services and approved DAW placement remain open. |

| Evidence | Details |
| --- | --- |
| Phase 0 checks | `npm run check`: 342 upstream tools mapped to 287 Snoop tools, catalogue current, 5 Spiderman tarballs verified, 7 tests passing. Phase 2 found 24 more upstream tools (366 and 310 at the time) |
| Phase 1 checks | 49 tests on macOS 27.2.1 (Apple Silicon), including a CoreMIDI loopback through a virtual port, an AppleScript argv injection test and the built helper answering. Live Accessibility actions are not yet exercised: the build Mac's test runner has no Accessibility permission. |
| Phase 2 checks | `npm run qualify:lmms` on LMMS 1.3.0-alpha.2, macOS 27.2.1: 6 of 6 pass. That covers an original 8-bar song, the mix at exact length, stems summing to the mix (−75.8 dB residual), every existing file unchanged, a 1.3 round trip matching the 1.2 render, and `-o` enforced. `npm run check`: root suites 50 of 50; the LMMS package 479 tests, 474 pass, 5 skip (Fathom Atelier ×3, the Decent Sampler demo, OGG without libvorbis). On CI, without LMMS, 470 pass and 9 skip. [Details](docs/qualification.md) |
| Reproducible Spiderman build | Two clean builds at `e1aba2b728db` produced identical tarball hashes |
| Imported code | [Security review](docs/security-review.md), 2026-12-15 |
| Design | [Architecture](docs/architecture.md) and [approved build plan](docs/approved-plan.md) |

See [verification](docs/verification.md) and the [release procedure](docs/release.md). `v1.0.0` requires Phase 9 to pass through in-app chat with a local model, in-app chat with an API model, and Claude Code over MCP. Failure drills must also pass, and the dated evidence goes in `docs/qualification.md`.

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| `parity: the code registers "…", which is not in upstream-tools.json` | An upstream pull added a tool. Add it to `contracts/upstream-tools.json`, map it in `contracts/parity-map.json`, then run `npm run generate:catalogue`. |
| `parity: "…" is in upstream-tools.json but the code no longer registers it` | An upstream pull removed or renamed a tool. Update both contract files; keep the Snoop tool if other sources still map to it. |
| `docs/tool-catalogue.md is stale` | Run `npm run generate:catalogue` and commit the result. |
| `vendor/spiderman: … does not match SHA256SUMS` | A tarball changed. Run `npm run pack:spiderman -- --check` to compare a clean rebuild. If the pinned commit moved on purpose, run `npm run pack:spiderman` and review the diff. |
| `Spiderman needs Node 24.13 or later 24.x` | Switch to the version in `.nvmrc`. |
| `The Accessibility helper is missing at …` | Run `npm run build:helper` (needs Xcode Command Line Tools). Snoop never compiles it at run time. |
| `macOS has not allowed Accessibility for the app running Snoop` | Turn on Accessibility for that app in System Settings › Privacy & Security › Accessibility. During development that app is your terminal or editor. |
| The CoreMIDI loopback test fails on a machine without CoreMIDI | Set `SNOOP_SKIP_LIVE_MIDI=1`. |
| `LMMS was not found at …` | Install LMMS 1.3.0-alpha.2 in `/Applications`, or set `LMMS_EXECUTABLE`. Tests that need LMMS skip without it. |
| `OGG output needs ffmpeg with the libvorbis encoder` | Some ffmpeg builds, recent Homebrew ones among them, leave libvorbis out. Install one that has it and set `LMMS_FFMPEG`, or render WAV. |
| The LMMS server takes several seconds to start | Normal the first time on a cold or external disk; later starts are quicker. |
| `output must be a new file name` | Snoop never replaces the project an edit reads. Give a new `output`. |

## Repository layout

```text
apps/studio/               React studio, chat, tools, approvals, songs and Playwright scenarios
apps/desktop/              Tauri app, permission checks, sidecar and DMG configuration
packages/song/             @snoop/song: song schema, time conversion, revisions and manifests
packages/midi/             @snoop/midi: MIDI files, quantize, live ports, playback, capture
packages/ax/               @snoop/ax: Accessibility API and the Swift helper source (native/)
packages/garageband-mcp/   yuta-ron/garageband-mcp (subtree) + derived/{visualfart,svedki,extao15}
packages/lmms-mcp/         snoop-lmms-mcp: SarutobiSasuke8/lmms-mcp (subtree), snoop/ (ported ZipseLu tools, dialect, undo), derived/zipselu
packages/akai-mcp/         snoop-akai-mcp, templates and derived/{jeffwoods,droplets}
packages/models/           Model protocols, probes, profiles, bounded tool calls and slash commands
packages/host/             Snoop providers, SQLite, encrypted vault, jobs, local API and CLI
packages/snoop-mcp/        Unified stdio server and tool discovery
bridges/lmms-bridge/       Optional GPL-2.0-or-later LMMS tool plugin for macOS arm64
contracts/                 upstream-tools.json (374 tools), parity-map.json and host-api.json
vendor/spiderman/          Spiderman tarballs at a pinned commit, with SHA256SUMS
scripts/                   check-parity, generate-catalogue, pack-spiderman, build-helper, qualification scripts
tests/                     node:test suites for the scripts and repository policy
docs/                      Architecture, approved plan, security review, tool catalogue, repository policy, qualification
.github/workflows/         CI on macOS arm64
```

The [architecture](docs/architecture.md) covers the Studio and desktop connection.

## Upstream projects and licences

| Project | Commit | Used for |
| --- | --- | --- |
| [yuta-ron/garageband-mcp](https://github.com/yuta-ron/garageband-mcp) | `3f2e8c80dee0` | GarageBand base (subtree) |
| [SarutobiSasuke8/lmms-mcp](https://github.com/SarutobiSasuke8/lmms-mcp) | `d79c64647371` | LMMS base (subtree) |
| [visualfart/garageband-mcp](https://github.com/visualfart/garageband-mcp) | `832e59fbf773` | GarageBand tool ports |
| [svedki/gb-mcp](https://github.com/svedki/gb-mcp) | `72acd9ed1059` | GarageBand inventory, analysis, scores, project files, draft rendering and local model protocols |
| [extao15/garageband-llm-bridge](https://github.com/extao15/garageband-llm-bridge) | `f3d12e8b2488` | GarageBand menu and UI engine, scores and tabs |
| [ZipseLu/lmms-mcp](https://github.com/ZipseLu/lmms-mcp) | `7ebc3f48eae5` | LMMS track, note and mixer tools |
| [jeffwoods/mpc-mcp](https://github.com/jeffwoods/mpc-mcp) | `f8fbd5941288` | MIDI I/O, capture, MPC files and programs |
| [simply-audio/droplets](https://github.com/simply-audio/droplets) | `e2cb7ebebab8` | Droplets live-play toolset |
| [splitintech/spiderman](https://github.com/splitintech/spiderman) | `e1aba2b728db` | Engine, policies, receipts, store and vault |

The projects in the table are MIT-licensed. The [Jx9x port](bridges/lmms-bridge/README.md) lives under its own [GPL-2.0-or-later licence](bridges/lmms-bridge/LICENSE). See the [third-party notices](THIRD_PARTY_NOTICES.md).

## License and contributions

Snoop's core uses the **[MIT License](LICENSE)**. The optional LMMS plugin uses [GPL-2.0-or-later](bridges/lmms-bridge/LICENSE). Imported code keeps its upstream copyright and licence; see [third-party notices](THIRD_PARTY_NOTICES.md). GarageBand, LMMS, MPC Beats and the MPK mini IV belong to their owners. Snoop is not affiliated with Apple, the LMMS project or inMusic.

Please read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting changes. Keep credentials, songs, recordings, model weights and local databases out of commits.
