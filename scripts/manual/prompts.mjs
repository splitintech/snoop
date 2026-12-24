// Editor-written everyday language. Each example points to a real tool, checked at build time.
export const prompts = [
  [
    "Getting oriented",
    "Start with requests that read the current state. Ask for missing details before trying a change.",
    `
Find a feature|What can you do on this Mac with the tools available right now?|snoop_capabilities
Find a session|List my saved songs with the latest revision number for each one.|snoop_list_songs
Read a revision|Show me the tracks, tempo changes and key of revision 2 of my song. Ask me for the ID first.|snoop_inspect_song
Check a request|I have a receipt ID. Did the job finish, fail or stop for review?|snoop_status
Check the Mac|Check GarageBand access without prompting for permission or opening a project.|gb_check_permissions
Check the editor|Can you find LMMS and its factory libraries here? Report missing pieces.|lmms_environment
Check the controller|Which MIDI inputs and outputs are available? Identify the performance port.|akai_midi_ports
Plan a revision|Read my latest revision and propose a new copy with a different title. Stop at the plan.|snoop_plan`,
  ],
  [
    "Your keyboard and first take",
    "Use the MPK mini IV over USB. Confirm the port name before recording. Keep other MIDI listeners quiet.",
    `
Detect|Can you see my MPK mini IV? Which endpoints are missing?|akai_detect_mpk
Separate two ports|Show the musical inputs apart from the DAW control inputs.|akai_midi_ports
Test a knob|Monitor the control port while I turn one knob. Report the messages without dispatching actions.|akai_listen_controls
Keep a take|Capture 16 seconds from my selected MPK port into the latest song. Keep the raw take too.|snoop_capture_from_akai
Inspect a file|Read my exported MIDI file. Which channels and tracks contain events?|akai_read_midi_file
Test transport|Check the DAW port first. Ask before sending a single stop message.|akai_transport
Stop stuck notes|Show me the exact MIDI output you will silence before sending panic.|akai_midi_panic
External hardware|I have a USB cable only. Explain what I would still need to test a five-pin DIN output.|akai_settings_guide`,
  ],
  [
    "Choosing a sound",
    "A patch gives an instrument its sound. A preview plays it briefly. A recording keeps the performance.",
    `
Use my synth|Keep the sound on my selected GarageBand track. Interpret “tun tun tun tu tu tu” as a short preview. Ask about timing first.|gb_play_sequence
Keep the melody|Use my own MIDI file with the current sound. Tell me which part you will preview. Do not record.|gb_play_midi_file
Browse quietly|Show soft synth leads from the local GarageBand patch catalog. Leave the track alone.|gb_sound_palette
Search the Library|Search the selected track’s Library for electric piano. Show me the exact matches first.|gb_library_search
Pick a patch|Keep the existing notes. Ask before switching the selected track to the exact patch I chose.|gb_set_sound
Find a control|Which Smart Controls can I adjust on this track? Show the current values.|gb_list_smart_controls
Inspect a plug-in|Which instrument Audio Units are registered here? Group them by maker.|gb_list_plugins
Compare presets|Rank the presets visible in my open Akai instrument for this section. Explain the top three.|sic_search_presets`,
  ],
  [
    "GarageBand recording and editing",
    "Name the saved project and track, and keep the relevant editor visible. Stop if the selection changes.",
    `
Read the target|Which GarageBand project is open, and which track is selected?|gb_list_tracks
Inspect transport|Read the playhead position and tell me whether playback or recording is active.|gb_transport
Rehearse a range|Show me how to loop the rehearsal section. Ask for the start and end bars before enabling it.|gb_set_cycle
Count in|Check the count-in switch and propose enabling it for my next take.|gb_set_count_in
Record separately|Record the performance I supplied onto a new software instrument track. Confirm the target first.|gb_record_notes_to_new_track
Find a region|List the visible regions in this arrangement. Tell me if you cannot see the one I named.|gb_list_regions
Nudge one note|In the open piano roll, identify the selected note. Show the exact move before changing it.|gb_move_piano_note
Check a loop|Find percussion loops by keyword and show which matches I can inspect before adding one.|gb_search_loops`,
  ],
  [
    "LMMS notes and arrangement",
    "Give the saved project, the track name, the time range and a fresh output name. Verify where numbering starts.",
    `
Find the notes|Read my bass track clip by clip. Explain which bar the first clip starts on.|lmms_get_notes
Change register|Move the bass track up one octave within the chosen bar range in a project copy.|lmms_transpose_notes
Adjust timing|Apply a subtle human feel to my saved take. Use a fixed seed so I can compare versions.|lmms_humanize
Stay in key|Check my chosen scale against this part. Ask before moving any outside notes.|lmms_scale_lock
Compare sections|Show me where clips overlap and where there are empty bars in the arrangement.|lmms_inspect_arrangement
Extend a section|Copy the section I select to the end of a new version. Keep the original arrangement intact.|lmms_copy_section
Review density|Which sections are busiest? Explain what your energy estimate measures.|lmms_energy_curve
Check a project|Look for missing samples or silent tracks before I try rendering this file.|lmms_validate_project`,
  ],
  [
    "Drums, loops and samples",
    "Identify a source file you own or have permission to use. Give the output tempo, format and destination when relevant.",
    `
Build a kit|Map the drum samples I supplied to a new kit. Show the pad assignments before writing it.|lmms_create_drum_kit
Layer sounds|Combine my two kick recordings in a new file. Ask me about gain and offset first.|lmms_layer_drum
Find a loop|Find likely loop points in my WAV. Return candidates without editing it.|lmms_find_loop_points
Stretch a take|Match this recorded loop to the project tempo. Write a separate output file.|lmms_time_stretch
Trim for pads|Trim silence and match peaks on my separate WAV hits. Show the output names first.|lmms_export_one_shots
Organize a sample|Tag this sound with the instrument and mood I provide. Tell me where the metadata will go.|lmms_tag_sound
Inspect a break|Explain how you would slice and rearrange this drum break before processing anything.|lmms_chop_break
Prepare a game loop|Make a loopable copy of my own ambience recording. Keep the unprocessed WAV.|lmms_prepare_loop`,
  ],
  [
    "Mixing and automation",
    "Describe what you hear, name the track and distinguish a static adjustment from a change over time.",
    `
Read the mix|List volume, pan, mute and solo for each GarageBand track.|gb_get_mix
Fix a balance|Move only my named track slightly left. Ask which numeric range GarageBand uses first.|gb_set_track
Inspect effects|Show the effects on this LMMS project and where each one is routed.|lmms_inspect_effects
Group channels|Route these percussion tracks to a common mixer bus in a copy. Preserve the other routes.|lmms_route_mixer_bus
Draw a fade|Propose an editable volume fade across the last section of my LMMS track.|lmms_automate_track
Try a filter|Explain how a gentler low-pass setting would affect this part. Leave the project unchanged.|lmms_set_filter
Read live controls|Inspect parameters exposed by the current LMMS instrument before editing them.|lmms_live_parameters
Compare exports|Compare my two authorized renders for loudness and spectral balance. Tell me where they differ.|lmms_compare_to_reference`,
  ],
  [
    "A shared song in two apps",
    "Use Sessions after launching with the local bridge. Confirm both native projects before changing either one.",
    `
Link tracks|Inspect both projects. Match only the tracks I choose and let GarageBand play the linked part.|snoop_session_bind
Avoid doubling|Tell me which app is playing my bass part. Propose muting the other copy.|snoop_session_mix
Align tempo|Read both tempos. If the song has one constant tempo, propose matching it in both apps.|snoop_session_tempo
Monitor drift|Measure the gap between the two playheads. Include the uncertainty in your reading.|snoop_session_watch
Recover|After checking sustained drift, stop and cue both projects at the reviewed bar. Wait before resuming.|snoop_session_resync
Keep an edit|Compare the linked LMMS clip with my saved part. Pull the reviewed notes into a new revision.|snoop_session_notes
Preserve a sound|Inspect a saved GarageBand copy for a region I can bring into my shared song.|snoop_session_preview
Unlink|Show which linked material would be dropped from a new disconnected revision. Keep the old one.|snoop_session_disconnect`,
  ],
  [
    "Akai software and MPC workflows",
    "Installation, controller mapping, open projects and audible output are separate checks. Finish licensing in the vendor app.",
    `
Installation|What is installed from inMusic, and what is only in my Downloads folder?|inmusic_inventory
Next step|Check my setup and list what still needs my intervention. Do not sign in or install software.|inmusic_verify_setup
Check edition|Identify the installed MPC edition before we try its controller mapping.|mpc3_detect_edition
Read mapping|Show the expected MPK controls for MPC Beats. Which ones still need a physical test?|mpcbeats_controller_map
Inspect a program|Read my drum program and list samples assigned to each pad.|akai_read_drum_pads
Validate a project|Check my MPC project for missing references before trying to open it.|akai_check_mpc_project
Prepare a transfer|Prepare a bundle for MPC from the parts I choose. Tell me if I exceed the transfer limits.|snoop_send_to_mpc
Verify sound|On my test project, ask before starting playback. Measure only MPC Beats and stop afterward.|mpcbeats_verify_playback`,
  ],
  [
    "Music jobs and saved takes",
    "Use Music for optional audio services. Verify the provider, destination, budget and permissions before each submission.",
    `
Find an engine|Show configured music providers and which ones still need a readiness check.|snoop_music_providers
Check constraints|What input types, duration limits and cost controls does my selected provider expose?|snoop_music_capabilities
Plan a request|Prepare a short instrumental brief for a product demo. Show the destination and cost limit. Wait for approval.|snoop_music_generate
Check a reference|Is the approval for this exact excerpt, destination and request still active?|snoop_music_reference_status
Track a job|Check this music job ID and tell me whether there is a local file I can inspect.|snoop_music_status
Manage cost|Show my usage records. Separate known costs from jobs with unknown charges.|snoop_music_usage
Keep a favorite|Mark the reviewed take as a favorite. Leave the other takes available.|snoop_music_favorite
Place a clip|Put my verified take at the chosen bar in a fresh song revision. Confirm the clip and title first.|snoop_music_import`,
  ],
  [
    "Exports, review and delivery",
    "Specify the artifact you need. A project, editable MIDI, an audio mix and per-track stems serve different purposes.",
    `
Editable handoff|Prepare a new LMMS project with my saved notes and committed audio. Report what transferred.|snoop_send_to_lmms
GarageBand handoff|Open a new GarageBand project from my MIDI parts. Tell me which audio will be left behind.|snoop_send_to_garageband
Capture a mix|Collect the named GarageBand project’s mix and isolated tracks. Report the reconstruction result.|snoop_collect_from_garageband
Render a copy|Export a mix from the revision I choose. Give me the job ID and the final output location.|snoop_export
Check the master|Which parts will be heard in the final master? Flag missing, muted or duplicated parts.|snoop_master_review
Finish my song|Use only the reviewed revision and settings. Request approval before writing the final WAV.|snoop_master
Check output|Read the duration, sample rate and channels of my exported audio file.|gb_audio_info
Prepare a game asset|Show the loop and delivery options for my project. Wait for my format choice before export.|lmms_export_game_audio`,
  ],
  [
    "Troubleshooting by observation",
    "When the answer is unclear, ask for a readback. Keep the source intact and change one condition at a time.",
    `
Silence|Which GarageBand track is selected? Check mute, solo and the current mixer values.|gb_get_mix
Missing control|Inspect the visible GarageBand controls and report where the expected button is missing.|gb_ui_snapshot
Wrong language|Check whether the current GarageBand language supports this automation.|gb_language_check
Stuck MIDI|Stop Snoop playback and release held notes in GarageBand. Ask before sending anything.|gb_all_notes_off
Import failure|Inspect my MIDI file’s tracks and timing map before trying another import.|gb_midi_info
Stale link|Reinspect my shared session. Report identity changes and conflicts without overwriting them.|snoop_session_inspect
Failed job|Read this receipt and explain the last confirmed step. Do not submit the job again.|snoop_status
Missing instrument|Find registered Akai instrument candidates and explain which still need setup.|akai_studio_instruments`,
  ],
  [
    "From rough ideas to a brief",
    "Try the same question at different levels of detail. Give the model room to ask you about missing choices. For the first pass, request an explanation or a plan.",
    `
By feel|My recorded part feels too rigid. Which timing and velocity changes would help? Explain without editing.|lmms_humanize
By constraint|Preserve the pitch and rhythm of my take. Suggest a subtler dynamic shape and show which settings you would use.|lmms_shape_performance
By reference|Explain the differences in level and timing between my first take and my second. Use only the two files I supplied.|gb_compare_audio
By harmony|Explain the scale I selected and the meaning of its diatonic chords. Keep this as a theory lesson.|lmms_music_theory
By role|Explain which existing tracks should carry rhythm, bass and harmony. Ask me before assigning roles.|lmms_set_track_role
By style|Show the musical defaults and sound choices of a saved persona. Which settings can I adjust?|lmms_describe_persona
By arrangement|Outline a quieter opening and a denser ending for my own sketch. Let me choose the sections first.|lmms_arrangement_plan
By variation|Explain how I could vary my own motif without losing its identity. Stop at suggestions.|lmms_develop_motif`,
  ],
  [
    "Tabs, scores and recordings",
    "Start with material you created or have permission to use. Inspect the source first. Recognition can miss events, string assignments and spacing.",
    `
Guitar photo|Read my six-line guitar tab photo. Show the recognized spacing and wait for me to correct any mistakes.|gb_image_to_tab
Checked tablature|Convert my corrected six-string text tab to a new MIDI file. Keep only the part I supplied.|gb_tab_to_midi
MusicXML|Import my own partwise MusicXML file as MIDI. Show me where the new file was saved.|gb_score_to_midi
Score structure|Which fields go in a GarageBand score specification? Explain the required sections.|gb_score_spec_schema
Validation|Check my existing score object and tell me which fields I need to correct.|gb_validate_score_spec
Visual review|Show my score section as a grid so I can review it before export.|gb_score_preview
From my recording|Check for the optional local transcription tools before analyzing my own recording. Flag uncertain results.|gb_transcribe_audio
Lyrics check|Use the optional local model to compare the words I supplied with my own vocal take. Report mismatches.|gb_check_lyrics`,
  ],
  [
    "Performance and monitoring",
    "Name the target application, controller or plug-in instance explicitly. Test routing with the speakers low and one listening destination.",
    `
MIDI control|Review a single controller change for the selected synth. Explain which parameter might respond.|gb_send_cc
Bend wheel|Explain how the selected instrument’s bend range affects a normalized pitch-bend value.|gb_pitch_bend
Hardware patches|Show the intended MIDI port, channel and program number before changing the external sound.|akai_send_program_change
MPC pad tuning|Read my existing program. Which sample zones and pitch ranges are assigned?|akai_read_keygroup_zones
Choose an instance|List connected Droplets plug-in instances. Stop if the destination is ambiguous.|akai_droplets_list_instances
Read the queue|Which performances are waiting in this Droplets instance? Give me their IDs.|akai_droplets_list_fugues
Stop one item|Prepare to cancel only the named queued performance in the chosen instance. Leave the rest alone.|akai_droplets_cancel_fugue
Control fault|Read GarageBand’s visible MIDI controller selection. Do not open settings or change any value.|gb_midi_controller_status`,
  ],
  [
    "Review, reuse and archive",
    "Build a record of what you tried. Ask for measurements and previews, then make your own listening decision.",
    `
Sound library|Build a local catalog of my workspace sounds. Explain what gets indexed before saving.|lmms_build_sound_catalogue
Visual timeline|Create a local timeline page for this project so I can inspect the sections outside the editor.|lmms_build_timeline_page
Audition page|Prepare a local comparison page for the takes I choose. Do not publish anything.|lmms_build_audition_page
Listener notes|Read the feedback I saved for this audition. Separate ratings from comments.|lmms_read_feedback
Preference|Show me how a saved preference could affect future rankings. Wait for confirmation before saving it.|lmms_remember_taste
Re-rank|Rank my existing candidates again, giving arrangement more weight than the other criteria.|lmms_rank_candidates
Missing file|Propose relinking this saved sample clip to the replacement file I chose. Keep all other clips intact.|lmms_edit_sample_clip
Recovery|Show which earlier Snoop edit is still recoverable. Write a new output only after I choose a version.|lmms_undo`,
  ],
];
