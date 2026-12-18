// Ported from ZipseLu/lmms-mcp src/lmms_mcp/server.py at 7ebc3f48eae57199a31e3a80a42904889879216f (MIT).
// See THIRD_PARTY_NOTICES.md.
//
// Notes, chord progressions, the beat editor (drum kits and step patterns) and arrangement sections.
// Bars count from 0, like the rest of the Snoop LMMS server; note starts and lengths are in beats.
import * as catalog from '../zipselu/catalog.mjs';
import * as theory from '../zipselu/theory.mjs';
import { ProjectError } from '../zipselu/model.mjs';
import { helpers } from '../zipselu/tooling.mjs';

export function register(context) {
  const h = helpers(context);
  const { z, trackRef, noteItem, bar, optionalBar, lengthBars } = h;
  const patternRef = z.union([z.string().min(1).max(100), z.number().int().min(0).max(999)]);
  const trackList = z.array(trackRef).min(1).max(200).optional().describe('Only these tracks (names or indexes). Default: all tracks.');
  const songLength = song => song.summary().lengthBars;

  h.edit('add_notes', 'Write notes to an instrument track starting at bar. Use sequence for melodies and basslines, notes for overlapping or freely placed notes. Notes go into the clip at that bar, created or extended as needed, so call this once per section.', {
    track: trackRef,
    sequence: z.string().max(20000).optional().describe('Notes one after another: "C4:1 E4:0.5 G4:0.5 r:1 [C4 E4 G4]:2". pitch:beats; r is a rest; [..] is a chord; a token without a duration reuses the previous one. Durations are numbers (1, 0.5, 1/3) or w h q e s, with "." for dotted. "@110" sets one note\'s velocity; "|" is ignored.'),
    notes: z.array(noteItem).max(4096).optional().describe('[{"pitch": "C4", "start": 0, "length": 1, "velocity": 100, "pan": 0}], "pitches": ["C4","E4"] for a chord, or the short form ["C4", 0, 1, 90]. start and length are in beats from bar.'),
    bar: bar.default(0).describe('Song position, counted from 0, where beat 0 of these notes lies.'),
    velocity: z.number().int().min(0).max(200).default(100), gate: z.number().gt(0).max(1).default(1).describe('Sounding fraction of each duration: 0.5 is staccato, 1 legato.'),
    replace: z.boolean().default(false).describe('Remove existing notes in the bars being written first.'),
    pattern: patternRef.optional().describe('Write into this beat editor pattern instead; track is then a beat instrument and bar is ignored. For basslines that loop with the drums.'),
    clipName: z.string().max(100).optional(),
  }, (song, { track, sequence, notes, bar: at, velocity, gate, replace, pattern, clipName }) => {
    if (!notes?.length && !sequence) throw new ProjectError('Give notes or a sequence');
    const events = h.events({ notes, sequence, velocity, gate });
    if (!events.length) throw new ProjectError('The notes are all rests');
    let target, result;
    if (pattern !== undefined) {
      target = song.findTrack(track, 'beat');
      result = song.addBeatNotes(song.findPattern(pattern), target, events, replace);
    } else {
      target = song.findTrack(track);
      result = song.addNotes(target, events, { bar: at, replace, clipName });
    }
    const pitches = events.map(event => event.pitch);
    return { track: target.getAttribute('name'), ...result, endsAtBeat: Number(Math.max(...events.map(e => e.start + e.length)).toFixed(3)),
      range: `${theory.pitchName(Math.min(...pitches))}-${theory.pitchName(Math.max(...pitches))}` };
  });

  h.edit('add_chords', 'Write a chord progression to an instrument track from chord symbols.', {
    track: trackRef,
    chords: z.union([z.string().min(1).max(4000), z.array(z.union([z.string().max(20), z.tuple([z.string().max(20), z.number().positive()])])).min(1).max(512)])
      .describe('Symbols separated by spaces, such as "Am F C G" or "Dm7 G7 Cmaj7". Qualities: m, 7, maj7, m7, dim, aug, sus2, sus4, 6, 9, add9, 5, m7b5, and slash bass (C/E). "N.C." is a silent slot. A list entry may carry its own length in beats: ["Am", ["F", 2], ["G", 2]].'),
    bar: bar.default(0), beatsPerChord: z.number().positive().max(64).default(4),
    octave: z.number().int().min(0).max(8).default(3).describe('Octave of the chord roots: 2 for bass-heavy pads, 4 for bright.'),
    style: z.enum(['block', 'arp_up', 'arp_down', 'arp_updown', 'strum', 'root']).default('block')
      .describe('block holds chords, arp_* break them up, strum rolls them slightly, root plays root notes only (a simple bassline).'),
    rate: z.number().positive().max(16).default(0.5).describe('Beats per arpeggio note: 0.5 eighths, 0.25 sixteenths.'),
    rhythm: z.string().max(256).optional().describe('For block chords: a sixteenth-note step pattern per bar, such as "x..x..x.x..x..x.", re-triggering the chord on every x.'),
    voicing: z.enum(['smooth', 'close']).default('smooth').describe('smooth picks inversions that move as little as possible; close keeps root position.'),
    velocity: z.number().int().min(0).max(200).default(90), gate: z.number().gt(0).max(1).default(0.95), replace: z.boolean().default(false),
  }, (song, { track, chords, bar: at, beatsPerChord, octave, style, rate, rhythm, voicing, velocity, gate, replace }) => {
    const target = song.findTrack(track);
    const items = typeof chords === 'string' ? chords.replaceAll('|', ' ').split(/\s+/).filter(Boolean) : chords;
    if (!items.length) throw new ProjectError('No chords given');
    const hits = rhythm ? theory.parseSteps(rhythm) : null;
    const events = [];
    const described = [];
    let position = 0;
    let previous = null;
    for (const item of items) {
      const [symbol, length] = Array.isArray(item) ? [item[0], item[1]] : [item, beatsPerChord];
      let tones = theory.parseChord(String(symbol), octave);
      if (tones.length && voicing === 'smooth' && !symbol.includes('/')) tones = theory.smoothVoicing(tones, previous);
      if (tones.length) previous = tones;
      if (style === 'root' && tones.length) tones = [theory.parseChord(symbol.includes('/') ? symbol.split('/').at(-1) : symbol, octave)[0]];
      if (!tones.length) {
        // N.C.: a silent slot
      } else if (['block', 'strum', 'root'].includes(style)) {
        let starts = [[0, length]];
        if (hits) {
          const on = [];
          for (let i = 0; i < Math.trunc(length * 4); i++) if (hits[i % hits.length]) on.push(i * 0.25);
          starts = on.map((s, k) => [s, (k + 1 < on.length ? on[k + 1] : length) - s]);
        }
        for (const [start, duration] of starts) {
          tones.forEach((tone, n) => {
            const delay = style === 'strum' ? 0.03 * n : 0;
            events.push(theory.noteEvent(tone, position + start + delay, Math.max(duration * gate - delay, 0.05), velocity));
          });
        }
      } else {
        const order = { arp_up: tones, arp_down: [...tones].reverse(), arp_updown: [...tones, ...tones.slice(1, -1).reverse()] }[style];
        for (let step = 0; step < Math.ceil(length / rate - 1e-9); step++) {
          events.push(theory.noteEvent(order[step % order.length], position + step * rate, Math.min(rate, length - step * rate) * gate, velocity));
        }
      }
      described.push({ chord: String(symbol), beat: position, notes: tones.map(theory.pitchName) });
      position += length;
    }
    const result = song.addNotes(target, events, { bar: at, replace, lengthBars: position / song.beatsPerBar });
    return { track: target.getAttribute('name'), ...result, totalBeats: position, chords: described };
  });

  h.read('get_notes', 'Read back the notes of a track, clip by clip. Note starts and lengths are in beats from the clip start; clip bars count from 0.', {
    track: trackRef, fromBar: optionalBar, lengthBars: lengthBars.optional(),
    pattern: patternRef.optional().describe('Read a beat editor pattern instead; track is then a beat instrument.'),
  }, (song, { track, fromBar, lengthBars: length, pattern }) => {
    if (pattern !== undefined) {
      const target = song.findTrack(track, 'beat');
      return { track: target.getAttribute('name'), clips: song.readNotes(target, { scope: 'beat', pattern: song.findPattern(pattern) }) };
    }
    const target = song.findTrack(track);
    return { track: target.getAttribute('name'), clips: song.readNotes(target, { fromBar, lengthBars: length }) };
  });

  h.edit('remove_notes', "Delete an instrument track's notes in a bar range, or all of them without a range.", {
    track: trackRef, fromBar: optionalBar, lengthBars: lengthBars.optional(),
  }, (song, { track, fromBar, lengthBars: length }) => {
    const target = song.findTrack(track);
    return { track: target.getAttribute('name'), notesRemoved: song.removeNotes(target, fromBar, length) };
  });

  h.edit('transpose_notes', "Shift a track's notes up or down (12 is one octave), optionally only in a bar range.", {
    track: trackRef, semitones: z.number().int().min(-96).max(96), fromBar: optionalBar, lengthBars: lengthBars.optional(),
  }, (song, { track, semitones, fromBar, lengthBars: length }) => {
    const target = song.findTrack(track);
    return { track: target.getAttribute('name'), notesTransposed: song.transpose(target, semitones, fromBar, length) };
  });

  h.edit('add_drum_kit', 'Add a set of drum instruments, played from LMMS factory samples, to the beat editor, ready for set_beat.', {
    kit: z.enum(Object.keys(catalog.DRUM_KITS)).default('standard'),
    pieces: z.array(z.string().max(30)).min(1).max(20).optional().describe('Which drums, such as ["kick", "snare", "hihat"]. Default: kick, snare, hihat, openhat and clap where the kit has them. describe_plugin("drumkits") lists every piece.'),
    newMixerChannel: z.boolean().default(true).describe('Route all drums to one new "Drums" mixer channel, to treat the kit as a whole.'),
  }, async (song, { kit, pieces, newMixerChannel }) => {
    const samples = catalog.DRUM_KITS[kit];
    const wanted = pieces ?? ['kick', 'snare', 'hihat', 'openhat', 'clap'].filter(name => samples[name]);
    const unknown = wanted.filter(name => !samples[name]);
    if (unknown.length) throw new ProjectError(`Kit '${kit}' has no ${unknown.join(', ')}. It offers: ${Object.keys(samples).join(', ')}`);
    const channel = newMixerChannel ? song.addChannel('Drums') : 0;
    const added = [];
    const warnings = new Set();
    for (const piece of wanted) {
      const label = piece.replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase());
      const track = song.addInstrumentTrack(label, { mixerChannel: channel, scope: 'beat' });
      const info = await h.configureInstrument(song, track, { sample: samples[piece] });
      for (const warning of info.warnings ?? []) warnings.add(warning);
      added.push(track.getAttribute('name'));
    }
    return { beatInstruments: added, mixerChannel: channel, patterns: song.patternTracks().map(t => t.getAttribute('name')),
      next: 'set_beat(pattern, steps) then arrange_pattern(pattern, bar, lengthBars)', ...(warnings.size ? { warnings: [...warnings].sort() } : {}) };
  });

  h.edit('add_beat_instrument', 'Add one instrument row to the beat editor, shared by all patterns: another drum sample, a synthesized kick (instrument "kicker") or a bass synth for looping basslines.', {
    name: z.string().min(1).max(100), instrument: h.sound.instrument, preset: h.sound.preset, sample: h.sound.sample, params: h.sound.params,
    volume: z.number().min(0).max(200).default(100), pan: z.number().min(-100).max(100).default(0), mixerChannel: h.mixerChannel.optional(),
  }, async (song, { name, volume, pan, mixerChannel, ...choice }) => {
    const track = song.addInstrumentTrack(name, { volume, pan, scope: 'beat' });
    const info = await h.configureInstrument(song, track, { ...choice, fallback: 'tripleoscillator' });
    h.route(song, track, mixerChannel, false);
    return { beatInstrument: track.getAttribute('name'), ...info, patterns: song.patternTracks().map(t => t.getAttribute('name')) };
  });

  h.edit('set_beat', 'Write a drum pattern with step strings, creating the pattern if the name is new. One character per sixteenth: x hit, X accent, o soft ghost note, . rest; 16 characters are one bar in 4/4. Spaces and | are ignored. Rows not mentioned stay as they are. Example (house): {"Kick": "x...x...x...x...", "Clap": "....x.......x...", "Hihat": "..x...x...x...x."}.', {
    pattern: patternRef.describe('Pattern name (such as "Verse beat") or index. A new name creates a pattern.'),
    steps: z.record(z.string().min(1).max(100), z.string().min(1).max(1024)).describe('{beat instrument name: step string}'),
    pitches: z.record(z.string().min(1).max(100), z.string().max(6)).optional().describe('Play a row at another pitch than the sample\'s own A4, such as {"Tom": "E4"}.'),
  }, (song, { pattern, steps, pitches }) => {
    if (!Object.keys(steps).length) throw new ProjectError('steps is empty');
    if (!song.beatTracks().length) throw new ProjectError('The beat editor has no instruments yet. Call add_drum_kit or add_beat_instrument first.');
    const rows = Object.entries(steps).map(([name, text]) => [song.findTrack(name, 'beat'), theory.parseSteps(text)]);
    const pitchMap = new Map(Object.entries(pitches ?? {}).map(([name, value]) => [song.findTrack(name, 'beat'), theory.parsePitch(value)]));
    let index;
    try {
      index = song.findPattern(pattern);
    } catch (error) {
      if (typeof pattern === 'number' || /^\s*\d+\s*$/.test(String(pattern))) throw error;
      const existing = song.patternTracks();
      const untouched = existing.length === 1 && existing[0].getAttribute('name') === 'Beat 1' && !song.clips(existing[0]).length
        && !song.beatTracks().some(track => song.clips(track).some(clip => clip.getElementsByTagName('note').length));
      if (untouched) {
        existing[0].setAttribute('name', String(pattern)); // reuse the default pattern add_drum_kit made
        index = 0;
      } else index = song.addPattern(String(pattern));
    }
    for (const [track, velocities] of rows) song.setSteps(index, track, velocities, pitchMap.get(track));
    const target = song.patternTracks()[index];
    return { pattern: target.getAttribute('name'), index, lengthBars: song.patternLengthBars(index), rowsWritten: rows.map(([track]) => track.getAttribute('name')),
      placedInSong: song.clips(target).length > 0 };
  });

  h.edit('arrange_pattern', 'Put a beat pattern on the song timeline. It loops for the whole length, so one call covers a section (for example bar 4, lengthBars 16).', {
    pattern: patternRef, bar: bar.describe('Start bar, counted from 0.'), lengthBars: lengthBars.optional().describe('How long it plays. Default: one pass of the pattern.'),
  }, (song, { pattern, bar: at, lengthBars: length }) => {
    const index = song.findPattern(pattern);
    const bars = length ?? song.patternLengthBars(index);
    song.placePattern(index, at, bars);
    const target = song.patternTracks()[index];
    return { pattern: target.getAttribute('name'), bar: at, lengthBars: bars,
      placements: song.clips(target).map(clip => ({ bar: song.tickToBar(Number(clip.getAttribute('pos'))), lengthBars: Number(clip.getAttribute('len')) / song.tpb })) };
  });

  h.edit('duplicate_pattern', 'Copy a beat pattern under a new name: the usual way to make a variation or a fill (duplicate, then set_beat only the rows that differ).', {
    pattern: patternRef, newName: z.string().min(1).max(100),
  }, (song, { pattern, newName }) => ({ pattern: newName, index: song.duplicatePattern(song.findPattern(pattern), newName) }));

  h.edit('copy_section', 'Repeat part of the arrangement: copy every clip that starts inside the source section (notes, pattern placements, samples, automation) to toBar, times copies in a row. Bars count from 0. Example: an 8-bar verse at bar 4 repeated after the chorus is fromBar 4, lengthBars 8, toBar 20.', {
    fromBar: bar, lengthBars, toBar: bar, times: z.number().int().min(1).max(200).default(1), tracks: trackList,
  }, (song, { fromBar, lengthBars: length, toBar, times, tracks }) => {
    const copied = song.copySection(fromBar, length, toBar, times, h.tracksOf(song, tracks));
    return { clipsCopied: copied, songLengthBars: songLength(song), ...(copied ? {} : { warning: 'No clip starts inside the source section, so nothing was copied' }) };
  });

  h.edit('clear_section', 'Remove every clip that starts inside a bar range (to the end of the song without a length).', {
    fromBar: bar, lengthBars: lengthBars.optional(), tracks: trackList,
  }, (song, { fromBar, lengthBars: length, tracks }) => {
    const removed = (h.tracksOf(song, tracks) ?? song.tracks()).reduce((sum, track) => sum + song.removeClips(track, fromBar, length), 0);
    return { clipsRemoved: removed, songLengthBars: songLength(song) };
  });
}
