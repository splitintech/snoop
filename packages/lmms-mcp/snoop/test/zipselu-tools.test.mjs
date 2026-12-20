// The tools ported from ZipseLu, driven through MCP the way a client uses them: build a song from an
// empty project, one new file per edit, then read it back, undo, batch edits and (with LMMS) render it.
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { DOMParser } from '@xmldom/xmldom';
import { skipWithoutLmms, startServer, writeWav } from './helpers.mjs';

let s;
before(async () => { s = await startServer(); });
after(async () => { await s?.close(); });
const xmlOf = async name => new DOMParser().parseFromString(await readFile(s.file(name), 'utf8'), 'application/xml');

test('a song is built from an empty project, one new file per edit', async () => {
  const created = await s.call('create_project', { output: 's0.mmp', bpm: 120 });
  assert.equal(created.project, 's0.mmp');
  let n = 0;
  const step = async (name, args) => {
    const result = await s.call(name, { project: `s${n}.mmp`, output: `s${n + 1}.mmp`, ...args });
    n++;
    return result;
  };

  const bass = await step('add_instrument_track', { name: 'Bass', instrument: 'lb302', newMixerChannel: true });
  assert.equal(bass.instrument, 'lb302');
  assert.equal(bass.mixerChannel, 1);
  const notes = await step('add_notes', { track: 'Bass', sequence: 'A2:1 C3:0.5 E3:0.5 r:1 [A2 E3]:1', bar: 0 });
  assert.equal(notes.notesAdded, 5);
  assert.equal(notes.clipBar, 0);
  assert.equal(notes.range, 'A2-E3');

  const kit = await step('add_drum_kit', { kit: 'standard' });
  assert.deepEqual(kit.beatInstruments, ['Kick', 'Snare', 'Hihat', 'Openhat', 'Clap']);
  const beat = await step('set_beat', { pattern: 'Main', steps: { Kick: 'x...x...x...x...', Clap: '....x.......x...', Hihat: '..x...x...x...x.' } });
  assert.equal(beat.pattern, 'Main');
  assert.equal(beat.placedInSong, false);
  const placed = await step('arrange_pattern', { pattern: 'Main', bar: 0, lengthBars: 4 });
  assert.deepEqual(placed.placements, [{ bar: 0, lengthBars: 4 }]);

  const keys = await step('add_instrument_track', { name: 'Keys' });
  assert.equal(keys.instrument, 'tripleoscillator');
  const chords = await step('add_chords', { track: 'Keys', chords: 'Am F C G', bar: 0, octave: 4 });
  assert.equal(chords.chords.length, 4);
  assert.equal(chords.clipLengthBars, 4);
  await step('set_envelope', { track: 'Keys', attack: 0.5, sustain: 1, release: 1 });
  const filter = await step('set_filter', { track: 'Keys', filterType: 'lowpass', cutoff: 2000 });
  assert.equal(filter.enabled, true);
  const arp = await step('set_arpeggiator', { track: 'Bass', chord: 'octave', direction: 'up_down', timeMs: 125 });
  assert.equal(arp.chord, 'octave');
  const stack = await step('set_chord_stacking', { track: 'Keys', chord: '5', enabled: false });
  assert.equal(stack.enabled, false);

  const bus = await step('add_mixer_channel', { name: 'Reverb bus', tracks: ['Keys'] });
  assert.equal(bus.mixerChannel, 3);
  const send = await step('update_mixer_channel', { mixerChannel: 1, sendTo: 3, sendAmount: 30 });
  assert.deepEqual(send.sends, { 0: 100, 3: 30 });
  assert.match(await s.fail('update_mixer_channel', { project: `s${n}.mmp`, output: 'loop.mmp', mixerChannel: 3, sendTo: 1 }), /feedback loop/);
  const effect = await step('add_effect', { effect: 'reverbsc', mixerChannel: 3, params: { size: 0.9 }, wet: 0.4 });
  assert.equal(effect.index, 0);
  const updated = await step('update_effect', { effectIndex: 0, mixerChannel: 3, wet: 0.3 });
  assert.equal(updated.chain[0].wet, 0.3);
  const fade = await step('add_automation', { parameter: 'volume', track: 'Keys', points: [[0, 0], [2, 100]] });
  assert.equal(fade.points, 2);
  const lfo = await step('add_lfo', { parameter: 'cutoff', track: 'Keys', periodSeconds: 1 });
  assert.equal(lfo.controller, 0);

  const copy = await step('copy_section', { fromBar: 0, lengthBars: 4, toBar: 4 });
  assert.ok(copy.clipsCopied >= 3);
  assert.equal(copy.songLengthBars, 8);
  const cleared = await step('clear_section', { fromBar: 6, tracks: ['Bass'] });
  assert.equal(cleared.clipsRemoved, 0);
  const layer = await step('duplicate_track', { track: 'Bass', newName: 'Bass up' });
  assert.equal(layer.track, 'Bass up');
  const moved = await step('transpose_notes', { track: 'Bass up', semitones: 12 });
  assert.equal(moved.notesTransposed, 10);
  await step('move_track', { track: 'Bass up', newIndex: 0 });
  const settings = await step('update_track', { track: 'Bass up', volume: 60, pan: -20, pitchCents: 5 });
  assert.equal(settings.volume, 60);
  const removed = await step('remove_notes', { track: 'Bass up', fromBar: 4, lengthBars: 4 });
  assert.equal(removed.notesRemoved, 5);
  const fill = await step('duplicate_pattern', { pattern: 'Main', newName: 'Fill' });
  assert.equal(fill.index, 1);

  await writeWav(s.file('hit.wav'), 1);
  await step('add_sample_track', { name: 'Hits' });
  const clip = await step('add_sample_clip', { track: 'Hits', file: 'hit.wav', bar: 1 });
  assert.equal(clip.lengthBeats, 2); // one second at 120 BPM
  const songSettings = await step('set_song', { tempo: 124, loopStartBar: 0, loopEndBar: 8, loopEnabled: true, notes: 'Built by Snoop' });
  assert.equal(songSettings.tempo, 124);

  const read = await s.call('get_notes', { project: `s${n}.mmp`, track: 'Bass' });
  assert.equal(read.clips[0].notes[0].pitch, 'A2');
  assert.equal(read.clips[0].notes.length, 5);
  const loop = await s.call('get_notes', { project: `s${n}.mmp`, track: 'Kick', pattern: 'Main' });
  assert.equal(loop.clips[0].notes.length, 4);
  const detail = await s.call('get_track', { project: `s${n}.mmp`, track: 'Keys' });
  assert.equal(detail.mixerChannel, 3);
  assert.equal(detail.filter.type, 'lowpass');
  assert.deepEqual(detail.clips.map(c => c.bar), [0, 4]);

  const issues = await s.call('validate_project', { project: `s${n}.mmp`, checkWithLmms: false });
  assert.deepEqual(issues.issues, ["pattern 'Fill' has notes but is not placed in the song (use arrange_pattern)."]);

  // The file is the LMMS 1.2 layout that both LMMS 1.2 and 1.3 read.
  const doc = await xmlOf(`s${n}.mmp`);
  assert.equal(doc.documentElement.getAttribute('creatorversion'), '1.2.2');
  const kick = Array.from(doc.getElementsByTagName('track')).find(t => t.getAttribute('name') === 'Kick');
  const hits = Array.from(kick.getElementsByTagName('note'));
  assert.ok(hits.every(note => note.getAttribute('len') === '-192' && note.getAttribute('key') === '57'));
  const bassNote = Array.from(doc.getElementsByTagName('track')).find(t => t.getAttribute('name') === 'Bass').getElementsByTagName('note')[0];
  assert.equal(bassNote.getAttribute('key'), String(45 - 12)); // A2 is MIDI 45, stored an octave down
  assert.ok(doc.getElementsByTagName('fxchannel').length === 4);
  assert.equal(doc.getElementsByTagName('lfocontroller').length, 1);

  // Undo restores the file the last edit started from, as a new file.
  const undone = await s.call('undo', { project: `s${n}.mmp`, output: 'undone.mmp' });
  assert.equal(undone.restored, `s${n - 1}.mmp`);
  assert.deepEqual(await readFile(s.file('undone.mmp')), await readFile(s.file(`s${n - 1}.mmp`)));
  const twice = await s.call('undo', { project: 'undone.mmp', output: 'undone2.mmp' });
  assert.equal(twice.restored, `s${n - 2}.mmp`);
  const far = await s.call('undo', { project: `s${n}.mmp`, output: 'undone3.mmp', steps: 5 });
  assert.equal(far.restored, `s${n - 5}.mmp`);
  assert.match(await s.fail('undo', { project: 's0.mmp', output: 'nothing.mmp' }), /No edit history/);
});

