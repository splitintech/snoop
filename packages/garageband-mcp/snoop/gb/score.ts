// Score spec adapted from extao15/garageband-llm-bridge score_midi.py at f3d12e8b2488 (MIT).
import { parseSong, SONG_SCHEMA, type Note, type MidiPart, type Song } from "@snoop/song";
import { songToMidi } from "@snoop/midi";
import * as z from "zod/v4";
import { DRUMS, parseNote } from "./music.js";

const ppq = 480;
const bag = z.record(z.string(), z.unknown());
type Fields = z.infer<typeof bag>;
const byte = z.int().min(0).max(127);
const durations: Record<string, number> = {
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
  sixteenth: 0.25,
  dotted_quarter: 1.5,
  triplet: 1 / 3,
};
const dynamics: Record<string, number> = { ppp: 24, pp: 36, p: 48, mp: 64, mf: 80, f: 96, ff: 112, fff: 124 };
const instruments: Record<string, number> = {
  "electric guitar": 27,
  guitar: 25,
  piano: 0,
  bass: 33,
  trumpet: 56,
  violin: 40,
  cello: 42,
  strings: 48,
  flute: 73,
  organ: 19,
  synth: 80,
  sax: 65,
  pad: 89,
};
const events = z
  .array(z.union([z.string().min(1).max(512), bag]))
  .min(1)
  .max(50000);
