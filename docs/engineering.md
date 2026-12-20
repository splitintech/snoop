# Guarded GarageBand and MPC Beats workflows

These seven operations run through the normal tool registry and approval checks. Test with expendable copies. Use the foreground English-language app, dismiss unrelated dialogs and stop recording and playback. Refresh the Accessibility tree after each change. Match exact labels, titles and paths. Hidden controls, an opaque instrument canvas, an unexpected sheet or ambiguous rows can prevent automation. If an operation reports an uncertain result, inspect the session and any open dialogs before taking further action. A native app may already have applied part of the change.

## GarageBand

Supply `project`, `projectPath`, `track` and `trackName` from the current document and the single selected track. Use `null` for the path only when the app reports no path. Inspect `gb_ui_snapshot` for paths in the current Accessibility tree. Coordinates are screen points.

1. To move an existing note, open Piano Roll and locate the visible editor and one labeled note. Call `gb_move_piano_note` with `editorPath`, `notePath`, `expectedNote`, `from` and `to`. Both points have `x` and `y`. Start at the note center and choose an empty destination inside the grid. The handler rechecks the layout before dragging and reads back the new center. Verify the intended pitch, timing and snap behavior in the editor.
2. To change a software instrument, inspect `gb_list_plugins` and open Smart Controls. Pass the registered `manufacturer` and `instrument`, the visible `slotPath` and the current `expectedSlot` to `gb_insert_audio_unit`. The menu group defaults to `AU Instruments`. Use `Audio Units` or supply the optional `format` when required by the observed menu hierarchy. The operation replaces an instrument and requires destructive approval. Inspect the result before playing.
3. Use `gb_audition_audio_unit` with the same project, track, manufacturer, instrument and slot path. The defaults are MIDI note 60 and velocity 40. Verify monitoring and audio levels first. The handler verifies the current slot and checks for a signal during the bounded audition.

## MPC Beats

Obtain `windowTitle` from `mpcbeats_ax_probe` and supply it to every operation. Use a fresh project for imports. Standard macOS File menus and file panels must be exposed to Accessibility.

1. Show the MIDI Learn preset selector. Pass its current `expected` value and the exact MPK mini IV `mapping` name to `mpcbeats_activate_mapping`. It checks the new preset. Test physical buttons and pads separately.
2. For a Snoop export, use `mpcbeats_import_bundle` with the workspace `folder`, the export's `manifestSha256`, `confirmFreshProject: true` and one unique visible name per part in `midiTracks`. The handler validates MIDI, WAV files, checksums and alignment, then imports through the app and checks new rows. A missing row stops the import. Check timeline placement, channels and routing by eye and ear. Retain the original files.
3. For an existing native project, use `mpcbeats_open_project` with a workspace `file` ending in `.xpj`, its `sha256` and the exact `openedTitle` including the filename stem. Use only a trusted disposable copy with its supporting media. Opening an XPJ and importing a MIDI/WAV bundle are separate operations.
4. Use `mpcbeats_verify_playback` for an idle session. The optional `ms` duration ranges from 500 to 8000 and defaults to 3000. Check the Play and Stop states after the run and confirm audible playback in person.

## Output checks and qualification

The meter requires existing macOS Screen & System Audio Recording access in addition to the app permissions. ScreenCaptureKit filters to the selected application and process. The helper consumes audio buffers in memory and returns aggregate measurements. It does not save audio, read the microphone or store frames. Stop unrelated sound in that app before measuring. A silent output, excessive idle level or a brief click fails the check. A signal in the app cannot prove what reached the speakers, the active patch or the quality of the mix.

The [live release procedure](release.md) still requires a manual piano-roll edit, witnessed MPC import and listening. Its three sessions and the owner's review cannot be replaced with these commands or a rehearsal.

## Supervised checks

Use a private test account or disposable projects. Keep personal sessions closed. These commands run separate servers from Terminal, so permission attribution may differ from Snoop.app. In Studio, open **Check devices** to see the app's Accessibility, Automation and screen capture status. Opening Recording Settings leaves the grant to the owner. An available preflight status alone cannot prove the separate meter process received a signal.

### MPC Beats setup

Supply your own trusted Akai media, independently verified Apple team identifier and bundle identifier. For an image or package, also supply its trusted SHA-256 digest. The command verifies without installing by default.

```sh
npm run setup:mpcbeats -- --source "/absolute/path/MPC Beats.dmg" \
  --team "$VENDOR_TEAM" --bundle "$VENDOR_BUNDLE" --sha256 "$VENDOR_SHA256"
```

* For a signed app bundle, pass its absolute path and omit `--sha256`. To install a verified app copy, add `--install --destination "$HOME/Applications"` using an existing directory. Snoop creates a new private subfolder and verifies the installed copy. Set `MPC_BEATS_APP` to the reported absolute app path before launching Snoop or qualification. A copy inside a mounted image is temporary.
* For a signed installer package, `--install` opens macOS Installer for review. Check the publisher, selected components and destination before authorizing it. Quit Installer to allow the image to detach. Closing Installer alone never counts as success. Run the verification command again against the resulting `MPC Beats.app`. No vendor account, license or privilege is supplied.
* Images mount read-only. Use a single top-level MPC Beats app or installer. If the layout differs, supply the verified application or installer directly. Snoop leaves quarantine and Gatekeeper in place.

### Controller, note and instrument

1. Run `npm run qualify:preflight`. Check the five port counts, the app paths and the physical music endpoint. For `npm run qualify:akai -- --live --din-usb --return-port "RETURN INPUT"`, use only an isolated interface wired from DIN Out, set DINsrc to USB and confirm the preset and transport mode on the controller. See [the controller guide](mpk-mini-iv.md) for setup. The recording, transport and DIN return use separate checks. A virtual port cannot qualify a connected device.
2. With no open GarageBand documents, run `npm run qualify:garageband -- --live --controller --native`. The runner creates its own MIDI project. It checks controller selection, key, meter and tempo. Inspect the displayed controls before entering each operation's JSON. Type `RUN` only after reviewing each change and return focus to GarageBand within five seconds.
3. For the note move, supply the fields described above plus `musical`. An example of that field alone is `{"before":{"pitch":"C4","position":"1:1:000"},"after":{"pitch":"C#4","position":"1:2:000"}}`. Use exact strings exposed for this note in the app. The handler rechecks pitch and time before the drag and verifies both after it. A direct call without `musical` reports only geometric movement and `musicalVerified: false`. If GarageBand exposes no such values, inspect the result manually and leave the automated check unresolved.
4. Select a different, uniquely named registered instrument. The runner separately confirms replacement and audition, then verifies the original MIDI, mix, aligned stems and restored solo state. Confirm actual listening independently of the measured signal.

### MPC Beats import and playback

Run `npm run qualify:mpcbeats -- --live --native` in a fresh foreground session with MIDI Learn available. The runner prepares eight tracks and two aligned WAVs. Review mapping, import and playback independently. The operator must also confirm that playback is audible and that the tones begin one second apart.

The strict import uses `verifyPlacement: true`. Each named arrangement row must expose one unambiguous clip start at bar one, beat one and tick zero. The WAV itself contains leading silence. Browser items and the playhead are insufficient. Use `mpcbeats_ax_probe` with `expectedTracks` for read-only reinspection. With strict placement disabled the import reports `placementVerified: false` and requires manual inspection.

Save a new `Qualification.xpj` in the printed test folder and open a new empty session before the final prompt. The runner reopens that file through the native dialog, checks its bytes and project title, and rechecks the same arrangement starts. If the app hides these controls, use the ordinary supervised import without `--native` and record the limitation separately.