test('ZipseLu edits run inside apply_edits, under bare or lmms_ names', async () => {
  await s.call('create_project', { output: 'b0.mmp', bpm: 100, timeSignature: '3/4' });
  const batch = await s.call('apply_edits', { project: 'b0.mmp', output: 'b1.mmp', edits: [
    { op: 'add_instrument_track', args: { name: 'Lead', instrument: 'tripleoscillator' } },
    { op: 'lmms_add_notes', args: { track: 'Lead', notes: [['E4', 0, 1], { pitches: ['G4', 'B4'], start: 1, length: 2 }] } },
    { op: 'set_song', args: { masterVolume: 90 } },
  ] });
  assert.equal(batch.applied, 3);
  const notes = await s.call('get_notes', { project: 'b1.mmp', track: 0 });
  assert.equal(notes.clips[0].lengthBars, 1); // one bar of 3/4 holds the three beats
  assert.deepEqual(notes.clips[0].notes.map(note => note.pitch), ['E4', 'G4', 'B4']);
  assert.match(await s.fail('create_project', { output: 'bad.mmp', bpm: 100, timeSignature: '3/4', tracks: [{ name: 'X', voice: 'pluck', volume: 80, patterns: [{ name: 'p', bar: 0, bars: 1, melody: { line: 'C4:4' } }] }] }), /4\/4/);
});