const partSchema = bag.and(
  z.object({
    name: z.string().min(1).max(100).optional(),
    program: byte.optional(),
    channel: z.int().min(1).max(16).optional(),
    is_percussion: z.boolean().optional(),
    instrument: z.string().optional(),
    mix: bag.optional(),
    sections: z.array(bag).min(1).max(256).optional(),
  }),
);
const scoreSchema = bag.and(
  z.object({ parts: z.array(partSchema).min(1).max(64), title: z.string().min(1).max(200).optional() }),
);
export const specHelp = {
  format: "garageband_score_spec_v1",
  units: "quarter-note beats, MIDI channels 1–16, programs 0–127",
  fields: [
    "title",
    "bpm",
    "tempo_changes [{beat,bpm}]",
    "time_signature",
    "time_signature_changes [{beat,meter}]",
    "key_signature",
    "parts",
  ],
  part: "name, program or instrument, channel, is_percussion, dynamic, velocity, mix {volume,pan,reverb,chorus}, notes or sections [{name,repeat,notes}]",
  event:
    "pitch or pitches, midi, drum or rest, optional start, duration, velocity, articulation. Compact pitch@beat:duration. Omit start for a sequence.",
  dynamics,
  drums: DRUMS,
  durations,
  instruments,
  example: {
    title: "Sketch",
    bpm: 105,
    time_signature: "4/4",
    key_signature: "D minor",
    parts: [{ name: "Piano", notes: ["[D4,F4,A4]:2", "rest:1", { pitch: "A4", duration: 1 }] }],
  },
};
function ticks(v: unknown, duration = false) {
  const str = String(v);
  const beats = /^\d+\/\d+$/.test(str)
    ? Number(str.split("/")[0]) / Number(str.split("/")[1])
    : Object.hasOwn(durations, str)
      ? durations[str]!
      : z.coerce.number().parse(v);
  return z
    .int()
    .min(duration ? 1 : 0)
    .max(100000000)
    .parse(Math.round(beats * ppq));
}
function time(v: unknown) {
  const pair =
    typeof v === "string" ? v.split("/") : Array.isArray(v) ? v : [bag.parse(v).beats, bag.parse(v).beat_type];
  if (pair.length !== 2) throw new Error("Expected a time signature such as 3/4.");
  return { numerator: Number(pair[0]), denominator: Number(pair[1]) };
}
function key(v: unknown) {
  if (typeof v === "string") {
    const m = /^([a-g])([#b]?)(?:\s*(major|minor|m))?$/i.exec(v.trim().replace("♯", "#").replace("♭", "b"));
    if (!m) throw new Error("Expected a key such as Bb major.");
    const tonic = m[1]!.toUpperCase() + m[2];
    return { tonic: tonic === "Cb" ? "B" : tonic, mode: /^(minor|m)$/i.test(m[3] ?? "") ? "minor" : "major" };
  }
  const { fifths, mode } = z
    .object({ fifths: z.int().min(-7).max(7), mode: z.enum(["major", "minor"]).default("major") })
    .parse(v);
  const circle = mode === "major" ? "B Gb Db Ab Eb Bb F C G D A E B F# C#" : "Ab Eb Bb F C G D A E B F# C# G# D# A#";
  return { tonic: circle.split(" ")[fifths + 7], mode };
}
const offset = (a: Fields) => a.start ?? a.beat ?? a.onset;
function mapEvents<T>(first: T | undefined, rows: unknown, read: (row: Fields) => T) {
  const map = new Map<number, T>();
  if (first) map.set(0, first);
  for (const row of z
    .array(bag)
    .max(10000)
    .parse(rows ?? []))
    map.set(ticks(offset(row) ?? 0), read(row));
  return [...map].sort(([a], [b]) => a - b).map(([tick, value]) => ({ ...value, tick }));
}
function velocity(...scopes: Fields[]) {
  for (const scope of scopes) {
    const level = scope.dynamic ?? scope.dynamics ?? scope.velocity;
    if (level !== undefined)
      return z
        .int()
        .min(1)
        .max(127)
        .parse(dynamics[String(level)] ?? level);
  }
  return 90;
}
function token(str: string): Fields {
  const m = /^([^@:]+)(?:@([^:]+))?(?::(.+))?$/.exec(str);
  if (!m) throw new Error("Invalid compact note " + str);
  return { chord: m[1], start: m[2], duration: m[3] };
}
function pitch(value: unknown) {
  if (typeof value === "number" || /^\d+$/.test(String(value))) return byte.parse(Number(value));
  const label = z.string().parse(value).trim().replace("♯", "#").replace("♭", "b");
  const alias = label.replace(/[-_ ]/g, "").toUpperCase();
  return DRUMS[alias] ?? parseNote(label);
}
function mixValue(v: unknown, pan: boolean) {
  if (pan && ["left", "center", "right"].includes(String(v))) return v === "left" ? 0 : v === "right" ? 127 : 64;
  if (typeof v === "string" && v.endsWith("%")) return byte.parse(Math.round((Number(v.slice(0, -1)) * 127) / 100));
  const n = z.number().parse(v);
  return byte.parse(!Number.isInteger(n) || n < 0 ? Math.round((pan ? (n + 1) / 2 : n) * 127) : n);
}

export interface Arrangement {
  song: Song;
  extras: NonNullable<Parameters<typeof songToMidi>[2]>;
}
export function compileScore(input: unknown): Arrangement {
  const spec = scoreSchema.parse(input);
  const tempos = mapEvents({ bpm: spec.bpm ?? spec.tempo ?? 120 }, spec.tempo_changes ?? spec.tempo_map, (row) => ({
    bpm: row.bpm ?? row.tempo,
  }));
  for (const t of tempos) z.number().min(20).max(300).parse(t.bpm);
  const meters = mapEvents(
    time(spec.time_signature ?? spec.meter ?? "4/4"),
    spec.time_signature_changes ?? spec.meter_changes,
    (row) => time(row.time_signature ?? row.meter ?? row),
  );
  const initial = spec.key_signature ?? spec.key;
  const keys = mapEvents(initial ? key(initial) : undefined, spec.key_changes, (row) =>
    key(row.key_signature ?? row.key ?? row),
  );
  const extras = {
    controls: {} as Record<string, { tick: number; controller: number; value: number }[]>,
    markers: [] as { tick: number; text: string }[],
  };
  let lengthTicks = 0,
    melodic = 0,
    budget = 100000;
  const parts = spec.parts.map((p, i): MidiPart => {
    const name = p.name ?? p.instrument ?? "Part " + (i + 1);
    const hint = (p.instrument ?? name).toLowerCase();
    const drums = p.is_percussion ?? /drum|percussion/.test(hint);
    const index = melodic++ % 15;
    const channel = p.channel ? p.channel - 1 : drums ? 9 : index >= 9 ? index + 1 : index;
    const gmProgram = drums
      ? undefined
      : (p.program ?? Object.entries(instruments).find(([k]) => hint.includes(k))?.[1] ?? 0);
    const id = "part-" + (i + 1);
    const notes: Note[] = [];
    extras.controls[id] = [];
    for (const [field, controller] of Object.entries({ volume: 7, pan: 10, reverb: 91, chorus: 93 })) {
      const value = p.mix?.[field] ?? p[field];
      if (value != null) extras.controls[id]!.push({ tick: 0, controller, value: mixValue(value, controller === 10) });
    }
    let cursor = 0;
    for (const section of p.sections ?? [p]) {
      const sequence = events.parse(section.notes ?? section.sequence ?? section.events);
      const repeat = z
        .int()
        .min(1)
        .max(128)
        .parse(section.repeat ?? section.repeats ?? 1);
      for (let r = 0; r < repeat; r++) {
        const base = cursor;
        if (p.sections && section.name && i === 0)
          extras.markers.push({ tick: base, text: z.string().max(120).parse(section.name) });
        for (const raw of sequence) {
          if (--budget < 0) throw new Error("Score is too large.");
          const event = typeof raw === "string" ? token(raw) : raw;
          const start = offset(event);
          const tick = start == null ? cursor : base + ticks(start);
          const span = ticks(event.duration ?? event.beats ?? 1, true);
          cursor = Math.max(cursor, tick + span);
          const value = event.pitches ?? event.chord ?? event.midi ?? event.drum ?? event.pitch ?? event.note;
          if (event.rest === true || /^(rest|r|-)$/i.test(String(value))) continue;
          const chord = Array.isArray(value)
            ? value
            : typeof value === "string"
              ? value.replace(/^\[|\]$/g, "").split(/[,+]\s*|\s+/)
              : [value];
          if (!chord.length || chord.length > 32 || (budget -= chord.length) < 0)
            throw new Error("Invalid or excessive chord.");
          const art = String(event.articulation ?? event.articulations ?? section.articulation ?? p.articulation ?? "");
          const duration = Math.max(
            1,
            Math.round(span * (/staccat/i.test(art) ? 0.5 : /tenuto/i.test(art) ? 0.95 : 1)),
          );
          const vel = Math.min(127, velocity(event, section, p) + (/accent|marcato/i.test(art) ? 15 : 0));
          for (const v of chord) notes.push({ tick, duration, velocity: vel, pitch: pitch(v) });
        }
      }
    }
    lengthTicks = Math.max(lengthTicks, cursor);
    return { id, name, kind: "midi", channel, instrument: { gmProgram, drums }, notes };
  });
  if (!parts.some((p) => p.notes.length) || lengthTicks > 100000000)
    throw new Error("Need a bounded score with sounding notes.");
  const song = parseSong({
    schema: SONG_SCHEMA,
    id: "score",
    title: spec.title ?? "Score",
    ppq,
    tempos,
    meters,
    keys,
    lengthTicks,
    parts,
  });
  return { song, extras };
}
