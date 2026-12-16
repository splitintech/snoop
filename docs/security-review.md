# Security review of imported code

**Date:** 2026-12-15. **Scope:** everything under `packages/garageband-mcp`, `packages/lmms-mcp` and `packages/*/derived`, at the commits in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

None of this code has been installed, built or run in Snoop yet. This review sets the conditions for each package before it is added as an npm workspace. Repeat it for every `git subtree pull` and every newly copied file.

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
| LMMS render | Sarutobi always passes `-o` with a new path. ZipseLu uses the LMMS 1.2 flags `--render … --output`, which LMMS 1.3 replaces with the `render` subcommand. | All renders go through one Snoop function that always passes `-o` to a new path inside the song's revision folder. Without `-o`, LMMS 1.3 overwrites the input project. |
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

## Before a package becomes a workspace

1. Re-run this review for its folder and record the date here.
2. `npm audit --package-lock-only --omit=dev` shows no high or critical finding that applies to macOS.
3. No `preinstall`, `install`, `postinstall` or `prepare` script.
4. Its tools pass `npm run check:parity`.
