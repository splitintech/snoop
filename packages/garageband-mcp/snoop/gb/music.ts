// Notes, beat-grid sequences and tempo maps compiled to timed MIDI messages.
// Ported from visualfart/garageband-mcp src/music.ts at 832e59fbf7738a69da63c415b8bd77ba874f359f (MIT):
// the note parser with GM drum aliases, the sequence and tempo-map schemas, the closed-form tempo
// ramp clock and CC/bend ramps. Snoop's version returns @snoop/midi TimedMessages in seconds.
import type { TimedMessage } from "@snoop/midi";
import * as z from "zod/v4";

const SEMITONES: Record<string, number> = {
  C: 0, "C#": 1, DB: 1, D: 2, "D#": 3, EB: 3, E: 4, FB: 4, "E#": 5,
  F: 5, "F#": 6, GB: 6, G: 7, "G#": 8, AB: 8, A: 9, "A#": 10, BB: 10,
  B: 11, CB: 11, "B#": 0,
};

/** Common General MIDI drum names, for a Drum Kit track. */
export const DRUMS: Record<string, number> = {
  KICK: 36, SNARE: 38, RIMSHOT: 37, CLAP: 39, HIHAT: 42, CLOSEDHAT: 42,
  OPENHAT: 46, PEDALHAT: 44, CRASH: 49, RIDE: 51, TOMLOW: 41, TOMMID: 45,
  TOMHIGH: 48, COWBELL: 56, TAMBOURINE: 54, SHAKER: 70,
};

