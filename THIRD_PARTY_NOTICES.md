# Third-party components

Snoop's core is MIT-licensed. The optional LMMS bridge has its own GPL licence. Code taken from other projects keeps its upstream licence and copyright notice. Each imported folder carries the upstream `LICENSE` file; each derived file starts with a header naming its source repository and commit.

## Upstream MCP projects

| Project | Commit | Licence and copyright | In this repository | How it was taken |
| --- | --- | --- | --- | --- |
| [yuta-ron/garageband-mcp](https://github.com/yuta-ron/garageband-mcp) | `3f2e8c80dee073b4aac0efeb0fb921d23f0c389b` | MIT, Copyright (c) 2026 yuta-ron | `packages/garageband-mcp` | `git subtree add` with full history |
| [SarutobiSasuke8/lmms-mcp](https://github.com/SarutobiSasuke8/lmms-mcp) | `d79c646473716b6cdeeaabffb364a4bfdd4797fa` | MIT, Copyright (c) 2026 Alexei Udall | `packages/lmms-mcp` | `git subtree add` with full history |
| [visualfart/garageband-mcp](https://github.com/visualfart/garageband-mcp) | `832e59fbf7738a69da63c415b8bd77ba874f359f` | MIT, Copyright (c) 2026 visualfart | `packages/garageband-mcp/derived/visualfart` | Source files copied with headers |
| [svedki/gb-mcp](https://github.com/svedki/gb-mcp) | `72acd9ed1059ebe95aa44fdcb84e5e656bc4f1da` | MIT, Copyright (c) 2026 rafaqat | `packages/garageband-mcp/derived/svedki`, `snoop/svedki`, `snoop/native/gm-render.swift` | Selected project, composition, draft, model protocol and fader modules adapted with attribution |
| [extao15/garageband-llm-bridge](https://github.com/extao15/garageband-llm-bridge) | `f3d12e8b24886964a488ab3db705b475d2e25bf1` | MIT, Copyright (c) 2026 GarageBand LLM Bridge contributors | `packages/garageband-mcp/derived/extao15` | Python reference sources and TypeScript ports under `packages/garageband-mcp/snoop` |
| [ZipseLu/lmms-mcp](https://github.com/ZipseLu/lmms-mcp) (formerly TypeWolf/lmms-mcp) | `7ebc3f48eae57199a31e3a80a42904889879216f` | MIT, Copyright (c) 2026 (no holder named) | `packages/lmms-mcp/derived/zipselu` (Python reference); `packages/lmms-mcp/snoop/zipselu/*.mjs` and `packages/lmms-mcp/snoop/tools/zipselu-*.mjs` (port) | Python sources copied with headers, then ported to JavaScript on Sarutobi's XML engine; each ported file names its source file and commit |
| [jeffwoods/mpc-mcp](https://github.com/jeffwoods/mpc-mcp) | `f8fbd594128842f7159476d1f1fda0d94a1646f9` | MIT, Copyright (c) 2026 Jeff Woods | `packages/akai-mcp/derived/jeffwoods` | Python reference sources, TypeScript ports under `packages/akai-mcp/snoop` and the original compressed blank Drum and Keygroup XPMs from `src/mpc_mcp/templates` under `packages/akai-mcp/templates` |
| [simply-audio/droplets](https://github.com/simply-audio/droplets) | `e2cb7ebebab8edce46399e33a16819379b0ce81d` | MIT, Copyright (c) 2026 Christophe Poucet | `packages/akai-mcp/derived/droplets` | `src/mcp` copied with headers, with a local MCP adapter under `packages/akai-mcp/snoop` |

The shared level meter in `packages/song/src/levels.ts` adapts the pinned LMMS server's `audio.mjs` and `k-weight.mjs` for interleaved 48 kHz stereo input. The MIT licence is in `packages/lmms-mcp/LICENSE`.

Every MCP tool these projects register is listed in [`contracts/upstream-tools.json`](contracts/upstream-tools.json) and mapped in [`contracts/parity-map.json`](contracts/parity-map.json).

### Native MIDI driver

The bundled @julusian/midi 3.9.0 source and RtMidi retain their upstream licenses inside the package. Snoop's macOS build removes the nonthrowing specification from CoreMIDI client creation and releases the temporary client name when macOS refuses the request. The patched source, both macOS prebuilds and upstream notices are in the locked local npm archive. Rebuild it with the original npm 3.9.0 archive and the pinned Node toolchain. [Driver build script](scripts/pack-midi-driver.mjs)

### Separate GPL plugin

[Agent Bridge by Jx9x](https://github.com/Jx9x/lmms-mcp-bridge/tree/5e6f57b1c3dc63c3330b559633b2a565a3557ceb/plugin/agentbridge), Copyright (C) 2026 Jx9x, GPL-2.0-or-later. The [macOS port](bridges/lmms-bridge/README.md) includes the original command schema header and [licence](bridges/lmms-bridge/LICENSE). Its entry point, pipe server, validation and live model commands were adapted for LMMS 1.3 on 2026-12-18. The MIT packages communicate over a socket. Binary distribution requires legal review.

### Not copied

- **Sound content.** `packages/lmms-mcp/licences.json` records the libraries Sarutobi's tools can install, such as VSCO 2 Community Edition (CC0-1.0). No library audio is bundled here; the tools fetch it only when the owner installs it.
- The packaged groove statistics in `song/grooves.json` are from the pinned gb-mcp source, unchanged. They summarize timing, hit probability and velocity from the [Groove MIDI Dataset](https://magenta.tensorflow.org/datasets/groove) by Gillick, Roberts, Engel, Eck and Bamman, Google Magenta, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The genre templates also use gb-mcp's table of common chord progressions, which credits Kantarelis et al., [Chordonomicon](https://arxiv.org/abs/2410.22046). No underlying song recordings, MIDI performances or Chordonomicon dataset are bundled.
- **Model weights and engines** used by svedki's generation, separation, transcription and lyric tools are not included. svedki notes that MuLaCover output is licensed for **non-commercial use only**.
- **Akai's GarageBand control script** for the MPK mini IV is not redistributed. Download it from Akai.

## Spiderman

`vendor/spiderman/` holds npm tarballs built from [splitintech/spiderman](https://github.com/splitintech/spiderman) at `e1aba2b728db3d1321365f793fdce272d4b00e8e` (MIT). `scripts/pack-spiderman.mjs` rebuilds them, and `vendor/spiderman/SHA256SUMS` records their hashes.

## Dependencies

npm packages keep their own licences and notices; see each package's lockfile. Before any release that ships a runtime (Node, native MIDI modules, the Swift helper), the release pipeline must produce a dependency inventory with licence texts and source information.

## Desktop preview

Snoop.app embeds the stock Node distribution and its NODE-LICENSE, the production packages listed in runtime.json and the compiled Swift helpers. The React Studio uses React, React DOM and Scheduler (MIT), the Tauri API (MIT option), Lucide (ISC with Feather portions under MIT) and DM Sans (SIL Open Font License 1.1). The runtime notices directory contains their licence texts and upstream adapter licences. The native shell uses the versions in apps/desktop/src-tauri/Cargo.lock. Recheck the full distribution and native dependency notices before publishing. The separate LMMS plugin is excluded from this disk image.

## Trademarks

GarageBand and macOS are trademarks of Apple Inc. Akai Professional, MPK and MPC are trademarks of inMusic Brands, Inc. LMMS is a trademark of its project. Snoop is an independent project and is not affiliated with, sponsored by or endorsed by any of them.
