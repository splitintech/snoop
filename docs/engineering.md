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
