// Rock loop: 120 BPM, E minor, 8 bars (16 s).
// The MIDI holds the 8 bars twice; cut 16 s - 32 s out of the export so that the
// reverb tail of the last bar is already under the first one, and the loop is seamless.
// Run after `npm run build`: node examples/rock-loop-120.mjs
import { homedir } from "node:os";
import { join } from "node:path";
import { saveMidi } from "../dist/src/files.js";
import { buildMidi, toNoteNumber } from "../dist/src/midi.js";

// One root per bar
const BARS = ["E2", "E2", "C3", "D3", "E2", "G2", "C3", "B2"];
const REPEATS = 2;

const rhythm = [], power = [], bass = [], organ = [], lead = [], drums = [];
const put = (list, pitch, start, duration, velocity) => list.push({ pitch, start, duration, velocity });
const KICK = 36, SNARE = 38, HAT = 42, OPEN = 46, CRASH = 49;

// Lead riff over the second half, [bar, beat, pitch, length]
const RIFF = [
  [4, 0, "E5", 0.5], [4, 0.5, "G5", 0.5], [4, 1, "B5", 1], [4, 2.5, "A5", 0.5], [4, 3, "G5", 1],
  [5, 0, "D5", 1.5], [5, 1.5, "G5", 0.5], [5, 2, "B5", 2],
  [6, 0, "C6", 1], [6, 1, "B5", 0.5], [6, 1.5, "G5", 1.5], [6, 3, "E5", 1],
  [7, 0, "F#5", 1], [7, 1, "D#5", 1], [7, 2, "B4", 0.5], [7, 2.5, "D#5", 0.5], [7, 3, "F#5", 1],
];

for (let pass = 0; pass < REPEATS; pass++) {
  const offset = pass * BARS.length * 4;
  BARS.forEach((name, b) => {
    const root = toNoteNumber(name);
    const at = offset + b * 4;
    const chord = [root + 12, root + 19, root + 24]; // power chord: root, fifth, octave

    // Palm-muted eighths with accents, under long sustained power chords
    for (let e = 0; e < 8; e++) {
      const accent = e === 0 || e === 3 || e === 6;
      chord.slice(0, 2).forEach((p) => put(rhythm, p, at + e / 2, accent ? 0.45 : 0.28, accent ? 112 : 82));
      put(bass, root, at + e / 2, 0.45, accent ? 112 : 94);
    }
    chord.forEach((p) => put(power, p, at, 3.9, 88));
    chord.forEach((p) => put(organ, p + 12, at, 3.9, 56));

    for (let e = 0; e < 8; e++) put(drums, b >= 4 ? OPEN : HAT, at + e / 2, 0.25, e % 2 ? 72 : 96);
    for (const beat of [0, 1.5, 2, 2.5]) put(drums, KICK, at + beat, 0.25, 115);
    for (const beat of [1, 3]) put(drums, SNARE, at + beat, 0.25, 116);
    if (b === 0 || b === 4) put(drums, CRASH, at, 1, 110);
    if (b === 7) [3.25, 3.5, 3.75].forEach((beat, i) => put(drums, SNARE, at + beat, 0.2, 90 + i * 12)); // fill into the loop
  });
  for (const [b, beat, pitch, dur] of RIFF) put(lead, pitch, offset + b * 4 + beat, dur, 104);
}

const midi = buildMidi({
  tempo: 120,
  tracks: [
    { name: "Rhythm Guitar", program: 29, notes: rhythm },
    { name: "Power Chords", program: 30, notes: power },
    { name: "Bass", program: 34, notes: bass },
    { name: "Organ", program: 18, notes: organ },
    { name: "Lead Guitar", program: 30, notes: lead },
    { name: "Drums", drums: true, notes: drums },
  ],
});
console.log(await saveMidi(join(homedir(), "Music", "garageband-mcp"), "rock-loop-120", midi));
