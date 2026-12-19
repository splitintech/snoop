# Security review of imported code

**Date:** 2026-12-15. **Scope:** everything under `packages/garageband-mcp`, `packages/lmms-mcp` and `packages/*/derived`, at the commits in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

When this review was written, none of this code had been installed, built or run in Snoop. It sets the conditions for each package before it is added as an npm workspace; the dated sections below record each package that has since passed. Repeat it for every `git subtree pull` and every newly copied file.

## Summary

| Area | Finding | What Snoop does |
| --- | --- | --- |
| npm install scripts | Neither subtree lockfile has a dependency with an install script. yuta-ron's package has `"prepare": "tsc"`, which runs on `npm install` in that folder. | Snoop builds packages from the root with its own scripts. Keep `prepare` out of workspace packages. |
| Known advisories | `npm audit --package-lock-only --omit=dev`: yuta-ron clean. Sarutobi has **one critical** finding, `cross-spawn` 7.0.6 via `@modelcontextprotocol/sdk` 1.32.2; all three advisories (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f) affect Windows only. | Phase 2 moves Sarutobi to MCP SDK v2, which drops this dependency path. Snoop targets macOS only. |
| Shell use | Subprocesses use argument arrays (`execFile`, `subprocess.run([...])`), never a shell string. No `shell: true`, `os.system` or `shell=True` in tool code. | Keep argument arrays. CI should reject new shell strings in tool code. |
| AppleScript and JXA | yuta-ron (JXA) and extao15 (AppleScript) pass values through `argv`. visualfart builds AppleScript source with an escape function that quotes `\` and `"`. | Port visualfart's scripts to the `argv` pattern in `@snoop/ax`; do not interpolate tool input into script text. |
| Swift helper | yuta-ron compiles `native/helper.swift` with `xcrun swiftc` on first use. extao15 runs `vision_ocr.swift` through `swift` on use (that file is not copied here). | Snoop ships a prebuilt, signed arm64 helper and never compiles on a user's machine. |
| Downloads | Sarutobi `fetch_kit` downloads a FreePats `.7z` with redirects refused, a 30 s timeout and a path check before extraction. extao15 `image_to_tab` / `image_to_midi` accept an `http(s)` URL and read the whole response with no size limit. | `fetch_kit` is owner-opt-in (`lmms.network`). The Snoop image tools take local files only; URL input stays off unless the owner enables network tools, with a size cap and no private-network addresses. |
| Third-party APIs | visualfart Freesound search and download need `FREESOUND_API_KEY` and put it in the URL query string. | `gb.network`, owner-opt-in. Send the key in an `Authorization` header so it stays out of logs. |
| Cloud upload | Sarutobi `publish_to_r2` and `list_r2_assets` read `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` and validate the account and bucket format. | `lmms.network`, owner-opt-in. Credentials live in the macOS keychain, not `.env`, once the app exists. |
| Local servers | Sarutobi `library-server.mjs` listens on `127.0.0.1` only. The audition and mix-desk pages fetch their own local files. | Keep loopback binding. Snoop's host API adds a per-launch token (Ozzy pattern). |
| Models | svedki's infill, transcription, stem separation, generation and lyric checks need downloaded models and sidecars, none of them copied here. MuLaCover output is non-commercial. | `gb.models`, owner-opt-in. Show the model licence before first use. |
| Secrets in source | None found. `lmms-mcp/tools/r2.test.mjs` contains AWS's documented example key pair, used as a fixture. | No action. |
| Bundled binaries and media | None besides two demo GIFs in `packages/garageband-mcp/docs`. No audio, soundfonts or executables. | Keep media out of packages; demo GIFs stay in docs. |
| LMMS render | Sarutobi always passes `-o` with a new path. ZipseLu uses the LMMS 1.2 flags `--render … --output`, which LMMS 1.3 replaces with the `render` subcommand. | All renders go through one Snoop function that always passes `-o` to a new path inside the song's revision folder. Without `-o`, LMMS 1.3 picks its own output path: its help says it overwrites the input file, and 1.3.0-alpha.2 writes `<project>.wav` beside the project, replacing any file there. |
| Nested CI files | `packages/lmms-mcp/.github/workflows/*.yml` came with the subtree. GitHub runs workflows only from the root `.github`, so they never run here. | Leave them for clean subtree pulls. |

## Environment variables read by imported code

