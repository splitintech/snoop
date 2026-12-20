// Ported from ZipseLu/lmms-mcp src/lmms_mcp/server.py at 7ebc3f48eae57199a31e3a80a42904889879216f (MIT).
// See THIRD_PARTY_NOTICES.md.
//
// Tracks and their sound: instrument and sample tracks, envelopes, the per-note filter, the
// arpeggiator and chord stacking. Every change is an edit: it reads one project and writes a new one.
import { TICKS_PER_BEAT, ProjectError, Song } from '../zipselu/model.mjs';
import { parsePitch } from '../zipselu/theory.mjs';
import { audioDuration } from '../zipselu/env.mjs';
import { helpers } from '../zipselu/tooling.mjs';

export function register(context) {
  const h = helpers(context);
  const { z, trackRef, sound, mixerChannel } = h;
  const beatInstrument = z.boolean().default(false).describe('True when track names an instrument of the beat editor (a drum kit row).');
  const volume = z.number().min(0).max(200);
  const pan = z.number().min(-100).max(100);

  h.edit('add_instrument_track', 'Add a melodic instrument track to the song: a synth, a sample played as notes, or a SoundFont. Choose the sound with one of instrument (plus params), preset, sample or soundfont; the default is TripleOscillator.', {
    name: z.string().min(1).max(100), ...sound, volume: volume.default(100), pan: pan.default(0),
    mixerChannel: mixerChannel.optional().describe('Existing mixer channel to route to (default 0, the master).'),
    newMixerChannel: z.boolean().default(false).describe('Create a mixer channel named like the track and route to it.'),
  }, async (song, { name, volume: vol, pan: p, mixerChannel: channel, newMixerChannel, ...choice }) => {
    const track = song.addInstrumentTrack(name, { volume: vol, pan: p });
    const info = await h.configureInstrument(song, track, { ...choice, fallback: 'tripleoscillator' });
    const routed = h.route(song, track, channel, newMixerChannel);
    return { track: track.getAttribute('name'), index: song.trackIndex(track), ...info, mixerChannel: routed };
  });

  h.edit('set_instrument', 'Change the sound of an instrument track: swap the plug-in, load a preset, replace the sample, or change parameters (params alone keeps everything else).', {
    track: trackRef, ...sound, beatInstrument,
  }, async (song, { track, beatInstrument: beat, ...choice }) => {
    if (!Object.values(choice).some(value => value !== undefined)) throw new ProjectError('Nothing to change');
    const target = song.findTrack(track, h.scopeOf(beat));
    return { track: target.getAttribute('name'), ...await h.configureInstrument(song, target, choice) };
  });

  h.edit('update_track', 'Change track settings. Only the values given change.', {
    track: trackRef, name: z.string().min(1).max(100).optional(), volume: volume.optional(), pan: pan.optional(),
    muted: z.boolean().optional(), solo: z.boolean().optional(), mixerChannel: mixerChannel.optional(),
    pitchCents: z.number().min(-6000).max(6000).optional().describe('Detune the whole track in cents (100 = one semitone).'),
    baseNote: z.string().max(6).optional().describe('For samples: the pitch at which the sample plays unchanged (default "A4"), for example "C4" for a recorded C4.'),
    beatInstrument,
  }, (song, { track, beatInstrument: beat, pitchCents, baseNote, ...settings }) => {
    const scope = h.scopeOf(beat);
    const target = song.findTrack(track, scope);
    song.updateTrack(target, { ...settings, pitch: pitchCents, baseNote: baseNote === undefined ? undefined : parsePitch(baseNote) });
    return song.describeTrack(target, song.trackIndex(target, scope), { scope });
  });

  h.edit('duplicate_track', 'Copy an instrument or sample track with its sound, effects and, optionally, its clips. Handy for layering: duplicate, then transpose_notes or change the instrument.', {
    track: trackRef, newName: z.string().min(1).max(100).optional(),
    withClips: z.boolean().default(true).describe('False copies the sound only, not the notes.'),
  }, (song, { track, newName, withClips }) => {
    const clone = song.duplicateTrack(song.findTrack(track), newName);
    if (!withClips) song.removeClips(clone);
    return { track: clone.getAttribute('name'), index: song.trackIndex(clone) };
  });

  h.edit('move_track', 'Move a track to another position in the song editor. Only the order on screen changes.', {
    track: trackRef, newIndex: z.number().int().min(0).max(999),
  }, (song, { track, newIndex }) => {
    song.moveTrack(song.findTrack(track), newIndex);
    return { tracks: song.tracks().map(t => t.getAttribute('name')) };
  });

  h.read('get_track', 'Everything about one track: instrument parameters, filter, effects and clips (bars count from 0).', {
    track: trackRef, beatInstrument,
  }, (song, { track, beatInstrument: beat }) => {
    const scope = h.scopeOf(beat);
    const target = song.findTrack(track, scope);
    return song.describeTrack(target, song.trackIndex(target, scope), { scope, detail: true });
  });

  h.edit('set_envelope', "Shape a track's sound over time with an ADSR envelope and an LFO. Target volume makes plucks (attack 0, hold 0, decay 0.3, sustain 0), pads (attack 0.8, sustain 1, release 1.5) or stabs; cutoff and resonance modulate the track filter (see set_filter), with amount as the depth.", {
    track: trackRef, target: z.enum(['volume', 'cutoff', 'resonance']).default('volume'),
    attack: z.number().min(0).max(20).optional(), hold: z.number().min(0).max(20).optional(), decay: z.number().min(0).max(20).optional(),
    sustain: z.number().min(0).max(1).optional(), release: z.number().min(0).max(20).optional(),
    amount: z.number().min(-1).max(1).optional().describe('Envelope depth; set to 1 when ADSR values are given and it was 0.'),
    lfoAmount: z.number().min(-1).max(1).optional().describe('LFO depth: tremolo on volume, wobble on cutoff.'),
    lfoSpeedHz: z.number().positive().max(1000).optional(), lfoWave: z.enum(['sine', 'triangle', 'saw', 'square', 'random']).optional(),
    beatInstrument,
  }, (song, { track, target, beatInstrument: beat, ...values }) => {
    const found = song.findTrack(track, h.scopeOf(beat));
    const stored = song.setEnvelope(found, target, values);
    return { track: found.getAttribute('name'), target, stored: Object.fromEntries(['att', 'hold', 'dec', 'sustain', 'rel', 'amt', 'lamt', 'lspd', 'lshp'].map(key => [key, stored[key] ?? null])) };
  });

  h.edit('set_filter', "Set an instrument track's per-note filter. Giving a type, cutoff or resonance switches it on.", {
    track: trackRef,
    filterType: z.string().max(30).optional().describe('lowpass, highpass, bandpass, notch, moog, sv_lowpass, rc_lowpass_24, vocal_formant and more; describe_plugin("filters") lists all.'),
    cutoff: z.number().min(1).max(14000).optional(), resonance: z.number().min(0.01).max(10).optional().describe('0.5 is neutral; above 2 is clearly resonant.'),
    enabled: z.boolean().optional(), beatInstrument,
  }, (song, { track, beatInstrument: beat, ...values }) => {
    const found = song.findTrack(track, h.scopeOf(beat));
    return { track: found.getAttribute('name'), ...song.setFilter(found, values) };
  });

  h.edit('set_arpeggiator', "Turn held notes into arpeggios with LMMS's instrument arpeggiator.", {
    track: trackRef, enabled: z.boolean().default(true),
    chord: z.union([z.string().max(30), z.number().int().min(0)]).optional().describe('What the arpeggio cycles through for each note: octave, major, minor, m7, Maj7, sus4, 5 and more (describe_plugin("chords")).'),
    direction: z.enum(['up', 'down', 'up_down', 'down_up', 'random']).optional(), octaves: z.number().int().min(1).max(9).optional(),
    timeMs: z.number().min(25).max(2000).optional().describe('Milliseconds per step; 60000 / tempo / 4 is one sixteenth.'),
    gate: z.number().min(1).max(200).optional(), mode: z.enum(['free', 'sort', 'sync']).optional(),
  }, (song, { track, ...values }) => {
    const found = song.findTrack(track);
    return { track: found.getAttribute('name'), ...song.setArpeggiator(found, values) };
  });

  h.edit('set_chord_stacking', 'Play a whole chord for every note (LMMS stacking): power chords ("5"), octave doubling ("octave") or one-finger pads.', {
    track: trackRef, enabled: z.boolean().default(true), chord: z.union([z.string().max(30), z.number().int().min(0)]).optional(),
    octaves: z.number().int().min(1).max(9).optional(),
  }, (song, { track, ...values }) => {
    const found = song.findTrack(track);
    return { track: found.getAttribute('name'), ...song.setChordStacking(found, values) };
  });

  h.edit('add_sample_track', 'Add an audio track for placing audio files (loops, vocals, effects) on the timeline. To play a sample as notes, use add_instrument_track with sample instead.', {
    name: z.string().min(1).max(100), volume: volume.default(100), pan: pan.default(0), mixerChannel: mixerChannel.default(0),
  }, (song, { name, volume: vol, pan: p, mixerChannel: channel }) => {
    const track = song.addSampleTrack(name, { volume: vol, pan: p, mixerChannel: channel });
    return { track: track.getAttribute('name'), index: song.trackIndex(track) };
  });

  h.edit('add_sample_clip', 'Place an audio file on a sample track.', {
    track: trackRef,
    file: z.string().min(1).max(300).describe('A factory sample such as "beats/break01.ogg" (list_samples) or a WAV, OGG or FLAC file in the workspace.'),
    bar: h.bar.describe('Start bar, counted from 0.'),
    lengthBeats: z.number().positive().max(100000).optional().describe("Clip length in beats. Default: the file's own length at the project tempo."),
  }, async (song, { track, file, bar, lengthBeats }) => {
    const target = song.findTrack(track);
    if (Song.trackType(target) !== 'sample') throw new ProjectError(`Track '${target.getAttribute('name')}' is not a sample track`);
    const { stored, absolute, warning } = h.sampleSource(file);
    let beats = lengthBeats;
    if (beats === undefined) {
      const seconds = absolute ? await audioDuration(absolute) : null;
      if (seconds === null) throw new ProjectError('The length of that file cannot be read: pass lengthBeats');
      beats = seconds * song.tempo / 60;
    }
    // Auto-sized clips must contain the last sample even at fractional ticks.
    // Preserve nearest-tick quantization for an explicit trim.
    const ticks = beats * TICKS_PER_BEAT;
    const lengthTicks = Math.max(1, lengthBeats === undefined ? Math.ceil(ticks - 1e-9) : Math.round(ticks));
    song.addSampleClip(target, stored, bar, lengthTicks);
    return { track: target.getAttribute('name'), file: stored, bar, lengthTicks, lengthBeats: Number((lengthTicks / TICKS_PER_BEAT).toFixed(3)), ...(warning ? { warnings: [warning] } : {}) };
  });
}
