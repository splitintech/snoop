// Each row pairs terms a musician might say with the distinction that affects the result.
export const glossary = [
  [
    "Pitch and harmony",
    `
Note|A musical event with a pitch, start and length. A MIDI note also carries velocity.
Pitch|How high or low a sound is. Frequency measures its rate of vibration.
Hz|Hertz, or cycles per second. Under standard tuning A4 is 440 Hz.
Pitch class|A note name independent of register. All the Cs share a pitch class.
Sharp / flat|A sharp (#) raises by one semitone. A flat (b) lowers by one.
Natural|The unaltered letter name. In a note field, type the letter and octave.
Enharmonic|Two spellings for one pitch in equal temperament, such as C# and Db.
Semitone|One step between neighboring piano keys, including the black keys.
Whole tone|Two semitones. Also called a whole step.
Octave|A distance of twelve semitones. Moving up one octave doubles frequency.
Interval|The distance between pitches. A perfect fifth spans seven semitones.
Cent|One hundredth of a semitone. Useful for small tuning changes.
Root / tonic|The root names a chord. The tonic is the home pitch of a key.
Scale / mode|A collection of pitches and its pattern around a tonal center.
Key|The pitch center and tonal framework. Changing a key label may leave notes untouched.
Major / minor|Common tonal qualities. Their thirds above the root differ by one semitone.
Chord / triad|A group of notes heard together. A triad has three distinct chord tones.
Inversion|A chord with a chord tone other than the root at the bottom.
Voicing|How the notes in one chord are distributed across registers.
Transpose|Move pitches by a specified interval while preserving their relative distances.`,
  ],
  [
    "Time and performance",
    `
Tempo / BPM|The speed measured in beats per minute. Name the beat unit if it is ambiguous.
Bar / measure|A span of beats defined by the time signature.
Meter|How beats are grouped. In 4/4 a bar contains four quarter-note beats.
Beat / pulse|The recurring time unit you count or tap along with.
Downbeat|The first beat of a bar.
Subdivision|A smaller division of a beat, such as two eighths per quarter note.
Rest|An interval with no new note. Sustained or reverberating sound can remain.
Tie|Joins durations of the same pitch into one held note.
Triplet|Three equal events in the time normally taken by two of the same value.
Swing|Uneven spacing of alternating subdivisions. Ask how the tool measures it.
Syncopation|Emphasis away from the expected strong beat.
Groove|The combined feel of timing, accents and articulation.
Quantize|Move timing toward a grid. Keep an uncorrected take for comparison.
Humanize|Introduce controlled variation in timing or velocity.
Velocity|How strongly a key is struck. Instruments may change tone as well as volume.
Gate length|How long a note stays on before release, relative to the available time.
Legato / staccato|Connected playing versus short, detached attacks.
Accent / ghost note|A stronger emphasis versus a quiet supporting hit.
Pickup|A lead-in before a main downbeat. Leave space at the start of the capture.
Tempo map|A series of tempo changes at known positions in the song.`,
  ],
  [
    "MIDI and controllers",
    `
MIDI|Performance and control messages. An instrument turns the events into sound.
Note on / note off|Messages that start and release a pitch. Note on with velocity zero means release.
Channel|One of 16 logical MIDI streams per port. Verify any tool’s numbering convention.
Port / endpoint|Where messages enter or leave an app, virtual device or keyboard.
CC|Control Change. A numbered message for a knob, pedal or other control.
Mod wheel|A performance control often mapped to CC 1. Its effect depends on the patch.
Sustain|Usually CC 64. A held pedal can keep a note sounding after the key is released.
Pitch bend|A continuous pitch offset. The receiving instrument sets its audible range.
Aftertouch|Pressure data sent after a key is pressed, if the controller and patch support it.
Program change|A request to select an instrument program. Bank and numbering vary by device.
Mapping / MIDI learn|A link between an incoming message and a software parameter.
Transport|Commands such as play, stop, record and cue. Separate from musical notes.
MMC|MIDI Machine Control. A device may use it for transport instead of ordinary CC.
USB / DIN|A computer connection versus a dedicated MIDI cable. Each path needs its own test.
DAW port|The controller endpoint intended for control-surface messages.
PPQ|Pulses per quarter note. A timing resolution used in MIDI files and song data.
Tick|One unit of timing resolution. Specify which file or app supplies the grid.
GM|General MIDI. A conventional set of instrument and drum assignments.
Panic|A request to release held notes. Stop the event source too if it keeps sending notes.
SMF|Standard MIDI File, typically .mid. It stores events and can include timing metadata.`,
  ],
  [
    "Sessions and arrangement",
    `
DAW|Digital audio workstation. GarageBand and LMMS each manage a native project.
Song|Snoop’s shared musical data with tracks, events, timing and revision history.
Part / lane|One musical component in the shared song, such as a bass or percussion part.
Track|An instrument or audio channel in a native project. Link it to the intended part.
Clip / region|A bounded piece of audio or MIDI on the timeline.
Pattern|A reusable block of notes or beats that can appear at several positions.
Arrangement|The placement of parts, clips and sections over time.
Section|A named or selected span of the arrangement, such as a verse.
Motif / phrase|A recognizable musical idea or a longer unit of musical expression.
Arpeggio|Notes of a chord articulated separately.
Layer|One of several sounds used together for a fuller or more detailed result.
Take|One recorded performance or one returned audio result.
Revision|A saved version of a Snoop song. A new revision preserves earlier work.
Playhead|The current playback or editing position on a timeline.
Cycle / loop|A repeating range of the timeline, or a reusable clip of sound.
Count-in|Beats heard before recording begins.
Metronome|A click used as a timing reference.
Cue / seek|Move to a specified position. Check if the operation also starts playback.
Drift|The measured difference in playback position as two apps run.
Latency|Delay between an event and hearing or measuring its result.`,
  ],
  [
    "Instruments and synthesis",
    `
Patch / preset|Saved sound settings for a particular instrument. Samples may be required separately.
Plug-in|An instrument or processor loaded inside a compatible host.
Audio Unit / AU|A macOS plug-in format. An AU can be an instrument or an effect.
VST3|Another plug-in format. Snoop’s optional LMMS rendering path needs separate setup.
Synth|A synthesizer that creates a sound using oscillators or other sound sources.
Oscillator|A repeating signal source that can supply a pitched tone.
Waveform|A representation of signal amplitude over time.
Wavetable|A collection of wave shapes that a synth can move between.
Sampler|An instrument that maps recorded sound to keys or pads.
Sample|A recorded sound used as material, or one measurement of a digital audio signal.
SoundFont|An instrument bank, often .sf2 or .sf3, with samples and playback instructions.
SFZ|A text format describing how sample files are mapped and played.
Keygroup / zone|An instrument mapping for a particular key range, sometimes split by velocity.
Pad|A physical trigger on a controller, or a sustained background sound. Specify which.
Envelope / ADSR|Attack, decay, sustain and release describe how a control evolves after a key press.
LFO|Low-frequency oscillator. It repeatedly varies a parameter such as filter cutoff.
Filter / cutoff|A way to shape frequency content and the point where the filtering becomes prominent.
Resonance|A boost near the filter cutoff. High values can create sharp peaks.
Smart Controls|GarageBand controls exposed by the current track and patch.
Drummer|GarageBand’s assisted drum track. A software drum kit uses a different workflow.`,
  ],
  [
    "Mixing and sound",
    `
Gain / fader|Gain adjusts signal level. A fader sets the channel’s contribution to a mix.
Pan|Placement between the left and right channels.
Mute / solo|Remove a track from monitoring, or isolate selected tracks for listening.
Mono / stereo|One channel versus two channels. Check how paired mono tracks are routed.
Bus|A shared signal path for processing a group of tracks together.
Send / return|Route some signal to a shared effect and bring its processed sound back.
Insert|An effect placed directly in the signal path.
Dry / wet|The unprocessed and processed portions of a signal.
EQ|Equalization. Change the balance of selected frequency ranges.
Low-pass / high-pass|Reduce frequencies above or below the chosen cutoff, respectively.
Compressor|Reduces level differences according to threshold, ratio and timing settings.
Limiter|A processor used to restrain peaks. Check the rendered output for overshoots.
Reverb / delay|A sense of space from reflections, or distinct delayed repeats.
Automation|Stored changes to a parameter over time.
Clipping|Distortion from exceeding an available signal range.
Headroom|Space between the current peak and a chosen limit.
dB / dBFS|Decibels measure level ratios. The full-scale digital reference is 0 dBFS.
LUFS|A loudness measurement. Integrated LUFS summarizes an entire measured program.
True peak / dBTP|An estimate of peaks between digital samples, reported relative to full scale.
Phase|Relative wave timing. Misaligned duplicates can reinforce or cancel one another.`,
  ],
  [
    "Files and delivery",
    `
Workspace|A folder used by a Snoop tool for its inputs, copies and outputs.
Donor|A saved source project used to create a new copy with a known layout.
Render / bounce|Turn a project or performance into recorded audio.
Mixdown|A combined output containing the parts selected for playback.
Stem|An isolated track or group rendered as audio, ideally aligned to the same origin.
Reconstruction|Combine aligned stems and compare the result with the reference mix.
Committed audio|Sound kept as an audio file so the source instrument need not be recreated.
Proxy|A linked representation of a source part. Avoid playing both at once.
Master|The finished output after the final processing and delivery checks.
Sample rate|The number of audio samples per second, such as 48,000 Hz.
Bit depth|The number of bits used for a sample in integer audio. It affects precision.
WAV / AIFF|Audio containers commonly used for uncompressed audio and editing.
FLAC|Lossless audio compression for smaller files without discarding sample data.
MP3 / OGG|Common listening formats. MP3 is lossy. Ogg is a container for different codecs.
.band|A GarageBand project package that can hold recordings and project state.
.mmp / .mmpz|LMMS project files, uncompressed and compressed respectively.
.xpf / .xiz|An LMMS instrument preset or a ZynAddSubFX instrument preset.
.xpj / .xpm|MPC project and program formats. A program can refer to separate samples.
One-shot|A discrete sound meant to play once when triggered.
Digest / SHA-256|A fingerprint of the exact data or artifact used for comparison and review.`,
  ],
  [
    "Snoop, software and AI",
    `
Prompt|An ordinary-language request. Models can interpret the same words differently.
Model profile|A saved choice of provider, endpoint, model and sharing preferences.
Tool mode|The model can propose structured operations through Snoop.
API / endpoint|A software interface and the address where requests are sent.
Provider / worker|A service that supplies a capability, or a process that performs a job.
Local / remote|Work done on this Mac versus work sent to another machine or service.
MCP|Model Context Protocol. An interface through which a compatible client can use tools.
Toolset|A named group of related operations exposed by an integration.
Schema|The rules for an operation’s inputs, including required fields and allowed values.
JSON|A structured text format. Object keys and string values need straight double quotes.
Receipt|The record for a request. Inspect the operation, input, status and result.
Job / queue|An operation that can finish later, and the list of work awaiting processing.
Approval|An owner decision for the exact action shown. Describing consent in chat is insufficient.
Opt-in|A feature the owner must enable before it becomes available to a session.
Bridge|The local connection for supported live operations in an open LMMS project.
AX / Accessibility|macOS access to exposed windows and controls. A hidden item may be unavailable.
Automation|In macOS settings, permission for one app to send events to another app.
Keychain|macOS storage for credentials. Use the settings interface to manage access.
SIC|Studio Instrument Collection. Preset discovery depends on what its window exposes.
Fugue|A queued unit of performance data in the optional Droplets integration.`,
  ],
];