`FREESOUND_API_KEY`, `GARAGEBAND_LOOP_DB`, `GARAGEBAND_MCP_DIR`, `LMMS_EXECUTABLE`, `LMMS_WORKSPACE`, `LMMS_SAMPLES`, `LMMS_SAMPLE_LIBRARIES`, `LMMS_SOUNDFONTS`, `LMMS_PLUGINS`, `LMMS_PRESETS`, `LMMS_FLUIDSYNTH`, `LMMS_FFMPEG`, `LMMS_FFPROBE`, `LMMS_DECENT_SAMPLER_VST3`, `LMMS_VST3_PYTHON`, `LMMS_LIVE_PIPE`, `LMMS_ATELIER_DSP`, `LMMS_ATELIER_INSTRUMENTS`, `LMMS_AUDITION_BROWSER`, `LMMS_RENDER_TIMEOUT_SECONDS`, `LMMS_PARALLEL_RENDERS`, `LMMS_TARGET_VERSION`, `LMMS_VERSION`, `LMMS_FATHOM_WORKLET`, `LMMS_FATHOM_TEST_PATCH`, `LMMS_PERSONA_LIVE_SAMPLED`, `LMMS_NIGHTLY_DEADLINE_MS`, `BLUEPRINTS`, `PORT`, `PATH`, and the four `R2_*` variables above.

Snoop sets these from its own settings. It never forwards the whole parent environment to an upstream tool.

## Default-off toolsets

These stay hidden until the owner enables them (see [`.env.example`](../.env.example)):

| Toolset | Tools | Why |
| --- | --- | --- |
| `gb.network` | `gb_search_freesound`, `gb_download_sample` | Network and an API key |
| `gb.models` | `gb_generate_audio*`, `gb_separate_stems`, `gb_infill`, `gb_transcribe_audio`, `gb_check_lyrics` | Downloaded models; licence limits |
| `lmms.vst3` | `lmms_render_vst3_stems` | Runs a separately configured Python worker and third-party plug-ins |
| `lmms.network` | `lmms_fetch_kit`, `lmms_publish_to_r2`, `lmms_list_r2_assets` | Network downloads and cloud upload with credentials |

## Phase 1 workspaces (2026-12-15)

`@snoop/song`, `@snoop/midi` and `@snoop/ax` are Snoop's own code and the first npm workspaces.

- **Install scripts are off for the whole repository.** The root `.npmrc` sets `ignore-scripts=true`, and `tests/repo-policy.test.mjs` fails if that line or a workspace install script appears.
- **Locked packages:** 34. Of these, only `@julusian/midi` declares an install script: `pkg-prebuilds-verify … || node-gyp rebuild`. It does not run. The package ships a prebuilt N-API binary for darwin-arm64, which loads directly; the CoreMIDI loopback test proves it.
- **Licences:** MIT, Apache-2.0 (TypeScript) and 0BSD (tslib).
- **Advisories:** `npm audit` reports 0 vulnerabilities, with and without dev dependencies.
- **Swift helper.** `packages/ax/native/snoop-ax.swift` is compiled only by `scripts/build-helper.mjs`, at build time, and ad hoc signed. At run time `@snoop/ax` refuses to work without the binary and never compiles it.
- **Input handling in the helper.** Requests arrive as one argv string. Actions carry the identity the caller saw, and the helper refuses with `stale` when the element at that path has changed. Mouse and key events can require the target app to be frontmost.
- **AppleScript and JXA.** `runAppleScript` and `runJxa` pass inputs through `argv` only. A test sends a quote-and-`do shell script` payload and gets it back verbatim.

## Phase 2: `packages/lmms-mcp` becomes a workspace (2026-12-18)

The checklist below was run for `packages/lmms-mcp` before it joined the root workspaces.

- **Dependencies.** Exactly four, pinned in `tests/repo-policy.test.mjs`, which fails on any other: `@modelcontextprotocol/server` 2.5.0, `@tonejs/midi`, `@xmldom/xmldom` and `zod`. No devDependencies. The package's own lockfile is gone; the root lockfile covers it.
- **Advisories.** Moving to MCP SDK v2 removed the `@modelcontextprotocol/sdk` 1.x → `cross-spawn` path behind the critical finding above. `npm audit --omit=dev` at the root reports 0 vulnerabilities.
- **Install scripts.** None in the package. The root `.npmrc` keeps `ignore-scripts=true`.
- **Parity.** All of its tools pass `npm run check:parity`.
- **Files.** Every tool resolves names inside the workspace (`LMMS_WORKSPACE`, default `~/Music/Snoop/lmms`) and writes with exclusive creation, so a project is never replaced. The ported ZipseLu tools accept samples from the LMMS factory library or the workspace only; absolute paths and `..` are refused. ZipseLu accepted any absolute path.
- **Edit history.** `<workspace>/.snoop/history.jsonl` records the workspace-relative source and output of each save with their SHA-256. It holds no song content. `lmms_undo` re-hashes both files before copying and refuses if either has changed.
- **LMMS.** Every render and upgrade goes through `snoop/lmms-cli.mjs` with `execFile` and an argument array, and an `-o` path that must be new. `npm run qualify:lmms` confirms that an existing file is never written. `lmms_open_in_lmms` opens a copy of the project, detached, so LMMS's own saves cannot touch the original.
- **Network.** `lmms.network` (`fetch_kit`, `publish_to_r2`, `list_r2_assets`) is still listed only with `SNOOP_ENABLE_LMMS_NETWORK`. The live tools connect only to the Unix socket named in `SNOOP_LMMS_BRIDGE_SOCKET`, and refuse if it is not a socket. They cap the request at 64 KiB and the reply at 16 MiB.
- **Renders** use fresh workspace names. The host copies verified WAVs into a separate transfer directory so the source revision stays unchanged.

