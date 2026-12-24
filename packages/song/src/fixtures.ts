import { parseSong, SONG_SCHEMA, type Note, type Song } from "./schema.js";

/**
 * An original 8-bar demo at 124 BPM in A minor: drums, bass and chords over Am-F-C-G.
 * Used by tests and the qualification run; written for Snoop, not taken from any recording.
 */
export function demoSong(): Song {
  const ppq = 480;
  const bar = ppq * 4;
  const eighth = ppq / 2;
  const drums: Note[] = [];
  const bass: Note[] = [];
  const chords: Note[] = [];
  const progression = [
    [57, 60, 64], // Am
    [53, 57, 60], // F
    [48, 52, 55], // C
    [55, 59, 62], // G
  ] as const;

  for (let b = 0; b < 8; b++) {
    const start = b * bar;
    for (let beat = 0; beat < 4; beat++) {
      drums.push({ tick: start + beat * ppq, duration: 60, pitch: beat % 2 === 0 ? 36 : 38, velocity: beat % 2 === 0 ? 110 : 100 });
    }
    for (let e = 0; e < 8; e++) drums.push({ tick: start + e * eighth, duration: 30, pitch: 42, velocity: e % 2 === 0 ? 80 : 60 });

    const chord = progression[b % 4]!;
    for (const pitch of chord) chords.push({ tick: start, duration: bar - 20, pitch, velocity: 72 });
    const root = chord[0] - 24;
    for (let e = 0; e < 8; e++) {
      bass.push({ tick: start + e * eighth, duration: eighth - 20, pitch: e === 6 ? root + 7 : root, velocity: e % 2 === 0 ? 96 : 84 });
    }
  }

  return parseSong({
    schema: SONG_SCHEMA,
    id: "demo-124",
    title: "Demo 124",
    ppq,
    tempos: [{ tick: 0, bpm: 124 }],
    meters: [{ tick: 0, numerator: 4, denominator: 4 }],
    keys: [{ tick: 0, tonic: "A", mode: "minor" }],
    lengthTicks: 8 * bar,
    parts: [
      { id: "drums", name: "Drums", kind: "midi", channel: 9, instrument: { drums: true, gmProgram: 0 }, notes: drums },
      { id: "bass", name: "Bass", kind: "midi", channel: 1, instrument: { gmProgram: 33 }, notes: bass },
      { id: "chords", name: "Chords", kind: "midi", channel: 0, instrument: { gmProgram: 4 }, notes: chords },
    ],
  });
}
