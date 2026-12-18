// Rebuilds the dialect fixtures. Needs LMMS 1.3 (LMMS_EXECUTABLE or the macOS default).
//   node snoop/test/fixtures/make-fixtures.mjs
// legacy-1.2.mmp: a song in the LMMS 1.2 layout that touches everything the 1.2 -> 1.3 upgrade renames
//   or shifts: piano-roll, beat editor, sample and automation clips, mixer channels, sends and effects,
//   an LFO connection, a MIDI-based instrument (ZynAddSubFX, keys not shifted) and a renamed one (papu).
// upgraded-1.3.mmp: the same file after `lmms upgrade`, i.e. as LMMS 1.3 saves it. Commit both.
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as lmmsCli from '../../lmms-cli.mjs';
import { lmms, startServer, writeWav } from '../helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const s = await startServer();
try {
  await s.call('create_project', { output: 'f0.mmp', bpm: 128 });
  await writeWav(s.file('hit.wav'), 0.5);
  await s.call('apply_edits', { project: 'f0.mmp', output: 'f1.mmp', edits: [
    { op: 'add_instrument_track', args: { name: 'Lead', instrument: 'tripleoscillator', newMixerChannel: true } },
    { op: 'add_notes', args: { track: 'Lead', sequence: 'C5:1 E5:1 G5:1 B5:1 C4:2 G3:2' } },
    { op: 'add_instrument_track', args: { name: 'Zyn', instrument: 'zynaddsubfx' } },
    { op: 'add_notes', args: { track: 'Zyn', sequence: '[A3 C4 E4]:4 [F3 A3 C4]:4' } },
    { op: 'add_instrument_track', args: { name: 'Gameboy', instrument: 'freeboy' } },
    { op: 'add_notes', args: { track: 'Gameboy', sequence: 'A4:0.5 C5:0.5 E5:1' } },
    { op: 'add_drum_kit', args: { kit: 'standard', pieces: ['kick', 'snare', 'hihat'] } },
    { op: 'set_beat', args: { pattern: 'Beat', steps: { Kick: 'x...x...x...x...', Snare: '....x.......x...', Hihat: 'x.x.x.x.x.x.x.x.' } } },
    { op: 'arrange_pattern', args: { pattern: 'Beat', bar: 0, lengthBars: 2 } },
    { op: 'add_sample_track', args: { name: 'Hits' } },
    { op: 'add_sample_clip', args: { track: 'Hits', file: 'hit.wav', bar: 1 } },
    { op: 'add_mixer_channel', args: { name: 'Verb', tracks: ['Zyn'] } },
    { op: 'update_mixer_channel', args: { mixerChannel: 1, sendTo: 3, sendAmount: 25 } }, // Lead -> Verb
    { op: 'add_effect', args: { effect: 'reverbsc', mixerChannel: 3, wet: 0.5 } },
    { op: 'add_effect', args: { effect: 'delay', track: 'Lead', wet: 0.3 } },
    { op: 'add_automation', args: { parameter: 'volume', track: 'Lead', points: [[0, 20], [2, 100]] } },
    { op: 'add_lfo', args: { parameter: 'cutoff', track: 'Lead', periodSeconds: 0.5 } },
    { op: 'set_song', args: { loopStartBar: 0, loopEndBar: 2, loopEnabled: true, notes: 'Snoop dialect fixture' } },
  ] });
  // Channels: 1 Lead (newMixerChannel), 2 Drums (add_drum_kit), 3 Verb.
  // The sample path is absolute inside a temporary folder; point it at a stable name instead.
  const text = (await readFile(s.file('f1.mmp'), 'utf8')).replaceAll(s.file('hit.wav'), 'hit.wav');
  const legacy = path.join(here, 'legacy-1.2.mmp');
  const upgraded = path.join(here, 'upgraded-1.3.mmp');
  await writeFile(legacy, text);
  await rm(upgraded, { force: true });
  await lmmsCli.upgrade({ lmms, input: legacy, output: upgraded });
  console.log(`Wrote ${path.relative(process.cwd(), legacy)} and ${path.relative(process.cwd(), upgraded)} with LMMS ${await lmmsCli.version({ lmms })}`);
} finally {
  await s.close();
}