## Before a package becomes a workspace

1. Re-run this review for its folder and record the date here.
2. `npm audit --package-lock-only --omit=dev` shows no high or critical finding that applies to macOS.
3. No `preinstall`, `install`, `postinstall` or `prepare` script.
4. Its tools pass `npm run check:parity`.

## GarageBand and Akai review, December 18, 2026

The TypeScript entry points are built from Snoop sources. Python and Rust reference files remain outside the build. The package policy tests check the workspace dependency lists and reject installation hooks. npm runs with ignore-scripts enabled.

* GarageBand uses prebuilt, signed helpers. Vision takes a bounded local file. MusicXML uses the existing pinned xmldom parser, rejects entity declarations and reads MXL members through a bounded unzip process without extracting files. Image downloads use the existing opt-in network tool. Treat downloaded media and OCR results as untrusted. A draft never opens a song unless requested.
* GarageBand UI actions have a cross-process lock. Stems check project and track identity before changes, verify readback and attempt to restore only matching tracks. A lost app, timeout or crash can leave switches changed. Inspect before retrying. Screenshots can contain other windows. Restrict standalone access to trusted clients, particularly for clicks, keyboard input and multi-step plans.
* Akai imports data from the pinned MIT project templates. The server never executes an MPC file. XML, gzip and file scans have limits. Output uses new directories and exclusive writes. File reads can include explicit absolute paths. Keep the output root under the owner's control. Path checks cannot protect against a concurrent local process swapping directories during a write.
* MIDI changes and transport affect connected equipment immediately. Hardware configuration is guided only. The software cannot confirm a cable, an external receiver, or the device's DIN source from an output port name. MPC Beats lifecycle and input operations need a trusted local client. Qualification must use a disposable project.
* The optional download path pins each HTTPS connection to a public IPv4 address and refuses redirects and credentials in URLs. Freesound authorization is confined to the API host. Droplets uses a fixed loopback endpoint and refuses redirects.
* The blank Drum and Keygroup XPM templates come from jeffwoods/mpc-mcp at `f8fbd594128842f7159476d1f1fda0d94a1646f9` under its MIT licence. Their original Git blobs are `5e7f16cfafce6abbbfbefcc8a9ff09b554684727` and `a7d9b802cbb56b755523f0146a637164f1ec7a82`. The program builder verifies SHA-256 before decompression.
* A clean offline install succeeded. The production lockfile audit (`npm audit --package-lock-only --omit=dev`) reported zero vulnerabilities on December 18, 2026.

## Phase 5 local host and unified MCP

