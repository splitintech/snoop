# Snoop shared sessions, phases 10–17

24 December 2026. Start from Studio 40939be in isolation. Preserve the GarageBand preview, the existing song revisions and both local checkouts. Keep work local.

1. Phase 10. Show detected MPK music and control endpoints, Akai software, permission and mapping status separately. Keep installation, device and licensing steps with the owner.
2. Phase 11. Add durable, revision-bound session state with application identities and stable mappings from Snoop parts to native tracks. Validate inputs before any action. Show missing, changed and conflicting tracks.
3. Phase 12. Exchange editable MIDI where available and aligned WAVs through the existing host and a verified return path. Retain original performances and avoid double playback. Support inspection and deliberate reconciliation of diverging edits. Never overwrite an open project.
4. Phase 13. Add supervised paired transport, tempo checks, position conversion, bounded drift observations and recovery on partial failure. Report unavailable measurements honestly. Never claim a shared hardware clock.
5. Phase 14. Use verified native project and track identities for GarageBand controls, readback and supported mixer changes. Surface automation limits and review uncertain writes.
6. Phase 15. Track distinct instrument and preset choices per app and preserved audio. Keep native plug-ins and preset formats separate.
7. Phase 16. Expose arrangement, mix and handoff review to Studio and MCP clients. Work on existing authorized material, preserve approval and avoid transmitting song content to paid services.
8. Phase 17. Test safe local workflows, missing permissions, conflicting edits, interruption, drift and audio safeguards. Check GUI, host and packaging. Record the tested boundary and leave unsupervised hardware, licensed software, publication and final acceptance pending.

## First shared session

1. Keep the two native projects saved separately. For first use, make disposable copies with one common tempo and meter. Save any work and quit Snoop and LMMS. For a source checkout, build the [local bridge](../bridges/lmms-bridge/README.md) and desktop app. The bridge requires the matching Apple silicon LMMS version. It stays outside the app and DMG.
2. Run `Shared Session.command` beside the local preview app, or `scripts/Shared Session.command` in a built checkout. The launcher verifies local signatures and gives both processes one private socket and LMMS workspace. The optional `--check` argument verifies prerequisites without launching. If the socket is missing, check Tools → Snoop LMMS Bridge in LMMS. Restart the pair with the launcher after changing the bridge.
3. Open one saved project in each DAW. Check Snoop’s Accessibility and Automation permissions. Show the GarageBand LCD with tempo and meter. Use unique track names. Stop playback and recording, disable cycle and clear solo.
4. In **Songs**, select the latest revision. Open **Sessions → Inspect open projects**. Choose a lane, a track in each app, an optional LMMS instrument clip and the app that should play it. Save the link after reviewing the proposal. Reinspect after each revision. Use **Route to** to mute the other track first. Repeat for each lane. Check all unlinked tracks yourself.
5. Match the project tempo. A visible GarageBand meter can be aligned once the LMMS meter matches the song. A single song key can be set on the English GarageBand LCD. Cue a bar and start both. Check drift to sample the playheads three times. The interval includes one GarageBand beat of position uncertainty and read latency. There is no shared audio clock or continuous correction. Use native Stop for immediate control.
6. Keep the USB controller on a single monitoring path. **Akai** checks the performance and DAW endpoints separately. To verify mapping, open GarageBand Settings → Audio/MIDI and read the selection. Five-pin DIN is independent. The inMusic installer and licensed instruments are optional for this session test.

## Deciding which edits to keep

- **Editable LMMS notes** map one entire song part to one clip, at 48 ticks per quarter in LMMS. Use song replaces the selected unsaved LMMS clip. Use LMMS replaces the entire part in a new revision. Timing and velocity are rounded to the destination grid. The bridge rechecks a clip fingerprint at write time. Use a fresh inspection if either copy changes. Explicitly choose a side for conflicting edits. Use a file for longer or unsupported clips. Save accepted edits in LMMS.
- **Editable GarageBand notes** come from a saved copy in the GarageBand workspace’s `donors` directory. Enter a new name ending in `.band` and use **Copy saved project to donors**. Inspect the file, select a recognized MIDI region and choose the starting bar. Import a new lane or explicitly replace an existing part. This reader uses region-relative notes at 960 ticks per quarter. Keep the donor for placement, automation, controller data and expression. Unsupported layouts may require a stem. To send notes the other way, open the MIDI in a fresh GarageBand project.
- **File returns** accept a static `.mmp` project for extraction, or `.mid` and `.wav` in the LMMS workspace. The default workspace is `~/Music/Snoop/lmms`. Inspect the file before approving its hash and destination. WAV imports are normalized to the session audio format of 48 kHz stereo PCM. To place a bar-aligned audio lane in a new GarageBand copy, select an empty matching 4/4 donor and its first of two mono tracks.
- **Native sound** stays in its own app. Store a GarageBand Library path or the basename of a trusted LMMS workspace XPF. Audition after loading. Check the instrument and mix before refreshing stems. The export requires a full mix that can be reconstructed, including the original mute and solo states. Temporarily undo paired routing as needed, then restore it. Repeated collection replaces linked prints in the new revision. Refresh after native sound changes, which cannot all be detected. Unverified or stale linked prints are blocked from ordinary mix transfers.
- **Recovery** starts with inspection. If a native write is uncertain, check both apps before retrying. A changed project token, renamed track or moved clip can require relinking. Connection options let you disconnect without touching either app. The previous revision keeps the links and collected audio. A history of song files is not a backup of unsaved native plug-in settings.

## Unified MCP

Enable `snoop.session` with `snoop_enable_toolset`. All 14 operations take `songId` and `revision`. Inspect returns local arrangement and mix advice without a model call. Set `live` to true to obtain the project pair, inventory digest, track mappings and clip review digests. Native writes require approval. A new revision invalidates earlier proposals.

| Operation suffix after `snoop_session_` | Purpose |
| --- | --- |
| `inspect`, `preview`, `watch` | Read the session, review an input, sample timing |
| `bind`, `disconnect` | Save or retire a versioned connection |
| `snapshot`, `extract`, `import` | Copy a saved GarageBand project, extract LMMS MIDI, bring back reviewed media |
| `notes` | Pull, push, or sync a one-sided change with a reviewed digest |
| `mix`, `preset` | Route one player, set native levels, request the mapped sound |
| `tempo`, `settings`, `transport` | Align constant tempo, set a supported GarageBand meter or key, cue and control playback |

## Verification boundary

The 24 December local preview passed native LMMS bridge checks, including refusal of stale project and clip writes, an editable clip pull using a GarageBand fixture, three mix and stem reconstruction passes, and virtual-device recovery drills. The mounted desktop image passed its offline, signature, WebView and scoped access checks with 372 tools. GarageBand UI and controller tests used fixtures. The preview is ad hoc signed. Qualify paired playback with actual instruments and owner permissions before relying on it in a performance. Distribution review, notarization, licensed installs and owner acceptance are separate.
