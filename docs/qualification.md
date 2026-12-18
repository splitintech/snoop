# Qualification

Checks on real apps and hardware, with dated results. Unit tests prove the code; these prove it against the installed apps. `v1.0.0` needs every gate in Phase 9 to pass; until then this page records each phase's real-app evidence.

## LMMS: `snoop-lmms-mcp` (Phase 2)

**Run:** `npm run qualify:lmms`. Add `-- --record docs/evidence/<file>.json` to save the results. The script ([scripts/qualify-lmms.mjs](../scripts/qualify-lmms.mjs)) starts the server over MCP on a temporary workspace and deletes it afterwards. It needs LMMS and exits with code 2 without it.

**Last run:** 2026-12-18 on macOS 27.2.1, Apple Silicon (arm64), LMMS 1.3.0-alpha.2, Node 24.13.0. **6 of 6 checks passed** in about 27 seconds. Raw results: [evidence/lmms-qualification-2026-12-18.json](evidence/lmms-qualification-2026-12-18.json).

| Check | Result |
| --- | --- |
| An original 8-bar, 124 BPM song (kick, clap, hat, bass, chords) is written and LMMS reads it | Pass: 8 bars, 15.484 s; `lmms upgrade` loaded it |
| The mix renders to a new WAV at the song's length | Pass: 15.484 s for 15.484 s, peak −0.59 dBFS, −16.2 LUFS |
| The stems line up and add back up to the mix | Pass: 5 stems, all the same length as the mix; the residual is −75.8 dB, which is 16-bit rounding (limit −60 dB) |
| Renders and edits leave every existing file unchanged | Pass: every project and audio file was re-hashed after each of 7 steps; none changed |
| A Snoop edit of an LMMS 1.3 file stays 1.3 and sounds like the 1.2 original | Pass: version 31 and creator version 1.3.0-alpha.2 were kept. The residual is −123.3 dB; two renders of the same file differ by −122.5 dB |
| Every LMMS render gets a new `-o` path, and existing files are never written | Pass: the CLI wrapper refuses a missing, identical or existing output; the server refuses an existing output; a real render aimed at an existing file left it unchanged |

### What qualification found

- **The mix was shorter than its stems.** LMMS stops a loop render up to one audio buffer (256 frames, 1.2 ms at 48 kHz) short of the arrangement. `render_stems` fitted each stem to the exact length but `render_mix` did not, so the mix was 58 frames shorter than its stems. `render_mix` now fits a `cut` mix to the exact length too.
- **What LMMS does without `-o`.** `lmms --help` says `render` overwrites the input file. LMMS 1.3.0-alpha.2 left the project alone and instead wrote `<project>.wav` beside it, replacing a file that was already there. Either way, Snoop's rule stands: always pass `-o` with a new path.

### Not covered yet

- **The live tools.** The 13 `lmms_live_*` tools need the Phase 7 bridge. Today they return a "bridge required" error, which `packages/lmms-mcp/snoop/test/server.test.mjs` checks.
- **OGG output.** It needs ffmpeg with libvorbis, and the build Mac's ffmpeg has no libvorbis. WAV, which these checks use, does not need ffmpeg.
- **Songs from GarageBand, the MPK or MPC Beats.** These arrive with Phases 3, 4 and 9.