- The two private workspaces use the existing Zod and MCP versions, Snoop packages and the five pinned Spiderman tarballs. The transitive Keychain binding ships prebuilt binaries. Install scripts stay disabled. The root policy suite checks the dependency lists.
- Each app registry receives an allowlisted worker environment. Only owner-enabled network adapters receive their own service credentials. The host bearer tokens are excluded. Workers share the macOS user and filesystem privileges of the host and provide no OS sandbox.
- The IPv4 loopback API checks Host and bearer credentials on each request, rejects Origin headers and limits JSON bodies. The scoped credential permits tool discovery and submission. Owner routes reserve preview, decisions and policies. MCP has no route to approve or to mint grants.
- Spiderman validates the operation again before dispatch. Overwrite flags, in-place tagging and generic GarageBand UI actions require individual approval. Resource grants are limited by exact destination, count and expiry. A direct and a generic tool call use the same dispatch path.
- Persistent state uses SQLite with one active host per database and an encrypted Spiderman vault. The Keychain profile is bound to the state directory. Inputs, outputs, plans and error details expire after 24 hours. Receipt metadata, resource policies, revision files and app outputs have separate lifetimes. Protect these local folders as studio data.
- The engine commits a job ticket before starting long work. Startup marks interrupted work uncertain and cancels unexecuted proposals. The host does not replay them. Verify real app state after an interruption.
- See the [host guide](host.md) for trust boundaries and the [qualification record](qualification.md#phase-5-local-host) for the limits of the checks.

## Phase 6 model access

- The models workspace depends on the existing pinned Keychain binding and Zod. There are no provider SDKs, install hooks or automatic model downloads. An offline install adds a workspace link without introducing new third-party versions.
- Profile creation, listing, discovery, selection, removal, chat and slash commands require the owner bearer. The host accepts explicit endpoint settings. Cloud presets use fixed origins. Custom servers use HTTPS or HTTP on loopback. Requests have a deadline and size limits and refuse redirects, URL credentials, fragments and queries.
- Each stored API key uses a fresh macOS Keychain entry under `net.splitin.snoop.models`. The encrypted settings contain the inspected endpoint and key reference. The CLI reads a key from a pipe. Provider error bodies and HTTP headers stay out of model receipts.
- The setup probe uses synthetic values and has no dispatcher. The host withholds tools from chat-only profiles, rejects unoffered calls, validates a batch before invocation, and stops on a pending decision, uncertain outcome or failed action. Model text never enters the slash command parser.
- Recent conversational context stays in host memory. Remote profiles receive prompts and offered schemas. By default the host returns limited receipt metadata to remote providers. Full result sharing is an owner setting. Redaction and size limits reduce disclosure but cannot detect every private string in arbitrary app content. For sensitive work, choose a trusted endpoint and a narrow tool list.
- The [tests](../tests/models.test.mjs) use disposable credentials, HTTP fixtures and a real Spiderman host. The [qualification record](qualification.md#phase-6-models) lists what still needs live testing.

## Phase 7 LMMS plugin

The optional [GPL plugin](../bridges/lmms-bridge/README.md) runs inside LMMS. It listens only when explicitly configured. The server and plugin check a private, owner-controlled parent directory and a Unix socket with restricted permissions. The plugin checks the peer UID, refuses existing paths, limits active clients to eight and bounds requests and replies. Each connection carries one command. A missing acknowledgement on a write produces an uncertain result with no automatic retry.

The host requires approval for live changes. **Any process running as the owner can access the socket directly.** This includes the standalone server. Enable the bridge only in a trusted account. The protocol exposes a fixed set of operations. It checks tokens, model IDs, native ranges, workspace paths and preset types before applying edits. Use trusted instrument files because native decoders and plugins run with LMMS privileges. Avoid rearranging tracks or clips manually during a sequence of calls. The project token cannot detect every manual edit.

Build inputs are pinned by SHA-256. The native component stays outside npm workspaces, and the local ad hoc signature provides no distribution approval. Binary release remains subject to legal review.

## Phase 8 desktop shell

The React WebView has local scripts, fonts and styles. It renders model output as text. The production CSP permits the Tauri IPC transport and blocks direct web connections, frames, form submissions and plugins. The main window has no filesystem, shell or HTTP plugin permissions. The native commands are limited to host requests, checks for the two named Automation targets and Accessibility, two fixed System Settings links and smoke-test readiness.

The Rust client validates route, HTTP verb, action ID and model ID before it attaches the owner credential. It uses IPv4 loopback with redirects and proxies disabled. Node sends the port and a fresh owner token over a pipe. The token stays out of the renderer, command line and environment. The child inherits an explicit set of paths and locale settings. The host continues to own Keychain access, result sharing, risk enforcement and audit records. API keys entered in a password field pass through IPC to the host. Testing an endpoint can send data or incur provider costs. Use only trusted endpoints.

Approval displays the engine preview and returns the matching digest. A changed digest or unclear result requires fresh inspection. The renderer is a trusted owner interface. Treat a compromised WebView as an owner compromise. The app starts with passive permission checks. Only the explicit Automation request can ask for consent during onboarding.

The reviewed Studio dependencies are React, React DOM, Lucide, DM Sans and the Tauri API. Vite, the Tauri CLI, TypeScript, Playwright and axe are build or test tools. The staging script reads the npm lock, copies production modules and explicitly listed LMMS assets, and refuses unexpected runtime symlinks and nested dependency overrides. The optional GPL LMMS binary is excluded. The development DMG uses an ad hoc signature with hardened runtime disabled. Verify a separate signed, hardened and notarized build and its privacy prompts before distribution.

## Phase 9 qualification, 2026-12-18

The optional desktop journal requires an explicit `--qualify` launch and an owner-only session directory. LaunchServices passes its location through a single environment variable. Model profiles, credentials and host state use the ephemeral host. The MCP client receives a scoped capability in a private file with mode 0600. The parent still receives the owner credential over the startup pipe. The sidecar removes the scoped file on normal shutdown. An abnormal exit can leave private session files behind. The credential expires with the host.

The HTTP observer distinguishes tool submissions from authenticated chat, scoped MCP calls and owner approvals. It never receives the chat text or a model key. Private receipts contain exact arguments and file locations. They stay in the session folder. Only the allowlisted fields in the sanitized summary belong in Git. Keep the screenshots, Claude configuration, raw receipts and audio private. Screenshot hashes, port detection and client launch records support human review. They cannot prove physical device identity or image contents on their own.

The launcher requires a trusted, locally built image. Its checks cover signature integrity, bundle identifier, source digest and image bytes. Ad hoc signing provides no publisher identity. Both workflows have read-only permissions and no distribution step.

## 2026-12-18 implementation review

* The host uses Spiderman provider-kit for the loopback endpoint and bounded discovery response. Submission keeps the host's validation errors. A separate credential is required to inspect or approve pending actions. A controller press can propose a transport action. It cannot approve one.
* Production tools accept workspace paths and create new outputs. Save-copy checks the open document, rejects pending edits to a saved donor and checks the copied project data. MIDI playback and controller messages check the selected track and project again before sending. A human can still change the selection after that read. Keep the target stable until the operation completes.
* The signed General MIDI renderer and OCR helper ship with the app. The [optional model workers](garageband-production.md) and VST3 plug-ins execute owner-installed code with the owner's access. The owner controls their paths. Requests cannot set executables. The GarageBand worker passes a small environment including the offline flags for Hugging Face and Transformers. These flags cannot prevent a third-party program from accessing the network. Use trusted environments with locally provisioned weights. Review licence limits before use, including MuLaCover's non-commercial restrictions. The smoke and qualification launch modes omit optional worker configuration.
* Oxlint runs during development and CI. It stays outside the app. The schema check enumerates the default and opt-in stdio tools in disposable workspaces without invoking optional services. Every canonical tool must be registered with the expected toolset and input schema before the release gate can pass.

## Local qualification follow-up, 2026-12-18

* The optional on-device model runs as a separate process with no credentials. It binds to IPv4 loopback, checks the Host header, rejects browser origins and cross-site requests and limits the JSON body to 256 KiB. One inference runs at a time. Any local process with access to the port can submit a prompt. Use a trusted machine and stop the server when finished.
* The Swift helper requests structured output from the on-device system model. It cannot execute a tool. A named call narrows the supplied tool definitions, and a tool result ends the decision for that turn. The host still checks arguments, permissions and owner approval. Review proposed changes even when inference is local.
* The persistence test uses a temporary profile and generated credentials, authenticates to a loopback test server and verifies removal from Keychain. If interrupted, inspect the disposable accounts before rerunning. No personal model key is needed.
* Device and endpoint IDs help detect a swapped controller. They do not authenticate the physical player. A virtual port can exercise dispatch only in a rehearsal. Live evidence records a digest of the port and device identity.
* Both staging and mounted-image verification reject symbolic links and native plugin filenames. This checks the intended packaging boundary for the optional LMMS plugin. The checks cannot establish license clearance. Keep retained diagnostic recordings and failed rehearsal folders private.

## Native automation and distribution

The [guarded app workflows](engineering.md) depend on the current foreground application, visible Accessibility controls and identifiable projects. Instrument replacement and bundle import use destructive approval. An app may change after a successful check or apply part of a sequence before a later step fails. Inspect uncertain results in the app. Limit file operations to trusted projects and disposable workspaces. Checksums do not establish the trustworthiness of an XPJ file, its referenced media or third-party plugins.

The optional output meter uses an existing capture grant. It restricts ScreenCaptureKit to the chosen running application, reads audio into memory and returns aggregate measurements. It does not record the microphone or save the buffers. Permission to capture the screen is broader than these operations require. Review the permission separately with the owner.

The [distribution command](release.md) packages an ad hoc preview by default. Production signing and Apple submission require explicit production mode, matching identity and team, and an existing Keychain profile. The separate interactive publisher writes to GitHub only after approval. Keep signing and publication credentials off preview runners. The phase 9 gate validates reviewed files and depends on the owner's inspection of the actual sessions. The optional native LMMS plugin remains outside the DMG.
