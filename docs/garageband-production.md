# GarageBand projects, scores and local audio models

Build the helper binaries with `npm run build:helper` and the servers with `npm run build`. The default workspace is `~/Music/Snoop/garageband`. Use `GARAGEBAND_MCP_DIR` for a different root. The production tools resolve inputs inside that root. Keep the workspace private.

## Compose offline

1. Call `gb_score_spec_schema` with `{"template":{"genre":"pop","key":"C major"}}`. The result includes a Song JSON arrangement. Omitting the template returns the original Snoop score example.
2. Pass the arrangement as `spec` to `gb_validate_score_spec` and inspect the returned issues. Send it as `song` to `gb_score_preview` with an exact section name and optional `maxBars`.
3. Call `gb_score_spec_to_midi` with `spec` and a fresh `filename` ending in `.mid`. To audition structure without opening the app, call `gb_render_draft` with `song` and a fresh WAV filename. The Mac General MIDI synth renders instrument parts. The draft omits audio regions and uses different patches from GarageBand.

## Prepare and build a project

* `gb_inspect_stem` measures local audio. `gb_prepare_stem` writes a new PCM WAV in `stems/`, checks duration and reports the estimated tempo. With the built-in processor, install ffmpeg on PATH. Supply `from_bpm` if detection is uncertain, set `to_bpm` and optionally set `semitones` and `rate`. Specialized modes use the optional worker.
* `gb_save_copy` copies a clean saved project into `donors/`. Save pending edits first. For an untitled project this uses Save As and leaves the saved project open. Use a new short name such as `Study.band`. Snoop checks the project data and refuses links, oversized packages and occupied destinations.
* `gb_inspect_band_file` reports tempo, audio placements and MIDI regions. `gb_band_plan` converts section-relative audio clips into absolute placements for 4/4 projects. `gb_build_band_file` takes the donor path, an output filename and the audio placements. It also accepts named MIDI replacements. Use `dry_run` before making a new copy in `bands/`. Use an expendable GarageBand donor with suitable audio tracks. Only known record layouts are supported. Inspect and open the result before relying on it.
* `gb_new_project_from_audio` combines mapping, separation, guide MIDI, eight mono audio tracks, paired stereo placements and opening the result. Use `{"path":"take.wav","filename":"Study.band","dry_run":true}` to inspect the sequence. Execution needs an enabled model worker, no open project, an English GarageBand session and owner approval in the host. On interruption inspect the current project and any intermediate files before running another action.

## Optional local workers

Snoop uses the JSON-lines interface of [gb-mcp at the pinned revision](https://github.com/svedki/gb-mcp/tree/72acd9ed1059ebe95aa44fdcb84e5e656bc4f1da/models). No engine, model weight, Python environment or download script ships with Snoop. Review each model's terms and install the desired engines separately in trusted directories. The upstream project flags MuLaCover output for non-commercial use.

| Owner environment | Meaning |
| --- | --- |
| `SNOOP_ENABLE_GB_MODELS=1` | List the seven optional model operations. |
| `SNOOP_GB_MODELS_DIR` | Absolute path to the pinned checkout's `models` directory containing `gbmodels/server.py` and `.venv/bin/python`. |
| `SNOOP_GB_ENGINE_DIR` | Absolute directory containing optional `ace-step`, `mulacover`, `sections` or `roformer` folders, each with its own `.venv/bin/python`. |

Set these in the environment of the launching process. A Finder launch may have a different environment from Terminal. If you use `SNOOP_GB_TOOLSETS` include `models`. Caller arguments cannot select executables. Offline flags are passed to the model libraries. Treat configured Python environments as trusted local programs with the owner's file access.

* `gb_separate_stems` divides a workspace recording into four stems. `gb_check_lyrics` compares supplied lyrics against the vocal part. `gb_transcribe_audio` uses a map and the stems to produce a draft with notes, chords and drums.
* `gb_infill` replaces melodic parts in a specified section. Keep the original song and validate the returned JSON. More than one candidate uses a local ranking model.
* `gb_generate_audio_examples` searches the installed ACE-Step examples. `gb_generate_audio` starts a job for a new WAV under `gen/`. For example, try `{"engine":"ace_step","task":"text","caption":"soft piano","duration":12,"filename":"idea.wav","dry_run":true}`. Poll `gb_generate_audio_status` with the returned `job`, or omit it to list jobs. Keep the same host running. Check the final state and output file separately from the host's submission receipt.

The repository tests exercise a local fixture worker and synthetic audio. They establish the protocol, file handling and error paths. Model quality and real GarageBand UI behavior require separate qualification.
