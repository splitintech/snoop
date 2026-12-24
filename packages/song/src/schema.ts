import { z } from "zod";

export const SONG_SCHEMA = "snoop.song/1";

/** Song and part ids: lowercase, digits and dashes, safe as folder and file names. */
export const Slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "use lowercase letters, digits and dashes (max 63)");

/** A relative path inside a revision folder, written with forward slashes. */
export const RelativePath = z.string().refine(isSafeRelativePath, "must be a relative path inside the revision, without '..' or hidden segments");

export const Sha256 = z.string().regex(/^[0-9a-f]{64}$/, "must be a lowercase SHA-256 hex digest");

const Tick = z.number().int().min(0);

export const NoteSchema = z.object({
  tick: Tick,
  duration: z.number().int().min(1),
  pitch: z.number().int().min(0).max(127),
  velocity: z.number().int().min(1).max(127),
});

export const TempoSchema = z.object({ tick: Tick, bpm: z.number().min(20).max(999) });

export const MeterSchema = z.object({
  tick: Tick,
  numerator: z.number().int().min(1).max(32),
  denominator: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8), z.literal(16), z.literal(32)]),
});

export const TONICS = ["C", "C#", "Db", "D", "D#", "Eb", "E", "F", "F#", "Gb", "G", "G#", "Ab", "A", "A#", "Bb", "B"] as const;

export const KeySchema = z.object({ tick: Tick, tonic: z.enum(TONICS), mode: z.enum(["major", "minor"]) });

/** What each app should load for a part. Every field is optional; apps fall back to the GM program. */
export const InstrumentSchema = z.object({
  gmProgram: z.number().int().min(0).max(127).optional(),
  drums: z.boolean().optional(),
  garageband: z.string().min(1).optional(),
  lmms: z.string().min(1).optional(),
  mpc: z.string().min(1).optional(),
});

export const ExpressionSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("cc"), tick: Tick, controller: z.int().min(0).max(127), value: z.int().min(0).max(127) }),
  z.strictObject({ type: z.literal("bend"), tick: Tick, value: z.int().min(-8192).max(8191) }),
]);
export type Expression = z.infer<typeof ExpressionSchema>;

export const MidiPartSchema = z.object({
  id: Slug,
  name: z.string().min(1).max(100),
  kind: z.literal("midi"),
  channel: z.number().int().min(0).max(15),
  instrument: InstrumentSchema.default({}),
  notes: z.array(NoteSchema),
  expression: z.array(ExpressionSchema).max(200000).optional(),
});

export const AudioPartSchema = z.object({
  id: Slug,
  name: z.string().min(1).max(100),
  kind: z.literal("audio"),
  /** The audio file inside the revision, for example audio/bass.wav. */
  file: RelativePath,
  sha256: Sha256,
  startTick: Tick,
  /** Where the audio came from, for example "garageband export of track 2". */
  source: z.string().max(200).optional(),
});

export const PartSchema = z.discriminatedUnion("kind", [MidiPartSchema, AudioPartSchema]);

export const SongSchema = z
  .object({
    schema: z.literal(SONG_SCHEMA),
    id: Slug,
    title: z.string().min(1).max(200),
    ppq: z.number().int().min(24).max(15360).default(480),
    tempos: z.array(TempoSchema).min(1),
    meters: z.array(MeterSchema).min(1),
    keys: z.array(KeySchema).default([]),
    lengthTicks: Tick,
    parts: z.array(PartSchema),
  })
  .superRefine((song, ctx) => {
    const ordered = (name: "tempos" | "meters" | "keys", list: { tick: number }[], needsZero: boolean) => {
      if (needsZero && list[0]?.tick !== 0) {
        ctx.addIssue({ code: "custom", path: [name, 0, "tick"], message: `the first entry of ${name} must be at tick 0` });
      }
      list.forEach((entry, i) => {
        const previous = list[i - 1];
        if (previous && entry.tick <= previous.tick) {
          ctx.addIssue({ code: "custom", path: [name, i, "tick"], message: `${name} must be in strictly increasing tick order` });
        }
      });
    };
    ordered("tempos", song.tempos, true);
    ordered("meters", song.meters, true);
    ordered("keys", song.keys, false);

    const ids = new Set<string>();
    song.parts.forEach((part, i) => {
      if (ids.has(part.id)) ctx.addIssue({ code: "custom", path: ["parts", i, "id"], message: `part id "${part.id}" is used twice` });
      ids.add(part.id);
      if (part.kind === "midi") {
        part.expression?.forEach((event, j) => {
          if (event.tick > song.lengthTicks)
            ctx.addIssue({ code: "custom", path: ["parts", i, "expression", j], message: "event after lengthTicks" });
        });
        part.notes.forEach((note, j) => {
          if (note.tick + note.duration > song.lengthTicks) {
            ctx.addIssue({ code: "custom", path: ["parts", i, "notes", j], message: "note ends after lengthTicks" });
          }
        });
      }
    });
  });

export type Note = z.infer<typeof NoteSchema>;
export type Tempo = z.infer<typeof TempoSchema>;
export type Meter = z.infer<typeof MeterSchema>;
export type Key = z.infer<typeof KeySchema>;
export type Instrument = z.infer<typeof InstrumentSchema>;
export type MidiPart = z.infer<typeof MidiPartSchema>;
export type AudioPart = z.infer<typeof AudioPartSchema>;
export type Part = z.infer<typeof PartSchema>;
export type Song = z.infer<typeof SongSchema>;
/** A song as callers write it: defaults (ppq, keys, instrument) may be left out. */
export type SongInput = z.input<typeof SongSchema>;

/** Validates a song and fills in defaults. Throws a ZodError that names each problem. */
export function parseSong(input: unknown): Song {
  return SongSchema.parse(input);
}

export function isSafeRelativePath(value: string): boolean {
  if (!value || value.length > 1024 || value.includes("\\") || value.includes("\0") || value.startsWith("/")) return false;
  return value.split("/").every((segment) => segment.length > 0 && segment.length <= 255 && !segment.startsWith("."));
}

/** Notes sorted by time, then pitch, so equal songs serialize identically. */
export function normalizeSong(song: Song): Song {
  return {
    ...song,
    parts: song.parts.map((part) =>
      part.kind === "midi"
        ? { ...part, notes: [...part.notes].sort((a, b) => a.tick - b.tick || a.pitch - b.pitch || a.duration - b.duration) }
        : part,
    ),
  };
}