/** "C4" (60), "F#3", "Bb2", a drum name such as "kick", or a MIDI number 0-127. */
export function parseNote(input: string | number): number {
  if (typeof input === "number") {
    if (!Number.isInteger(input) || input < 0 || input > 127) throw new Error(`MIDI note number out of range: ${input}`);
    return input;
  }
  const upper = input.trim().toUpperCase();
  const drum = DRUMS[upper];
  if (drum !== undefined) return drum;
  const m = /^([A-G][#B]?)(-?\d)$/.exec(upper);
  const semitone = m ? SEMITONES[m[1]!] : undefined;
  if (!m || semitone === undefined) {
    throw new Error(`Cannot read the note "${input}". Use a name such as C4 or F#3, a drum such as kick, snare or hihat, or a MIDI number 0-127.`);
  }
  const midi = (Number(m[2]) + 1) * 12 + semitone;
  if (midi < 0 || midi > 127) throw new Error(`The note "${input}" is outside the MIDI range.`);
  return midi;
}

export const noteValue = z.union([z.string(), z.number().int().min(0).max(127)]).describe('"C4", "F#3", "kick", or a MIDI number');

export const sequenceEvent = z
  .object({
    note: noteValue.optional().describe("One note"),
    notes: z.array(noteValue).optional().describe("Several notes at once (a chord)"),
    cc: z
      .object({
        controller: z.number().int().min(0).max(127).describe("1 mod wheel, 64 sustain, 74 filter cutoff (depends on the sound)"),
        value: z.number().int().min(0).max(127),
        endValue: z.number().int().min(0).max(127).optional().describe("Ramp to this value across durationBeats"),
      })
      .optional()
      .describe("A control change or ramp instead of a note"),
    bend: z
      .object({
        value: z.number().min(-1).max(1).describe("-1 full down, 0 centre, 1 full up"),
        endValue: z.number().min(-1).max(1).optional().describe("Ramp to this across durationBeats"),
      })
      .optional()
      .describe("Pitch bend or a bend ramp instead of a note; the range is the sound's, usually ±2 semitones"),
    startBeat: z.number().min(0).describe("Start, in beats from 0"),
    durationBeats: z.number().positive().describe("Length in beats"),
    velocity: z.number().int().min(1).max(127).optional().describe("Default 100"),
    channel: z.number().int().min(1).max(16).optional().describe("MIDI channel 1-16, default 1"),
  })
  .describe("A note or chord, or a CC or pitch-bend gesture, on the beat grid");
export type SequenceEvent = z.infer<typeof sequenceEvent>;

export const tempoPoint = z
  .object({
    beat: z.number().min(0).describe("Beat where this tempo applies"),
    bpm: z.number().min(20).max(300),
    ramp: z.boolean().optional().describe("Glide from the previous tempo, arriving at this bpm on this beat; otherwise the change is instant"),
  })
  .describe("A tempo change. To ramp only near the end, pin the old tempo first: [{beat:32,bpm:128},{beat:40,bpm:92,ramp:true}]");
export type TempoPoint = z.infer<typeof tempoPoint>;

export const songLayer = z
  .object({
    name: z.string().optional().describe('Such as "drums", "bass"'),
    channel: z.number().int().min(1).max(16).optional().describe("Default channel for this layer's events"),
    events: z.array(sequenceEvent).min(1),
  })
  .describe("One part of a multi-layer song");
export type SongLayer = z.infer<typeof songLayer>;

interface Segment {
  s: number; // start beat
  e: number; // end beat
  a: number; // bpm at s
  b: number; // bpm at e
  t0: number; // ms at s
}

// Time to go from s to x in a segment whose tempo moves linearly from a to b.
function segmentMs(seg: Segment, x: number): number {
  const { s, e, a, b } = seg;
  if (x <= s) return 0;
  if (Math.abs(b - a) < 1e-9 || !Number.isFinite(e)) return ((x - s) * 60_000) / a;
  const k = (b - a) / (e - s);
  return (60_000 / k) * Math.log((a + k * (x - s)) / a);
}

/** Beat to milliseconds for a base tempo and a tempo map. Ramps integrate 1/bpm exactly. */
export function makeBeatClock(baseBpm: number, map: TempoPoint[] = []): (beat: number) => number {
  const points = [...map].sort((x, y) => x.beat - y.beat);
  const segments: Segment[] = [];
  let beat = 0;
  let bpm = baseBpm;
  let t = 0;
  for (const p of points) {
    if (p.beat > beat) {
      const seg: Segment = { s: beat, e: p.beat, a: bpm, b: p.ramp ? p.bpm : bpm, t0: t };
      segments.push(seg);
      t += segmentMs(seg, p.beat);
      beat = p.beat;
    }
    bpm = p.bpm;
  }
  segments.push({ s: beat, e: Infinity, a: bpm, b: bpm, t0: t });
  return (x: number) => {
    const seg = segments.find((sg) => x >= sg.s && x < sg.e) ?? segments[segments.length - 1]!;
    return seg.t0 + segmentMs(seg, x);
  };
}

const RAMP_STEP_MS = 20;
const bendBytes = (channel: number, value: number) => {
  const raw = Math.min(16383, Math.max(0, Math.round((Math.max(-1, Math.min(1, value)) + 1) * 8191.5)));
  return [0xe0 | channel, raw & 0x7f, raw >> 7];
};

/** Beat-grid events to messages in playing order, timed in seconds from beat 0. */
export function compileSequence(events: SequenceEvent[], bpm: number, tempoMap: TempoPoint[] = []): TimedMessage[] {
  const clock = makeBeatClock(bpm, tempoMap);
  const out: (TimedMessage & { order: number })[] = [];
  const push = (ms: number, bytes: number[], order = 1) => out.push({ seconds: ms / 1000, bytes, order });
  for (const ev of events) {
    const channel = (ev.channel ?? 1) - 1;
    const start = clock(ev.startBeat);
    const end = clock(ev.startBeat + ev.durationBeats);
    const ramp = (from: number, to: number | undefined, send: (value: number, ms: number) => void) => {
      if (to === undefined || to === from) return send(from, start);
      const steps = Math.max(2, Math.floor((end - start) / RAMP_STEP_MS));
      for (let i = 0; i <= steps; i++) send(from + ((to - from) * i) / steps, start + ((end - start) * i) / steps);
    };
    if (ev.cc) {
      const { controller } = ev.cc;
      ramp(ev.cc.value, ev.cc.endValue, (value, ms) => push(ms, [0xb0 | channel, controller, Math.round(value)]));
      continue;
    }
    if (ev.bend) {
      ramp(ev.bend.value, ev.bend.endValue, (value, ms) => push(ms, bendBytes(channel, value)));
      continue;
    }
    const notes = ev.notes ?? (ev.note !== undefined ? [ev.note] : []);
    if (notes.length === 0) throw new Error("Each event needs a note or notes, a cc, or a bend.");
    for (const n of notes) {
      const pitch = parseNote(n);
      // The note-off lands 5 ms early so a repeated note never collides with itself.
      push(start, [0x90 | channel, pitch, ev.velocity ?? 100]);
      push(Math.max(start + 10, end - 5), [0x80 | channel, pitch, 0], 0);
    }
  }
  return out.sort((a, b) => a.seconds - b.seconds || a.order - b.order).map(({ seconds, bytes }) => ({ seconds, bytes }));
}

/** Layers merged into one event list, each event on its layer's channel unless it names one. */
export function mergeLayers(layers: SongLayer[]): SequenceEvent[] {
  return layers.flatMap((layer) => layer.events.map((ev) => ({ ...ev, channel: ev.channel ?? layer.channel ?? 1 })));
}

export const sequenceLengthBeats = (events: SequenceEvent[]) => events.reduce((max, e) => Math.max(max, e.startBeat + e.durationBeats), 0);