test('edits refuse bad references and never overwrite their input', async () => {
  await s.call('create_project', { output: 'r0.mmp', bpm: 120 });
  assert.match(await s.fail('add_notes', { project: 'r0.mmp', output: 'r1.mmp', track: 'Nope', sequence: 'C4' }), /No track named 'Nope'/);
  assert.match(await s.fail('add_instrument_track', { project: 'r0.mmp', output: 'r0.mmp', name: 'X' }), /never overwrites/);
  assert.match(await s.fail('add_instrument_track', { project: 'r0.mmp', output: 'r1.mmp', name: 'X', instrument: 'nosuchsynth' }), /Unknown instrument/);
  assert.match(await s.fail('add_instrument_track', { project: 'r0.mmp', output: 'r1.mmp', name: 'X', sample: '/etc/passwd' }), /workspace/);
  assert.match(await s.fail('add_instrument_track', { project: 'r0.mmp', output: 'r1.mmp', name: 'X', sample: '../outside.wav' }), /workspace/);
  assert.match(await s.fail('set_beat', { project: 'r0.mmp', output: 'r1.mmp', pattern: 'A', steps: { Kick: 'x...' } }), /no instruments yet/);
});

test('lookups describe plug-ins, theory and this machine', async () => {
  const synth = await s.call('describe_plugin', { name: 'TripleOscillator' });
  assert.ok(synth.parameters['wavetype0/1/2']);
  assert.ok((await s.call('describe_plugin', { name: 'chords' })).chords.includes('octave'));
  const theory = await s.call('music_theory', { scale: 'A minor', chord: 'G7/B' });
  assert.deepEqual(theory.scale.diatonicChords, ['Am', 'Bdim', 'C', 'Dm', 'Em', 'F', 'G']);
  assert.equal(theory.chord.notes[0], 'B3');
  const env = await s.call('environment');
  assert.equal(env.workspace, s.workspace);
  assert.equal(env.toolsets['lmms.network'], false);
  assert.equal(env.liveBridge.configured, false);
});

