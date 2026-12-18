# Snoop · Music Studio

**Talk to your studio. GarageBand, LMMS, MPC Beats and the Akai MPK mini IV, from one chat or any MCP client.**

Snoop is an MIT-licensed Mac app with an MCP backend. It drives **GarageBand**, **LMMS** and **MPC Beats**, and captures and plays through an **Akai MPK mini IV**. Use its built-in chat with any model, local or API, or connect Claude Code, LM Studio or another MCP client to the same tools. It is built from community MCP servers, imported with their history and credited, and on [Spiderman](https://github.com/splitintech/spiderman) for durable actions, risk levels and approvals.

**Current status: engineering preview, Phases 0 to 2 of 9 done.** This repository holds the imported upstream code, the tool contract that maps all 366 upstream tools, the vendored Spiderman packages, a security review, the shared song, MIDI and Accessibility libraries, and **the LMMS MCP server, which works today**. The GarageBand and Akai servers, the comprehensive server and the app do not run yet. Each section below says whether it works today or is planned. See [build status](#verification-and-release-status).

[Build status](#verification-and-release-status) · [Tools](#tools-and-toolsets) · [MPK mini IV](#set-up-the-mpk-mini-iv) · [Development](#development-and-testing) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)

## What you will be able to do

This is the v1.0 target. Of this list, only the LMMS work runs today, through `snoop-lmms-mcp`. There is one release, and it ships when all of it passes together.

- **Make and change songs by chat.** Ask for parts, sounds, tempo, key or structure. Snoop shows its plan, applies it to a copy, and reports what changed.
- **Drive GarageBand.** Open Snoop's MIDI as a new project, set tempo, key and time signature, choose sounds, mix, add Apple Loops, and export the song or per-track stems. Anything else on screen is reachable through menu and accessibility tools.
- **Drive LMMS.** Write and edit `.mmp` projects: patterns, drums, arrangement, mixer, effects and automation. Render a mix and stems that add back up to the mix. *Works today.*
- **Play and capture with an MPK mini IV.** Record a take and keep both the raw timing and a separate quantized groove. The MPK's transport buttons can drive Snoop. Send Snoop's parts back out through the keyboard's DIN port.
- **Move songs between apps.** Send Snoop's MIDI and audio to GarageBand, LMMS or MPC Beats, and collect GarageBand's audio back with a manifest.
- **Keep every original.** Each change is a new revision in `~/Music/Snoop/<song>/rev-NNN/`. Nothing overwrites the file you started from.
- **Approve before anything changes.** Every tool has a risk level (read, draft, write or destructive). Approvals happen in Snoop.app, never through an MCP tool.
- **Use any model.** Built-in chat works with OpenAI-compatible endpoints (LM Studio, Ollama, llama.cpp, OpenAI, OpenRouter) and the Anthropic Messages API, or skip it and use any MCP client.

## Limits

These come from the apps and the hardware, and will still apply in v1.0:

- **GarageBand** has no real AppleScript dictionary. Snoop controls it through macOS Accessibility, so it needs that permission and an English interface. GarageBand cannot export MIDI, and notes inside an existing region are out of reach, so Snoop keeps the MIDI it wrote as the source of truth. Opening a `.mid` always creates a new project and ignores volume (CC7) and pan (CC10).
- **LMMS 1.3.0-alpha.2** is the tested version. Projects it saves may not open in LMMS 1.2. Without `-o`, its `render` command writes `<project>.wav` beside the project and replaces any file already there (its help says it overwrites the input); Snoop always renders to a new path. Live editing of the project open in LMMS needs the GPL bridge (Phase 7); without it, Snoop edits files and reopens them.
- **MPC Beats** allows at most 8 MIDI and 2 audio tracks. How far its interface can be automated is unknown until measured.
- **MPK mini IV** settings and Program Edit are changed on the hardware only; Akai ships no editor app and documents no SysEx. Snoop tells you what to set and checks the messages it receives.
- **Intel apps.** macOS 27 is the last macOS that runs Intel apps through Rosetta. Snoop is built for Apple Silicon and does not use Rosetta.

## Run locally

### 1. Install prerequisites

| Tool | Version | Needed for |
| --- | --- | --- |
| Node.js and npm | **24.13.0**, recorded in `.nvmrc` | Everything, including today's checks |
| Git | Any recent version | Clone, subtree pulls, rebuilding Spiderman |
| macOS on Apple Silicon | **macOS 27** | The app and the MCP servers |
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

Not available yet. `snoop doctor`, permission onboarding and `snoop local` arrive in Phase 5. The commands go here once they work.

## Connect an MCP client

**LMMS works today.** After `npm ci`, add the LMMS server to Claude Code from the repository root:

```sh
claude mcp add --transport stdio snoop-lmms -- node "$PWD/packages/lmms-mcp/server.mjs"
```

Other MCP clients start the same command, `node <repo>/packages/lmms-mcp/server.mjs`, over stdio. The server lists 176 `lmms_*` tools. It reads and writes only its workspace, `~/Music/Snoop/lmms` unless `LMMS_WORKSPACE` says otherwise, and never overwrites a project: every edit writes a new file. Ask it to call `lmms_environment` first. Settings, rules and troubleshooting are in [packages/lmms-mcp/SNOOP.md](packages/lmms-mcp/SNOOP.md).

*Planned, Phase 5:* `snoop-mcp` with every tool and Snoop's cross-app tools, and `snoop-garageband-mcp` and `snoop-akai-mcp` for one app each. LM Studio connects through its `mcp.json` the same way.

## Make your first song

*Planned flow.* This is also the v1.0 release test:

1. Connect the MPK mini IV and choose its **DAW** preset. Open Snoop and run its readiness check: GarageBand, LMMS, MPC Beats, the MPK and the macOS permissions.
2. Ask for a starting point, for example "8 bars at 124 BPM: drums, bass and chords". Snoop shows its plan.
3. Approve. Snoop writes revision `rev-001` as MIDI and opens it in GarageBand as a new project.
4. Play a part on the MPK. Snoop keeps the raw take and a quantized groove, then adds the one you choose in `rev-002`.
5. Ask for per-track audio. Snoop exports each GarageBand track and records it as committed audio.
6. Send the song to LMMS for a mix and stems that add back up to the mix, or export a bundle for MPC Beats.

## Tools and toolsets

*The LMMS tools work today; the rest are a contract.* Eight community MCP projects register **366 tools** in total. Snoop maps every one to a Snoop tool, merging duplicates, which gives **310 Snoop tools in 29 toolsets**. **166 are implemented:** every LMMS tool except the 13 live tools, which wait for the Phase 7 bridge.

| Server | Toolsets | Snoop tools | Covers |
| --- | --- | --- | --- |
| `snoop-garageband-mcp` | 10 | 98 | Projects, tracks, mixing, sounds, loops, live playing, offline composition, UI escape hatch |
| `snoop-lmms-mcp` | 13 | 179 (166 work today) | Projects, composition, tracks, notes, drums, arrangement, samples, mixing, rendering, review, live session |
| `snoop-akai-mcp` | 6 | 33 | MIDI ports, capture, output, MIDI files, MPC programs, the Droplets plugin |
| `snoop-mcp` | all 29 | 310, plus `snoop_*` | Everything above, plus songs, revisions and transfers between apps |

Hundreds of tool schemas crowd a model's context, especially a local model's. So `snoop-mcp` lists a **core** set by default, plus `snoop_list_toolsets`, `snoop_enable_toolset`, `snoop_search_tools` and `snoop_call_tool`. Enabling a toolset adds its tools and notifies the client. Toolsets that use the network or downloaded models (`gb.network`, `gb.models`, `lmms.network`) stay hidden until the owner turns them on. `snoop-lmms-mcp` already works this way: `SNOOP_ENABLE_LMMS_NETWORK=1` lists its three network tools, and `SNOOP_LMMS_TOOLSETS=core,notes,mixing` lists fewer tools for a small model.

- [`docs/tool-catalogue.md`](docs/tool-catalogue.md) lists every Snoop tool and the upstream tools behind it. It is generated from the contract.
- [`contracts/upstream-tools.json`](contracts/upstream-tools.json) lists all 366 upstream tool names at their pinned commits.
- [`contracts/parity-map.json`](contracts/parity-map.json) maps each to a Snoop tool and toolset.

`npm run check:parity` re-reads the tool names from the upstream code in this repository. A tool added or removed by a subtree pull fails the check until it is mapped, so no upstream tool disappears silently.

## Choose a model

*Planned, Phase 6.*

- **Local:** any OpenAI-compatible server on your Mac, such as LM Studio (`http://127.0.0.1:1234/v1`), Ollama (`http://127.0.0.1:11434/v1`) or llama.cpp.
- **API:** OpenAI, OpenRouter, any OpenAI-compatible endpoint, or the Anthropic Messages API. Keys are stored in the macOS keychain.
- **None:** use Claude Code or another MCP client instead of the built-in chat.

When you add a model, Snoop tests whether it calls tools reliably. A model that fails can still chat and explain, but cannot start actions. Slash commands cover repeatable operations without a model.

## Approvals, local storage and keys

*Planned design, Phases 5 and 8.*

- **Approvals.** Each tool call goes through Spiderman's engine with a risk level: read, draft, write or destructive. Standing policies decide which levels run without asking; destructive actions always ask. Approval happens in Snoop.app and is never an MCP tool, so a model cannot approve its own action.
- **Uncertain outcomes.** When a GarageBand UI action cannot be confirmed, the action is marked `unknown_outcome` and inspected, never retried blindly. Long renders and exports run as start and status pairs.
- **Songs.** `~/Music/Snoop/<song>/rev-NNN/` holds each revision with a manifest. The manifest marks every part as editable MIDI, committed audio or missing.
- **Keys and tokens.** API keys and credentials live in the macOS keychain. The app talks to the local host over loopback with a per-launch token.

## Set up the MPK mini IV

*Works today; these steps come from Akai's MPK mini IV user guide and GarageBand guide.*

1. Update the firmware with Akai's updater (version 1.43 at the time of writing). inMusic Software Center 1.12 or later supports macOS 27 and installs MPC Beats.
2. For GarageBand, install Akai's MPK mini IV control script from <https://inmusic.to/mini4begin>. Then open **GarageBand › Settings › Audio/MIDI**, choose **Akai Professional MPK mini IV** as the MIDI controller and accept **Auto Assign**.
3. Choose the **DAW** preset on the keyboard when GarageBand is in control. Knob modes cover Smart Controls, volume and pan, sends, EQ, navigation and user mappings. Pad modes are Drum (chromatic from C1), Track Record and Solo/Mute.
4. To send Snoop's output to external gear, set **DINsrc** to **USB** in the keyboard's global settings.

The keyboard shows up as five USB MIDI ports:

| Port | Carries | Snoop's use |
| --- | --- | --- |
| MPK Mini IV MIDI Port | Keys, pads, wheels, knobs, sustain | Capturing takes |
| DAW Port | DAW control script traffic | Left to GarageBand |
| Plugin Port | Plugin preset traffic | Not used |
| Software Control Port | Generic mapped controls and transport | MPK transport drives Snoop |
| Din Port | 5-pin DIN output; its source is set by DINsrc | Playing to external gear |

Port names are as printed in Akai's guide. Phase 4 confirms the exact CoreMIDI names on a connected unit. Settings such as MIDI channel, pad channel, octave, transpose, tempo, aftertouch and velocity curve can only be changed on the keyboard.

## Desktop app

*Planned, Phase 8.* Snoop.app is a Tauri 2 shell that follows Ozzy's desktop pattern:

- It runs the Snoop host as a sidecar: stock Node 24 with prebuilt native MIDI modules and a signed Swift accessibility helper.
- It stores keys in the keychain and guides you through the Accessibility and Automation permissions.
- It ships as a `.dmg`.

## Development and testing

What runs today:

```sh
npm ci
npm run build:helper       # compile and ad hoc sign packages/ax/bin/snoop-ax
npm run check              # parity, catalogue, vendored Spiderman, build, tests
npm run build              # TypeScript project build (tsc -b), also the type check
npm run check:parity       # upstream tools vs. contracts/
npm run generate:catalogue # rewrite docs/tool-catalogue.md after editing contracts/parity-map.json
npm test                   # build, then node:test suites in tests/, each package's test/ and the LMMS server
npm test -w @snoop/lmms-mcp # the LMMS server alone, about 4 minutes
npm run qualify:lmms       # the LMMS server against the real LMMS app (see below)
```

On macOS the tests also use real system services:

- **CoreMIDI.** A loopback test creates a virtual port and captures from it. Set `SNOOP_SKIP_LIVE_MIDI=1` where CoreMIDI is unavailable.
- **Accessibility.** The Accessibility test reads Finder's menus when the app running the tests has the Accessibility permission. Without it, the test checks that the helper refuses cleanly.

### Shared libraries

These three packages work today. The MCP servers in later phases are built on them.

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

- **Never overwrites.** Every edit reads one project and writes a new one. `lmms_undo` goes back by copying the earlier file to a new name, checked against an edit history with SHA-256 hashes.
- **Reads LMMS 1.3 files.** The engine edits the LMMS 1.2 layout. A 1.3 project is converted on load and written back as 1.3, so LMMS opens it as its own.
- **Renders safely.** Every render passes LMMS a new `-o` path. Stems add back up to the mix.
- **Network tools are off by default.** The live tools report that the Phase 7 bridge is needed.

Details are in [packages/lmms-mcp/SNOOP.md](packages/lmms-mcp/SNOOP.md). `npm run qualify:lmms` runs it against the real LMMS app; the latest results are in [docs/qualification.md](docs/qualification.md).

**Spiderman** is vendored as npm tarballs built from one pinned commit. To rebuild them, or to confirm that a rebuild gives identical hashes:

```sh
npm run pack:spiderman              # clone at the pinned SHA, build, pack, copy, rewrite SHA256SUMS
npm run pack:spiderman -- --check   # rebuild and compare with the committed SHA256SUMS
```

The rebuild clones into `vendor/spiderman/.build` (ignored by git) and takes several minutes. CI runs the same comparison whenever `vendor/spiderman` or the script changes.

**Upstream code** under `packages/` comes in two forms. `packages/garageband-mcp` and `packages/lmms-mcp` are git subtrees with full history. `packages/*/derived/*` are copied reference files, each starting with a header that names its source. `packages/lmms-mcp` became an npm workspace in Phase 2; `packages/garageband-mcp` and `packages/akai-mcp` are not installed yet. Before a package becomes a workspace, it goes through the checklist in [the security review](docs/security-review.md). Subtree pull commands are in [repository policy](docs/repository-policy.md).

## Verification and release status

| Phase | Scope | State |
| --- | --- | --- |
| 0 | Repository, upstream imports, tool contract and parity check, vendored Spiderman, security review, docs, CI | **Done** (2026-12-15) |
| 1 | `@snoop/song`, `@snoop/midi`, `@snoop/ax` shared libraries, TypeScript build, Swift helper | **Done** (2026-12-15) |
| 2 | `snoop-lmms-mcp`: Sarutobi's server on MCP SDK v2, ZipseLu's tools ported, 1.3 dialect bridge, undo, qualification on real LMMS | **Done** (2026-12-18) |
| 3 | `snoop-garageband-mcp` | Not started |
| 4 | `snoop-akai-mcp`: MPK mini IV and MPC Beats | Not started |
| 5 | `snoop-host` and the comprehensive `snoop-mcp` | Not started |
| 6 | `@snoop/models`: any model, local or API | Not started |
| 7 | LMMS live bridge (GPL) | Not started |
| 8 | Snoop.app | Not started |
| 9 | Qualification on real apps and hardware; `v1.0.0` | Not started |

| Evidence | Details |
| --- | --- |
| Phase 0 checks | `npm run check`: 342 upstream tools mapped to 287 Snoop tools, catalogue current, 5 Spiderman tarballs verified, 7 tests passing. Phase 2 found 24 more upstream tools (366 and 310 now) |
| Phase 1 checks | 49 tests on macOS 27.2.1 (Apple Silicon), including a CoreMIDI loopback through a virtual port, an AppleScript argv injection test and the built helper answering. Live Accessibility actions are not yet exercised: the build Mac's test runner has no Accessibility permission. |
| Phase 2 checks | `npm run qualify:lmms` on LMMS 1.3.0-alpha.2, macOS 27.2.1: 6 of 6 pass. That covers an original 8-bar song, the mix at exact length, stems summing to the mix (−75.8 dB residual), every existing file unchanged, a 1.3 round trip matching the 1.2 render, and `-o` enforced. `npm run check`: root suites 50 of 50; the LMMS package 479 tests, 474 pass, 5 skip (Fathom Atelier ×3, the Decent Sampler demo, OGG without libvorbis). On CI, without LMMS, 470 pass and 9 skip. [Details](docs/qualification.md) |
| Reproducible Spiderman build | Two clean builds at `e1aba2b728db` produced identical tarball hashes |
| Imported code | [Security review](docs/security-review.md), 2026-12-15 |
| Design | [Architecture](docs/architecture.md) and [approved build plan](docs/approved-plan.md) |

`v1.0.0` is tagged only when Phase 9 passes three ways: in-app chat with a local model, in-app chat with an API model, and Claude Code over MCP. Failure drills must also pass, and the dated evidence goes in `docs/qualification.md`.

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
packages/song/             @snoop/song: song schema, time conversion, revisions and manifests
packages/midi/             @snoop/midi: MIDI files, quantize, live ports, playback, capture
packages/ax/               @snoop/ax: Accessibility API and the Swift helper source (native/)
packages/garageband-mcp/   yuta-ron/garageband-mcp (subtree) + derived/{visualfart,svedki,extao15}
packages/lmms-mcp/         snoop-lmms-mcp: SarutobiSasuke8/lmms-mcp (subtree), snoop/ (ported ZipseLu tools, dialect, undo), derived/zipselu
packages/akai-mcp/         derived/{jeffwoods,droplets}
contracts/                 upstream-tools.json (366 tools) and parity-map.json
vendor/spiderman/          Spiderman tarballs at a pinned commit, with SHA256SUMS
scripts/                   check-parity, generate-catalogue, pack-spiderman, build-helper, qualify-lmms
tests/                     node:test suites for the scripts and repository policy
docs/                      Architecture, approved plan, security review, tool catalogue, repository policy, qualification
.github/workflows/         CI on macOS arm64
```

Planned, not yet present: `apps/studio`, `apps/desktop`, `packages/{models,host,snoop-mcp}` and `bridges/lmms-bridge`. See [architecture](docs/architecture.md).

## Upstream projects and licences

| Project | Commit | Used for |
| --- | --- | --- |
| [yuta-ron/garageband-mcp](https://github.com/yuta-ron/garageband-mcp) | `3f2e8c80dee0` | GarageBand base (subtree) |
| [SarutobiSasuke8/lmms-mcp](https://github.com/SarutobiSasuke8/lmms-mcp) | `d79c64647371` | LMMS base (subtree) |
| [visualfart/garageband-mcp](https://github.com/visualfart/garageband-mcp) | `832e59fbf773` | GarageBand tools to merge |
| [svedki/gb-mcp](https://github.com/svedki/gb-mcp) | `72acd9ed1059` | GarageBand inventory and analysis |
| [extao15/garageband-llm-bridge](https://github.com/extao15/garageband-llm-bridge) | `f3d12e8b2488` | GarageBand menu and UI engine, scores and tabs |
| [ZipseLu/lmms-mcp](https://github.com/ZipseLu/lmms-mcp) | `7ebc3f48eae5` | LMMS track, note and mixer tools |
| [jeffwoods/mpc-mcp](https://github.com/jeffwoods/mpc-mcp) | `f8fbd5941288` | MIDI I/O, capture, MPC files and programs |
| [simply-audio/droplets](https://github.com/simply-audio/droplets) | `e2cb7ebebab8` | Droplets live-play toolset |
| [splitintech/spiderman](https://github.com/splitintech/spiderman) | `e1aba2b728db` | Engine, policies, receipts, store and vault |

All are MIT-licensed. The GPL-2.0-or-later [Jx9x/lmms-mcp-bridge](https://github.com/Jx9x/lmms-mcp-bridge) is not copied; a macOS port will live separately under its own licence in `bridges/lmms-bridge`. Full copyright lines are in [third-party notices](THIRD_PARTY_NOTICES.md).

## License and contributions

Snoop's source is licensed under the **[MIT License](LICENSE)**. Imported code keeps its upstream copyright and licence; see [third-party notices](THIRD_PARTY_NOTICES.md). GarageBand, LMMS, MPC Beats and the MPK mini IV belong to their owners. Snoop is not affiliated with Apple, the LMMS project or inMusic.

Please read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting changes. Keep credentials, songs, recordings, model weights and local databases out of commits.
