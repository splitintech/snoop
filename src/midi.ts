const TICKS_PER_BEAT = 480;
const DRUM_CHANNEL = 9;

export interface Note {
  /** MIDI note number, or a name such as "C4" (= 60), "F#3", "Bb2" */
  pitch: number | string;
  /** Position from the start of the song, in quarter notes */
  start: number;
  /** Length in quarter notes */
  duration: number;
  velocity?: number;
}

export interface Track {
  name: string;
  /** General MIDI program number (0-127), ignored for drum tracks */
  program?: number;
  drums?: boolean;
  notes: Note[];
}

export interface Song {
  tempo: number;
  timeSignature?: [numerator: number, denominator: number];
  tracks: Track[];
}

const SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function toNoteNumber(pitch: number | string): number {
  let n: number;
  if (typeof pitch === "number") {
    n = pitch;
  } else {
    const m = /^([A-G])([#b]?)(-1|\d)$/.exec(pitch);
    if (!m) throw new Error(`Invalid pitch name: "${pitch}"`);
    const accidental = m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0;
    n = (Number(m[3]) + 1) * 12 + SEMITONES[m[1]] + accidental;
  }
  if (!Number.isInteger(n) || n < 0 || n > 127) throw new Error(`Pitch out of range: ${pitch}`);
  return n;
}

function variableLength(value: number): number[] {
  const bytes = [value & 0x7f];
  for (let rest = value >>> 7; rest > 0; rest >>>= 7) bytes.unshift(0x80 | (rest & 0x7f));
  return bytes;
}

interface Event {
  tick: number;
  /** Tie-breaker at the same tick: setup, then note-off, then note-on */
  order: number;
  data: number[];
}

function meta(type: number, data: number[]): number[] {
  return [0xff, type, ...variableLength(data.length), ...data];
}

function chunk(id: string, data: number[]): Buffer {
  const header = Buffer.alloc(8);
  header.write(id, 0, "ascii");
  header.writeUInt32BE(data.length, 4);
  return Buffer.concat([header, Buffer.from(data)]);
}

function trackChunk(events: Event[]): Buffer {
  const data: number[] = [];
  let now = 0;
  for (const event of [...events].sort((a, b) => a.tick - b.tick || a.order - b.order)) {
    data.push(...variableLength(event.tick - now), ...event.data);
    now = event.tick;
  }
  data.push(0x00, ...meta(0x2f, []));
  return chunk("MTrk", data);
}

const text = (value: string) => [...Buffer.from(value, "utf8")];

export function buildMidi(song: Song): Buffer {
  const [numerator, denominator] = song.timeSignature ?? [4, 4];
  const microsPerBeat = Math.round(60_000_000 / song.tempo);
  const conductor = trackChunk([
    { tick: 0, order: 0, data: meta(0x51, [(microsPerBeat >> 16) & 0xff, (microsPerBeat >> 8) & 0xff, microsPerBeat & 0xff]) },
    { tick: 0, order: 0, data: meta(0x58, [numerator, Math.log2(denominator), 24, 8]) },
  ]);

  const melodicChannels = [...Array(16).keys()].filter((c) => c !== DRUM_CHANNEL);
  const tracks = song.tracks.map((track) => {
    const channel = track.drums ? DRUM_CHANNEL : melodicChannels.shift();
    if (channel === undefined) throw new Error("Too many melodic tracks (maximum is 15)");

    const events: Event[] = [
      { tick: 0, order: 0, data: meta(0x03, text(track.name)) },
      { tick: 0, order: 0, data: [0xc0 | channel, track.drums ? 0 : (track.program ?? 0)] },
    ];
    for (const note of track.notes) {
      const pitch = toNoteNumber(note.pitch);
      const on = Math.round(note.start * TICKS_PER_BEAT);
      const off = Math.max(on + 1, Math.round((note.start + note.duration) * TICKS_PER_BEAT));
      events.push({ tick: on, order: 2, data: [0x90 | channel, pitch, note.velocity ?? 90] });
      events.push({ tick: off, order: 1, data: [0x80 | channel, pitch, 0] });
    }
    return trackChunk(events);
  });

  const header = Buffer.alloc(6);
  header.writeUInt16BE(1, 0);
  header.writeUInt16BE(tracks.length + 1, 2);
  header.writeUInt16BE(TICKS_PER_BEAT, 4);
  return Buffer.concat([chunk("MThd", [...header]), conductor, ...tracks]);
}
