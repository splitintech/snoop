import type { Note, Song, Track } from "./midi.js";

const BEATS_PER_BAR = 4;
const STEPS_PER_BAR = 16;

const ROOTS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const QUALITIES: Record<string, number[]> = {
  "": [0, 4, 7],
  m: [0, 3, 7],
  "6": [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  "7": [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  m7b5: [0, 3, 6, 10],
  dim: [0, 3, 6],
  dim7: [0, 3, 6, 9],
  aug: [0, 4, 8],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  "7sus4": [0, 5, 7, 10],
  add9: [0, 4, 7, 14],
  "9": [0, 4, 7, 10, 14],
  maj9: [0, 4, 7, 11, 14],
  m9: [0, 3, 7, 10, 14],
};

export interface Chord {
  /** Pitch class of the root, 0-11 */
  root: number;
  intervals: number[];
  /** Pitch class of the bass note (differs from root for slash chords) */
  bass: number;
}

function pitchClass(letter: string, accidental: string): number {
  return (ROOTS[letter] + (accidental === "#" ? 1 : accidental === "b" ? -1 : 0) + 12) % 12;
}

export function parseChord(symbol: string): Chord {
  const m = /^([A-G])([#b]?)([^/]*)(?:\/([A-G])([#b]?))?$/.exec(symbol);
  const intervals = m && Object.hasOwn(QUALITIES, m[3]) ? QUALITIES[m[3]] : undefined;
  if (!m || !intervals) {
    throw new Error(`Unknown chord "${symbol}". Supported qualities: ${Object.keys(QUALITIES).filter(Boolean).join(" ")}`);
  }
  const root = pitchClass(m[1], m[2]);
  return { root, intervals, bass: m[4] ? pitchClass(m[4], m[5]) : root };
}

/** One entry per bar; chords separated by spaces share the bar equally. Loops to fill `bars`. */
function layout(progression: string[], bars: number): { chord: Chord; start: number; length: number }[] {
  const parsed = progression.map((bar) => {
    const symbols = bar.trim().split(/\s+/).filter(Boolean);
    if (symbols.length === 0 || symbols.length > 4) throw new Error(`A bar needs 1 to 4 chords: "${bar}"`);
    return symbols.map(parseChord);
  });
  return Array.from({ length: bars }, (_, bar) => {
    const chords = parsed[bar % parsed.length];
    const length = BEATS_PER_BAR / chords.length;
    return chords.map((chord, i) => ({ chord, start: bar * BEATS_PER_BAR + i * length, length }));
  }).flat();
}

export const CHORD_STYLES = ["sustain", "comp", "arpeggio"] as const;
export const BASS_STYLES = ["whole", "groove", "eighths"] as const;
export const DRUM_PRESETS = ["lofi", "rock", "house"] as const;

export interface DrumPattern {
  kick?: string;
  snare?: string;
  hihat?: string;
  openHihat?: string;
  clap?: string;
  rim?: string;
}

const DRUM_PITCHES: Record<keyof DrumPattern, number> = {
  kick: 36,
  snare: 38,
  hihat: 42,
  openHihat: 46,
  clap: 39,
  rim: 37,
};

const PRESETS: Record<(typeof DRUM_PRESETS)[number], DrumPattern> = {
  lofi: { kick: "x......x..x.....", snare: "....x.......x...", hihat: "x.o.x.o.x.o.x.o." },
  rock: { kick: "x.......x.x.....", snare: "....x.......x...", hihat: "x.x.x.x.x.x.x.x." },
  house: { kick: "x...x...x...x...", clap: "....x.......x...", openHihat: "..x...x...x...x." },
};

const VELOCITIES: Record<string, number> = { X: 115, x: 92, o: 55 };

function drumNotes(pattern: DrumPattern, bars: number): Note[] {
  const notes: Note[] = [];
  for (const [voice, steps] of Object.entries(pattern) as [keyof DrumPattern, string][]) {
    const grid = steps.replace(/[\s|]/g, "");
    if (grid.length === 0 || grid.length % STEPS_PER_BAR !== 0 || /[^Xxo.]/.test(grid)) {
      throw new Error(`Drum pattern "${voice}" must be a multiple of 16 steps using X x o . (got "${steps}")`);
    }
    for (let step = 0; step < bars * STEPS_PER_BAR; step++) {
      const velocity = VELOCITIES[grid[step % grid.length]];
      if (velocity) notes.push({ pitch: DRUM_PITCHES[voice], start: step / 4, duration: 0.25, velocity });
    }
  }
  return notes;
}

function chordNotes(slots: ReturnType<typeof layout>, style: (typeof CHORD_STYLES)[number]): Note[] {
  return slots.flatMap(({ chord, start, length }) => {
    const voicing = chord.intervals.map((i) => 48 + chord.root + i);
    if (style === "arpeggio") {
      return Array.from({ length: length * 2 }, (_, step) => ({
        pitch: voicing[step % voicing.length],
        start: start + step / 2,
        duration: 0.5,
        velocity: 75,
      }));
    }
    // comp: a held stab followed by a shorter, softer one halfway through the chord
    const hits =
      style === "sustain"
        ? [{ at: 0, duration: length, velocity: 72 }]
        : [
            { at: 0, duration: length * 0.375, velocity: 78 },
            { at: length * 0.625, duration: length * 0.3, velocity: 62 },
          ];
    return hits.flatMap((hit) =>
      voicing.map((pitch) => ({ pitch, start: start + hit.at, duration: hit.duration, velocity: hit.velocity })),
    );
  });
}

function bassNotes(slots: ReturnType<typeof layout>, style: (typeof BASS_STYLES)[number]): Note[] {
  return slots.flatMap(({ chord, start, length }) => {
    // E2..D#3
    const low = (pc: number) => 40 + ((pc - 4 + 12) % 12);
    const root = low(chord.bass);
    if (style === "whole") return [{ pitch: root, start, duration: length, velocity: 88 }];
    if (style === "eighths") {
      return Array.from({ length: length * 2 }, (_, i) => ({ pitch: root, start: start + i / 2, duration: 0.45, velocity: 85 }));
    }
    const notes: Note[] = [{ pitch: root, start, duration: Math.min(1.5, length), velocity: 92 }];
    if (length > 1.5) notes.push({ pitch: root, start: start + 1.5, duration: 0.5, velocity: 70 });
    if (length > 2) notes.push({ pitch: low((chord.root + 7) % 12), start: start + 2, duration: length - 2, velocity: 82 });
    return notes;
  });
}

/**
 * Delays every off-beat eighth. 0 is straight, 1 is a full triplet shuffle.
 * The end of each note stays put, so nothing spills past the last bar.
 */
function swung(notes: Note[], swing: number): Note[] {
  const delay = swing / 6;
  return notes.map((n) =>
    Math.abs((n.start % 1) - 0.5) < 1e-9
      ? { ...n, start: n.start + delay, duration: Math.max(n.duration - delay, 0.05) }
      : n,
  );
}

export interface BgmOptions {
  tempo: number;
  bars: number;
  progression: string[];
  swing?: number;
  chords?: { program?: number; style?: (typeof CHORD_STYLES)[number] };
  bass?: { program?: number; style?: (typeof BASS_STYLES)[number] } | false;
  drums?: (typeof DRUM_PRESETS)[number] | DrumPattern | false;
  melody?: { program?: number; notes: Note[] };
}

export function buildBgm(options: BgmOptions): Song {
  const { tempo, bars, progression, swing = 0, chords = {}, bass = {}, drums = "lofi", melody } = options;
  const slots = layout(progression, bars);
  const tracks: Track[] = [
    { name: "Chords", program: chords.program ?? 4, notes: chordNotes(slots, chords.style ?? "comp") },
  ];
  if (bass) tracks.push({ name: "Bass", program: bass.program ?? 33, notes: bassNotes(slots, bass.style ?? "groove") });
  if (melody) tracks.push({ name: "Melody", program: melody.program ?? 11, notes: melody.notes });
  if (drums) {
    const pattern = typeof drums === "string" ? PRESETS[drums] : drums;
    tracks.push({ name: "Drums", drums: true, notes: drumNotes(pattern, bars) });
  }
  return { tempo, tracks: tracks.map((t) => ({ ...t, notes: swung(t.notes, swing) })) };
}
