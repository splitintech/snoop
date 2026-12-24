// Jeffwoods mpc-mcp notes.py, midifile.py and schedule.py (f8fbd5941288, MIT).
import { SONG_SCHEMA, parseSong, type MidiPart, type Note } from "@snoop/song";
import { midiToSong, songToMidi, type TimedMessage } from "@snoop/midi";
import * as z from "zod/v4";
import { tool, title, pathField, bounded, save, input } from "./common.js";

export const byte = z.int().min(0).max(127);
export const note = z.union([
  byte,
  z
    .string()
    .trim()
    .regex(/^(?:\d{1,3}|[A-Ga-g][#b]?-?\d)$/),
]);
export function numberOf(value: string | number) {
  const match = /^([A-G])([#b]?)(-?\d)$/i.exec(String(value));
  if (!match) return byte.parse(Number(value));
  return byte.parse(
    (Number(match[3]) + 1) * 12 +
      "C D EF G A B".indexOf(match[1]!.toUpperCase()) +
      (match[2] === "#" ? 1 : match[2] === "b" ? -1 : 0),
  );
}
export const bpm = z.number().min(20).max(300).default(90);
export const channel = z.int().min(1).max(16).default(1);
export const velocity = z.int().min(1).max(127).default(100);
export const event = z.object({
  note,
  start: z.number().min(0).max(100000),
  length: z.number().positive().max(10000).default(0.25),
  velocity,
  channel,
});
export const events = z.array(event).min(1).max(50000);
export const playOptions = z.object({
  events,
  bpm,
  loops: z.int().min(1).max(256).default(1),
  loopBeats: z.number().positive().optional(),
  sendClock: z.boolean().default(false),
});
export function schedule(q: z.infer<typeof playOptions>) {
  const last = q.events.reduce((v, e) => Math.max(v, e.start + e.length), 0);
  const span = q.loopBeats ?? last;
  if (span < last) throw new Error("Loop cuts off a note.");
  const scale = 60 / q.bpm,
    seconds = span * scale * q.loops;
  if (seconds > 1200 || q.events.length * q.loops > 100000)
    throw new Error("Limit playback to 20 minutes and 100000 notes.");
  const messages: TimedMessage[] = [];
  for (let n = 0; n < q.loops; n++)
    for (const e of q.events) {
      const start = (n * span + e.start) * scale;
      const key = numberOf(e.note);
      messages.push(
        { seconds: start, bytes: [0x90 + e.channel - 1, key, e.velocity] },
        { seconds: start + e.length * scale, bytes: [0x80 + e.channel - 1, key, 0] },
      );
    }
  if (q.sendClock) {
    messages.push({ seconds: 0, bytes: [250] });
    for (let n = 0; n < q.loops * span * 24; n++) messages.push({ seconds: (n * scale) / 24, bytes: [248] });
    messages.push({ seconds, bytes: [252] });
  }
  const order = (m: TimedMessage) =>
    m.bytes[0] === 250 ? -2 : m.bytes[0] === 248 ? -1 : m.bytes[0] === 252 ? 3 : m.bytes[0]! >> 4 === 8 ? 0 : 1;
  messages.sort((a, b) => a.seconds - b.seconds || order(a) - order(b));
  return { messages, seconds };
}

export const part = (name: string, i: number, ch: number, notes: Note[]): MidiPart => ({
  id: "track-" + (i + 1),
  name,
  kind: "midi",
  channel: ch,
  instrument: { drums: ch === 9 },
  notes,
});
export function assemble(title: string, bpm: number, parts: MidiPart[], minTicks = 0) {
  const lengthTicks = parts.reduce(
    (len, p) => p.notes.reduce((v, n) => Math.max(v, n.tick + n.duration), len),
    minTicks,
  );
  return parseSong({
    schema: SONG_SCHEMA,
    id: "akai",
    title,
    ppq: 480,
    tempos: [{ tick: 0, bpm }],
    meters: [{ tick: 0, numerator: 4, denominator: 4 }],
    lengthTicks,
    parts,
  });
}
export function midiTools(root: string) {
  return [
    tool(
      "akai_write_midi_file",
      "Write a new standard MIDI file. Supply named parts with notes in quarter-note beats, channels 1–16.",
      z.object({ title, bpm, parts: z.record(title, events) }),
      "draft",
      async (q) => {
        const parts: MidiPart[] = [];
        let count = 0;
        for (const [name, events] of Object.entries(q.parts)) {
          count += events.length;
          if (count > 100000) throw new Error("Too many MIDI events.");
          const channels = new Set(events.map((e) => e.channel));
          for (const c of channels) {
            const notes = events
              .filter((e) => e.channel === c)
              .map((e) => ({
                pitch: numberOf(e.note),
                tick: Math.round(480 * e.start),
                duration: Math.max(1, Math.round(e.length * 480)),
                velocity: e.velocity,
              }));
            parts.push(part(name, parts.length, c - 1, notes));
          }
        }
        if (!parts.length || parts.length > 128) throw new Error("Use 1–128 tracks.");
        const song = assemble(q.title, q.bpm, parts);
        return { midi: await save(root, q.title, ".mid", songToMidi(song)), tracks: parts.length };
      },
    ),
    tool(
      "akai_read_midi_file",
      "Read MIDI notes by track and channel in beats with tempo and meter maps.",
      z.object({ path: pathField }),
      "read",
      async (q) => {
        const song = midiToSong(await bounded(input(root, q.path), 8388608), { id: "midi" });
        return {
          ppq: song.ppq,
          bpm: song.tempos[0]!.bpm,
          tempos: song.tempos,
          meters: song.meters,
          keys: song.keys,
          tracks: song.parts.flatMap((p) =>
            p.kind === "midi"
              ? [
                  {
                    name: p.name,
                    events: p.notes.map((n) => ({
                      note: n.pitch,
                      start: n.tick / song.ppq,
                      length: n.duration / song.ppq,
                      velocity: n.velocity,
                      channel: p.channel + 1,
                    })),
                  },
                ]
              : [],
          ),
        };
      },
    ),
  ];
}