const peakOf = wav => {
  let peak = 0;
  for (let i = 44; i + 1 < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
  return peak;
};
test('songs built with the ported tools render in LMMS, beat editor included', { skip: skipWithoutLmms, timeout: 400000 }, async () => {
  await s.call('create_project', { output: 'x0.mmp', bpm: 120 });
  const drums = [
    { op: 'add_drum_kit', args: { kit: 'standard', pieces: ['kick', 'hihat'] } },
    { op: 'set_beat', args: { pattern: 'Beat', steps: { Kick: 'x...x...x...x...', Hihat: '..x...x...x...x.' } } },
    { op: 'arrange_pattern', args: { pattern: 'Beat', bar: 0, lengthBars: 2 } },
  ];
  await s.call('apply_edits', { project: 'x0.mmp', output: 'drums.mmp', edits: drums });
  const built = await s.call('apply_edits', { project: 'x0.mmp', output: 'x1.mmp', edits: [...drums,
    { op: 'add_instrument_track', args: { name: 'Bass', instrument: 'tripleoscillator' } },
    { op: 'add_notes', args: { track: 'Bass', sequence: 'A2:2 C3:2 E3:2 G2:2' } },
  ] });
  assert.equal(built.applied, 5);
  const validated = await s.call('validate_project', { project: 'x1.mmp' });
  assert.equal(validated.lmms.reads, true, JSON.stringify(validated));
  for (const name of ['drums', 'x1']) {
    const mix = await s.call('render_mix', { project: `${name}.mmp`, output: `${name}.wav` }, 300000);
    assert.equal(mix.audio, `${name}.wav`);
    assert.equal(mix.bars, 2);
    assert.ok(!(mix.warnings ?? []).some(warning => /arrangement reads/.test(warning)), JSON.stringify(mix.warnings));
    const peak = peakOf(await readFile(s.file(`${name}.wav`)));
    assert.ok(peak > 1000, `${name}.wav is silent (peak ${peak})`);
  }
});

test('MIDI insertion keeps the original, preserves project tempo and offsets new patterns', async () => {
  await s.call('create_project', { output: 'base.mmp', bpm: 99 });
  await s.call('add_instrument_track', { project: 'base.mmp', output: 'keys.mmp', name: 'Keys' });
  await s.call('add_notes', { project: 'keys.mmp', output: 'take.mmp', track: 'Keys', bar: 0, sequence: 'C4:1 D4:1' });
  await s.call('export_midi', { project: 'take.mmp', output: 'take.mid' });
  const original = await readFile(s.file('keys.mmp'));
  const args = { project: 'keys.mmp', output: 'insert.mmp', midi: 'take.mid', merge: 'Keys', bar: 3 };
  const result = await s.call('import_midi', args);
  assert.equal(result.bpm, 99);
  assert.equal(result.tracks[0].name, 'Keys 2');
  const doc = await xmlOf('insert.mmp');
  const imported = Array.from(doc.getElementsByTagName('track')).find(t => t.getAttribute('name') === 'Keys 2');
  assert.equal(imported.getElementsByTagName('note')[0].parentNode.getAttribute('pos'), '576');
  assert.match(await s.fail('import_midi', { ...args, output: 'keys.mmp' }), /never overwrites/);
  assert.deepEqual(await readFile(s.file('keys.mmp')), original);
});
test('encoded mixes are real FLAC and MP3 files and refuse replacement', { skip: skipWithoutLmms || !hasEncoders(), timeout: 300000 }, async () => {
  await s.call('create_project', { output: 'codec.mmp', bpm: 120 });
  await s.call('add_instrument_track', { project: 'codec.mmp', output: 'codec1.mmp', name: 'Keys' });
  await s.call('add_notes', { project: 'codec1.mmp', output: 'codec2.mmp', track: 'Keys', bar: 0, sequence: 'C4:1' });
  for (const [ext, magic] of [['flac', 'fLaC'], ['mp3', 'ID3']]) {
    const args = { project: 'codec2.mmp', output: 'export.' + ext };
    const result = await s.call('render_mix', args);
    const content = await readFile(s.file(args.output));
    assert.equal(content.length, result.bytes);
    assert.equal(content.toString('ascii', 0, magic.length), magic);
    assert.match(await s.fail('render_mix', args), /exists/);
  }
});
function hasEncoders() {
  const encoders = spawnSync(process.env.LMMS_FFMPEG || 'ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout;
  return encoders?.includes('libmp3lame') && encoders.includes('flac');
}

test('isolating a sample shorter than one bar keeps audible PCM and the original arrangement length', { skip: skipWithoutLmms, timeout: 180000 }, async () => {
  await writeWav(s.file('short.wav'), 1, 48000);
  await s.call('create_project', { output: 'short0.mmp', bpm: 120 });
  const track = await s.call('add_sample_track', { project: 'short0.mmp', output: 'short1.mmp', name: 'Short' });
  await s.call('add_sample_clip', { project: 'short1.mmp', output: 'short2.mmp', track: track.index, file: 'short.wav', bar: 0 });
  const original = await readFile(s.file('short2.mmp'));
  const mix = await s.call('render_mix', { project: 'short2.mmp', output: 'short-mix.wav' });
  const files = await s.call('render_stems', { project: 'short2.mmp', outputDirectory: 'short-stems' });
  assert.equal(files.stems.length, 1);
  assert.equal(files.stems[0].durationSeconds, mix.durationSeconds);
  assert.equal(mix.durationSeconds, 1);
  const { decodeWav } = await import('../../audio.mjs');
  for (const name of ['short-mix.wav', 'short-stems/' + files.stems[0].file]) {
    const audio = decodeWav(await readFile(s.file(name)));
    assert.equal(audio.frames, 48000);
    assert.ok(audio.channels[0].some(value => Math.abs(value) > 0.01));
  }
  assert.deepEqual(await readFile(s.file('short2.mmp')), original);
});

test('auto sizing preserves the tail at 124 BPM while explicit trims keep nearest-tick timing', async () => {
  await writeWav(s.file('fractional.wav'), 71226 / 48000, 48000);
  await s.call('create_project', { output: 'fractional0.mmp', bpm: 124 });
  const track = await s.call('add_sample_track', { project: 'fractional0.mmp', output: 'fractional1.mmp', name: 'Tone' });
  const args = { project: 'fractional1.mmp', track: track.index, file: 'fractional.wav', bar: 0 };
  const sized = await s.call('add_sample_clip', { ...args, output: 'fractional2.mmp' });
  assert.equal(sized.lengthTicks, 148);
  assert.match(await readFile(s.file('fractional2.mmp'), 'utf8'), /<sample(?:tco|clip)\b[^>]*\blen="148"/);
  const trimmed = await s.call('add_sample_clip', { ...args, output: 'fractional3.mmp', lengthBeats: 147.2 / 48 });
  assert.equal(trimmed.lengthTicks, 147);
});
