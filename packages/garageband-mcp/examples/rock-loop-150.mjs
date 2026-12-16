// Rock loop with a guitar lead: 150 BPM, E minor, 10 bars (16 s).
// Written twice, like rock-loop-120: cut 16 s - 32 s out of the export for a seamless loop.
// Run after `npm run build`: node examples/rock-loop-150.mjs
import { homedir } from "node:os";
import { join } from "node:path";
import { saveMidi } from "../dist/src/files.js";
import { buildMidi, toNoteNumber } from "../dist/src/midi.js";

// [bass root, is minor] per bar
const BARS = [
  ["E2", true], ["E2", true], ["C3", false], ["D3", false],
  ["E2", true], ["G2", false], ["C3", false], ["D3", false],
  ["C3", false], ["B2", false],
];

// Lead melody: [beat within the bar, pitch, length] for each bar
const LEAD = [
  [[0, "E5", 1.5], [1.5, "G5", 0.5], [2, "B5", 2]],
  [[0, "A5", 0.5], [0.5, "B5", 0.5], [1, "A5", 0.5], [1.5, "G5", 0.5], [2, "E5", 2]],
  [[0, "G5", 1.5], [1.5, "E5", 0.5], [2, "C6", 2]],
  [[0, "B5", 1], [1, "A5", 1], [2, "F#5", 1], [3, "A5", 1]],
  [[0, "B5", 1.5], [1.5, "E6", 2.5]],
  [[0, "D6", 0.5], [0.5, "B5", 0.5], [1, "G5", 1], [2, "B5", 1], [3, "D6", 1]],
  [[0, "E6", 1], [1, "D6", 0.5], [1.5, "C6", 1.5], [3, "G5", 1]],
  [[0, "A5", 1], [1, "D6", 1], [2, "F#6", 2]],
  [[0, "E6", 0.5], [0.5, "C6", 0.5], [1, "G5", 0.5], [1.5, "C6", 0.5], [2, "E6", 1], [3, "G6", 1]],
  [[0, "F#6", 1], [1, "D#6", 1], [2, "B5", 0.5], [2.5, "D#6", 0.5], [3, "F#6", 1]],
];

// A diatonic third below, within E minor (D# over B7 goes down to B)
const SCALE = [4, 6, 7, 9, 11, 0, 2];
function thirdBelow(pitch) {
  if (pitch % 12 === 3) return pitch - 4;
  const target = SCALE[(SCALE.indexOf(pitch % 12) + 5) % 7];
  return pitch - ((pitch - target + 12) % 12);
}

const left = [], right = [], low = [], bass = [], organ = [], pad = [], piano = [], lead = [], harmony = [], drums = [];
const put = (list, pitch, start, duration, velocity) => list.push({ pitch, start, duration, velocity });
const KICK = 36, SNARE = 38, HAT = 42, OPEN = 46, CRASH = 49, TAMB = 54;

for (let pass = 0; pass < 2; pass++) {
  BARS.forEach(([name, minor], b) => {
    const root = toNoteNumber(name);
    const at = (pass * BARS.length + b) * 4;
    const power = [root + 12, root + 19, root + 24];
    const triad = [root + 24, root + (minor ? 27 : 28), root + 31];

    for (let e = 0; e < 8; e++) {
      const accent = e === 0 || e === 3 || e === 6;
      // Two takes of the rhythm part, a few milliseconds apart, one on each side
      power.slice(0, 2).forEach((p) => put(left, p, at + e / 2, accent ? 0.45 : 0.3, accent ? 110 : 86));
      power.forEach((p) => put(right, p, at + e / 2 + 0.03, accent ? 0.42 : 0.27, accent ? 102 : 80));
      put(bass, root, at + e / 2, 0.45, accent ? 116 : 100);
      triad.forEach((p) => put(piano, p, at + e / 2, 0.4, e % 2 ? 58 : 76));
    }
    power.forEach((p) => put(low, p, at, 3.95, 92));
    triad.forEach((p) => put(organ, p, at, 3.95, 78));
    triad.forEach((p) => put(pad, p - 12, at, 4, 76));

    for (const [beat, pitch, dur] of LEAD[b]) {
      const note = toNoteNumber(pitch);
      put(lead, note, at + beat, dur, 100);
      put(harmony, thirdBelow(note), at + beat, dur, 82);
    }

    for (let e = 0; e < 8; e++) put(drums, b >= 4 ? OPEN : HAT, at + e / 2, 0.25, e % 2 ? 76 : 98);
    for (let s = 0; s < 16; s++) put(drums, TAMB, at + s / 4, 0.2, s % 4 === 2 ? 78 : 46);
    for (const beat of [0, 1.5, 2, 2.5]) put(drums, KICK, at + beat, 0.25, 118);
    for (const beat of [1, 3]) put(drums, SNARE, at + beat, 0.25, 118);
    if (b === 0 || b === 4 || b === 8) put(drums, CRASH, at, 1, 112);
    if (b === BARS.length - 1) [3.25, 3.5, 3.75].forEach((beat, i) => put(drums, SNARE, at + beat, 0.2, 92 + i * 12));
  });
}

const midi = buildMidi({
  tempo: 150,
  tracks: [
    { name: "Rhythm L", program: 29, pan: 14, volume: 96, notes: left },
    { name: "Rhythm R", program: 30, pan: 114, volume: 96, notes: right },
    { name: "Power Chords", program: 30, volume: 88, notes: low },
    { name: "Bass", program: 34, volume: 112, notes: bass },
    { name: "Organ", program: 18, pan: 40, volume: 100, notes: organ },
    { name: "Pad", program: 89, pan: 88, volume: 92, notes: pad },
    { name: "Piano", program: 0, pan: 78, volume: 92, notes: piano },
    { name: "Lead Guitar", program: 30, volume: 90, notes: lead },
    { name: "Lead Harmony", program: 29, pan: 46, volume: 78, notes: harmony },
    { name: "Drums", drums: true, volume: 108, notes: drums },
  ],
});
console.log(await saveMidi(join(homedir(), "Music", "garageband-mcp"), "rock-loop-150", midi));
