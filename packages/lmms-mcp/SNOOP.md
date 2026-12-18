# snoop-lmms-mcp

Snoop's MCP server for LMMS. It is a fork of [SarutobiSasuke8/lmms-mcp](https://github.com/SarutobiSasuke8/lmms-mcp) (git subtree, MIT), moved to MCP SDK v2, with the tools of [ZipseLu/lmms-mcp](https://github.com/ZipseLu/lmms-mcp) ported onto its XML engine. Sarutobi's own documentation is in [README.md](README.md). This page covers what Snoop changed and the rules every tool follows.

## Run it

Needs Node 24.13 and, for rendering and checks, LMMS 1.3.0-alpha.2 at `/Applications/LMMS.app`. From the repository root:

```sh
npm ci
claude mcp add --transport stdio snoop-lmms -- node "$PWD/packages/lmms-mcp/server.mjs"
```

Any MCP client that starts a stdio server works the same way: the command is `node packages/lmms-mcp/server.mjs` with an absolute path. The first start after a reboot can take about 10 seconds on a slow disk while Node reads the server's modules; later starts are quicker.

| Variable | Default | Effect |
| --- | --- | --- |
| `LMMS_EXECUTABLE` | `/Applications/LMMS.app/Contents/MacOS/lmms` on macOS | The LMMS used for renders and checks |
| `LMMS_WORKSPACE` | `$SNOOP_SONGS_DIR/lmms`, else `~/Music/Snoop/lmms` | The only folder the tools read and write |
| `SNOOP_LMMS_TOOLSETS` | every toolset | Comma list such as `core,notes,mixing` to list fewer tools, for small local models |
| `SNOOP_ENABLE_LMMS_VST3` | off | Lists `lmms_render_vst3_stems` for owners who have qualified a separate worker |
| `SNOOP_ENABLE_LMMS_NETWORK` | off | Lists `lmms_fetch_kit`, `lmms_publish_to_r2` and `lmms_list_r2_assets` |
| `SNOOP_LMMS_BRIDGE_SOCKET` | unset | Socket of the LMMS live bridge (Phase 7); see [Live tools](#live-tools) |
| `LMMS_FFMPEG` | `ffmpeg` on `PATH` | Needed for OGG output; must include the libvorbis encoder |

Sarutobi's other variables (`LMMS_SAMPLES`, `LMMS_PRESETS`, `LMMS_RENDER_TIMEOUT_SECONDS` and the rest) still work; [docs/security-review.md](../../docs/security-review.md) lists them.

## Tools

The server lists 175 tools by default. The network group adds three and the VST3 worker adds one. Every tool is named `lmms_<name>`: Sarutobi's and ZipseLu's tools keep their upstream names behind the prefix. Each tool carries its toolset in `_meta`. Toolsets and their tools are in [docs/tool-catalogue.md](../../docs/tool-catalogue.md), generated from [contracts/parity-map.json](../../contracts/parity-map.json).

`lmms_environment` reports the LMMS version, plug-ins, data folders, workspace files, the bridge state and which toolsets are listed. Start there.

## Editing and rendering

`lmms_import_midi` accepts an optional `project` and a zero-based `bar`. Existing projects keep their meter and static tempo. Imported tracks get unique names. Always pass a fresh `output`. For example, `{"midi":"lead.mid","project":"rhythm.mmp","bar":4,"output":"verse.mmp"}` inserts the lead at the fifth bar.

`lmms_render_mix` accepts WAV, FLAC, MP3 and OGG filenames. The latter three require ffmpeg with the corresponding encoder. Levels refer to the rendered PCM before encoding. The reported byte count refers to the delivered file.

Snoop re-parses serialized XML and checks the track count. On a Mac with LMMS installed at an absolute path, it runs `lmms dump` against a temporary compressed copy and compares all output bytes with the intended XML, allowing the CLI's final newline. The 1.3 alpha dump command only decompresses projects. A plain XML input can yield empty output and exit zero. Snoop compares the published file with the verified bytes. Without LMMS the XML and file checks still run. Use `lmms_validate_project` for an additional native upgrade check on a copy.

## Rules every tool follows

- **No project is ever overwritten.** An edit reads `project` and writes `output`, and `output` must be a new name. Tools with an `overwrite` option may replace an existing output file, never the project they read.
- **Undo goes back by file.** Each save that starts from a workspace file appends a line with both files' SHA-256 to `<workspace>/.snoop/history.jsonl`. `lmms_undo` copies the file an edit started from to a new name, up to 40 steps back. It refuses if either file has changed since it was recorded.
- **Bars count from 0.** ZipseLu counted from 1. Bars may be fractional (`2.5` is the middle of the third bar); note starts and lengths are in beats. Sarutobi's tools use ticks: 48 per beat, 192 per 4/4 bar.
- **Tracks** are named by index, exact name, or a unique part of a name. Arguments are camelCase.
- **Files stay in the workspace.** Names are simple (`song.mmp`, `stems/`). Samples come from the LMMS factory library or the workspace only; absolute paths and `..` are refused. SoundFonts must be workspace `.sf2` or `.sf3` files. When LMMS is not installed, a full factory sample name such as `drums/kick01.ogg` is kept with a warning that it was not checked, as ZipseLu did.
- **Every LMMS call passes `-o` with a new path.** All renders and upgrades go through [snoop/lmms-cli.mjs](snoop/lmms-cli.mjs), which refuses a missing, identical or existing output. Without `-o`, LMMS 1.3.0-alpha.2 writes `<project>.wav` beside the project and replaces any file already there. Its help says it overwrites the input instead.

## LMMS 1.3 projects

The engine edits the LMMS 1.2 layout. [snoop/dialect.mjs](snoop/dialect.mjs) converts a 1.3 file on load and writes the result back as 1.3, keeping its version and creator version, so LMMS never upgrades a file twice. New projects are written in the 1.2 layout, which LMMS 1.3 opens and upgrades.

Checked against real `lmms upgrade` output (`snoop/test/fixtures/make-fixtures.mjs`):

- LMMS 1.3 keeps `trackcontainer type="bbtrackcontainer"`; only the element names change.
- FreeBoy and OpulenZ were `papu` and `OPL2`. Both the attribute and the settings element are renamed, in both directions.
- `lmms upgrade` clears automation clip names and adds `outValue`. That loss is LMMS's, and the sound does not change.

`npm run qualify:lmms` renders a 1.2 song and a Snoop-edited 1.3 copy of it; the two match to within the difference between two renders of the same file.

## Rendering

- `lmms_render_mix` renders a 48 kHz WAV, or OGG when ffmpeg has libvorbis. With `tail: "cut"` the mix is fitted to the arrangement's exact length. LMMS stops a loop render up to one 256-frame buffer short, which made the mix a little shorter than its stems.
- `lmms_render_stems` renders one WAV per audio track at the same length. The stems add back up to the mix; `qualify:lmms` measures the residual.

## Live tools

The 13 `lmms_live_*` tools control the open project through the optional [macOS plugin](../../bridges/lmms-bridge/README.md). Launch LMMS with `LMMS_PLUGIN_DIR` pointing at the local build and give both processes the same private `SNOOP_LMMS_BRIDGE_SOCKET` and absolute `LMMS_WORKSPACE`. Inspect the project first and pass its current token to edits. Live edits stay in memory until you save. Without the plugin, use the saved-project tools and `lmms_open_in_lmms` to open a copy.

## Snoop's files in this package

| Path | What it is |
| --- | --- |
| `snoop/config.mjs` | macOS defaults: LMMS path, plug-in and data folders, workspace |
| `snoop/registry.mjs` | `lmms_` names, toolsets, opt-in and narrowing |
| `snoop/lmms-cli.mjs` | The only way Snoop runs LMMS |
| `snoop/dialect.mjs` | The 1.2 and 1.3 bridge |
| `snoop/lineage.mjs` | Edit history and undo |
| `snoop/live.mjs` | Socket client for the live bridge |
| `snoop/zipselu/` | ZipseLu's project model, environment, theory and plug-in catalogue, ported |
| `snoop/tools/zipselu-*.mjs` | ZipseLu's tools: tracks, notes and beats, mixing, song |
| `snoop/test/` | Snoop's tests and LMMS-made fixtures |

Ported files start with a header naming the source file and commit. The subtree keeps Sarutobi's history, so `git log -- packages/lmms-mcp` shows every change Snoop made to an upstream file.

## Tests

```sh
npm test -w @snoop/lmms-mcp   # Sarutobi's suites and snoop/test, about 4 minutes
npm run qualify:lmms          # real LMMS: song, mix, stems, unchanged inputs, 1.3 round trip, -o
```

Tests that need LMMS, ffmpeg with libvorbis or Fathom Atelier skip when it is missing. `qualify:lmms -- --record <file>` writes the results as JSON.

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| `LMMS was not found at …` | Install LMMS 1.3.0-alpha.2 in `/Applications` or set `LMMS_EXECUTABLE`. |
| `OGG output needs ffmpeg with the libvorbis encoder` | Some ffmpeg builds, recent Homebrew ones among them, leave libvorbis out. Install one that has it and set `LMMS_FFMPEG`, or render WAV. |
| `output must be a new file name` | Pick a new `output`; Snoop never replaces the project it reads. |
| `… has changed since` from `lmms_undo` | A file in the edit history was changed outside Snoop, so undo cannot prove it is going back to the right one. |
| A `lmms_live_*` tool says the bridge is required | Check Tools → Snoop LMMS Bridge in the target instance, the shared socket path and the permissions on its parent directory. |
| The server takes several seconds to start | Normal on a cold or external disk the first time; later starts are quicker. |
