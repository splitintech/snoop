// The ZipseLu project model on its own, on documents in the 1.2 layout the engine edits.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOMParser } from '@xmldom/xmldom';
import { Song, ProjectError, expandParamKeys, fmt, keyOffset } from '../zipselu/model.mjs';
import { noteEvent, parseSequence, parseSteps, parseChord, pitchName } from '../zipselu/theory.mjs';
import { resolveSample } from '../zipselu/env.mjs';

const empty = (meter = [4, 4]) => new Song(new DOMParser().parseFromString(
  `<?xml version="1.0"?><lmms-project version="1.0" creator="LMMS" creatorversion="1.2.2" type="song"><head bpm="120" timesig_numerator="${meter[0]}" timesig_denominator="${meter[1]}" mastervol="100"/><song><trackcontainer type="song"/></song></lmms-project>`,
  'application/xml'));
const keys = (song, track) => Array.from(track.getElementsByTagName('note')).map(note => Number(note.getAttribute('key')));

test('values are written the way LMMS writes them', () => {
  assert.equal(fmt(true), '1');
  assert.equal(fmt(3), '3');
  assert.equal(fmt(0.1 + 0.2), '0.3');
  assert.throws(() => fmt(Infinity), ProjectError);
  assert.deepEqual(expandParamKeys('finel0/1/2, finer0/1/2'), ['finel0', 'finel1', 'finel2', 'finer0', 'finer1', 'finer2']);
  assert.deepEqual(expandParamKeys('vol0..2'), ['vol0', 'vol1', 'vol2']);
});

test('bars count from 0 and follow the time signature', () => {
  const song = empty([3, 4]);
  assert.equal(song.tpb, 144);
  assert.equal(song.barToTick(2), 288);
  assert.equal(song.tickToBar(72), 0.5);
  assert.throws(() => song.barToTick(-1), /count from 0/);
});

test('native instruments store keys an octave down, MIDI-based ones do not, and switching keeps the pitch', () => {
  const song = empty();
  const track = song.addInstrumentTrack('Lead');
  song.setInstrument(track, 'tripleoscillator');
  song.addNotes(track, [noteEvent(60, 0, 1)]);
  assert.deepEqual(keys(song, track), [48]);
  song.setInstrument(track, 'zynaddsubfx');
  assert.deepEqual(keys(song, track), [60]);
  assert.equal(song.readNotes(track)[0].notes[0].pitch, 'C4');
  assert.equal(keyOffset('ZynAddSubFX'), 0);
  // The 1.2 layout stores keys 0-107: MIDI 120 and up does not fit on a native instrument.
  const high = song.addInstrumentTrack('High');
  assert.throws(() => song.addNotes(high, [noteEvent(120, 0, 1)]), /outside the range/);
});

test('tracks are found by index, exact name or a unique part of a name', () => {
  const song = empty();
  song.addInstrumentTrack('Bass');
  song.addInstrumentTrack('Bass');
  song.addInstrumentTrack('Lead synth');
  assert.deepEqual(song.tracks().map(t => t.getAttribute('name')), ['Bass', 'Bass 2', 'Lead synth']);
  assert.equal(song.findTrack(2).getAttribute('name'), 'Lead synth');
  assert.equal(song.findTrack('lead').getAttribute('name'), 'Lead synth');
  assert.equal(song.findTrack('bass').getAttribute('name'), 'Bass');
  assert.throws(() => song.findTrack('a'), /matches several/);
  assert.throws(() => song.findTrack(7), /No track with index 7/);
});

test('step patterns write 1.2 step notes and changing the meter moves beat clips', () => {
  const song = empty();
  const kick = song.addInstrumentTrack('Kick', { scope: 'beat' });
  const index = song.findPattern('Beat 1');
  song.setSteps(index, kick, parseSteps('x...x...x...x...'));
  const notes = Array.from(kick.getElementsByTagName('note'));
  assert.equal(notes.length, 4);
  assert.ok(notes.every(note => note.getAttribute('len') === '-192'));
  song.addPattern('Fill');
  assert.deepEqual(song.clips(kick).map(clip => clip.getAttribute('pos')), ['0', '192']);
  song.setTimeSignature(3, 4);
  assert.deepEqual(song.clips(kick).map(clip => clip.getAttribute('pos')), ['0', '144']);
});

test('the mixer refuses feedback loops and renumbers when a channel goes', () => {
  const song = empty();
  const a = song.addChannel('A');
  const b = song.addChannel('B');
  song.setSend(a, b, 50);
  assert.throws(() => song.setSend(b, a, 50), /feedback loop/);
  const track = song.addInstrumentTrack('T', { mixerChannel: b });
  song.removeChannel(a);
  assert.equal(track.getElementsByTagName('instrumenttrack')[0].getAttribute('fxch'), '1');
  assert.equal(song.channels().length, 2);
});

test('the theory port parses sequences, steps and chords', () => {
  const { events, end } = parseSequence('C4:1 [E4 G4]:0.5 r:1 A4', 0, 100, 1);
  assert.equal(end, 3.5); // the last note reuses the previous duration, 1 beat
  assert.deepEqual(events.map(event => pitchName(event.pitch)), ['C4', 'E4', 'G4', 'A4']);
  const steps = parseSteps('x.X.|o...');
  assert.equal(steps.length, 8);
  assert.ok(steps[2] > steps[0] && steps[0] > steps[4] && steps[4] > 0);
  assert.deepEqual([steps[1], steps[3], steps[5]], [0, 0, 0]);
  assert.deepEqual(parseChord('Am7', 3).map(pitchName), ['A3', 'C4', 'E4', 'G4']);
});

test('samples resolve to factory or workspace files, and stay unchecked only when LMMS is missing', () => {
  const root = '/workspace', samplesDirectory = '/lmms/samples';
  const factory = () => ['drums/kick01.ogg', 'drums/snare01.ogg'];
  assert.deepEqual(resolveSample('kick01', { samplesDirectory, root, factorySamples: factory }),
    { stored: 'drums/kick01.ogg', absolute: '/lmms/samples/drums/kick01.ogg' });
  assert.throws(() => resolveSample('drums/tom99.ogg', { samplesDirectory, root, factorySamples: factory }), /was not found/);
  for (const bad of ['/etc/passwd', '../secret.wav']) {
    assert.throws(() => resolveSample(bad, { samplesDirectory, root, factorySamples: () => [] }), /factory samples .* or files in the Snoop workspace/);
  }
  // Without the LMMS data folder, as on CI: a full factory name is kept with a warning, a short name is refused.
  const unchecked = resolveSample('drums/kick01.ogg', { samplesDirectory, root, factorySamples: () => [] });
  assert.equal(unchecked.stored, 'drums/kick01.ogg');
  assert.equal(unchecked.absolute, null);
  assert.match(unchecked.warning, /not checked/);
  assert.throws(() => resolveSample('kick01', { samplesDirectory, root, factorySamples: () => [] }), /cannot be checked/);
});
