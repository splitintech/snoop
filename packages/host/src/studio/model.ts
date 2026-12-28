import { z } from "zod";
import { Slug, Sha256, KeySchema, SongSchema, type Song } from "@snoop/song";
import { digest } from "@splitin/spiderman-core";
import { binding } from "../session-native.js";

export const peer = z.enum(["garageband", "lmms", "mpc"]);
export type Peer = z.infer<typeof peer>;
export const selection = z
  .array(peer)
  .max(3)
  .refine((x) => new Set(x).size === x.length, "Repeated application");
export const defaults = z.strictObject({
  automatic: z.boolean().default(false),
  selected: selection.default([]),
  pattern: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[\p{L}\p{M}\p{N} ._-]+$/u)
    .default("Studio"),
  bpm: z.int().min(30).max(240).default(96),
  meter: z.enum(["4/4", "3/4", "6/8"]).default("4/4"),
  key: KeySchema.omit({ tick: true }).default({ tonic: "C", mode: "major" }),
  bars: z.int().min(1).max(256).default(8),
  layout: z.enum(["blank", "keys", "beat"]).default("blank"),
});
export type Settings = z.infer<typeof defaults>;
export const modes = ["new", "open", "resume"] as const;
export const fields = [
  "notes",
  "velocity",
  "duration",
  "position",
  "clips",
  "cc",
  "bend",
  "tempo",
  "meter",
  "key",
  "volume",
  "pan",
  "automation",
  "instrument",
  "audio",
  "transport",
  "playhead",
] as const;
export type Field = (typeof fields)[number];
export const value = z.union([
  z.string().max(256),
  z.number(),
  z.boolean(),
  z
    .array(
      z.strictObject({
        tick: z.int().nonnegative(),
        duration: z.int().positive(),
        pitch: z.int().min(0).max(127),
        velocity: z.int().min(1).max(127),
      }),
    )
    .max(8192),
]);
export type Value = z.infer<typeof value>;
export type Values = Record<string, Value>;
const track = z.strictObject({
  id: z.string().min(1),
  name: z.string(),
  role: z.string().optional(),
  clip: z.string().optional(),
  start: z.number().optional(),
});
export type Track = z.infer<typeof track>;
export const target = z.strictObject({
  name: z.string().min(1),
  locator: z.string().optional(),
  identity: Sha256,
  tracks: z.array(track),
});
export type Target = z.infer<typeof target>;
export type Inventory = {
  peer: Peer;
  status:
    | "ready"
    | "idle"
    | "missing"
    | "closed"
    | "busy"
    | "denied"
    | "ambiguous"
    | "stale"
    | "incompatible"
    | "unknown";
  detail: string;
  document?: Target;
  token?: string;
  version?: string;
  playing?: boolean;
  recording?: boolean;
  cycle?: boolean;
  solo?: boolean;
  clock?: { at: number; width: number };
  values: Values;
  observed?: number;
  input?: string;
  fields?: Partial<Record<Field, "read" | "verified">>;
};
export function capabilities(p: Inventory) {
  return fields.map((field) => {
    const mode = p.fields?.[field];
    return {
      field,
      app: p.peer,
      version: p.version ?? "unknown",
      observe: !!mode,
      write: mode === "verified",
      verify: mode === "verified",
      source: mode ? "poll" : "transfer",
      precision: field === "playhead" ? p.clock?.width : field === "notes" && p.peer === "lmms" ? 48 : undefined,
      state: field === "transport" ? "transport" : "stopped",
      requires: p.peer === "lmms" ? "bridge" : "native access",
      evidence: mode ? "adapter readback required" : "unqualified",
    };
  });
}
export const mapping = z.strictObject({ part: Slug, player: peer, tracks: z.partialRecord(peer, track) });
export type Mapping = z.infer<typeof mapping>;
const patchName = z.string().trim().min(1).max(200);
export const patch = z.strictObject({
  app: peer,
  kind: z.enum(["library", "unit", "native"]),
  preset: patchName,
  pads: z.array(patchName).max(128).optional(),
});
export const sound = z.strictObject({
  part: Slug,
  desired: patchName,
  original: z.string(),
  presets: z.partialRecord(peer, patchName),
  previous: patch.optional(),
  choice: patch,
  observed: patch.optional(),
  locked: z.boolean(),
  verified: z.boolean(),
  result: z.enum(["found", "selected", "manual", "sent", "audible", "silent", "accepted"]),
  route: Sha256,
  peak: z.number().optional(),
  printed: Sha256.optional(),
});
export const contribution = z.strictObject({
  part: Slug,
  app: peer,
  track: z.string(),
  project: Sha256,
  source: Sha256,
  print: Slug,
  hash: Sha256,
  original: Sha256,
  pcm: Sha256.optional(),
  startFrames: z.int(),
  latency: z.int(),
  frames: z.int(),
  reference: Sha256,
});
export const link2 = z
  .strictObject({
    version: z.literal(2),
    id: z.uuid(),
    peers: z.partialRecord(peer, target),
    links: z.array(mapping).max(128),
    returns: z
      .strictObject({
        mix: Sha256,
        frames: z.int(),
        excluded: z.array(z.strictObject({ part: Slug, reason: z.enum(["muted", "not soloed", "unused"]) })),
        rows: z.array(contribution),
        source: Sha256,
      })
      .optional(),
    sounds: z.array(sound).max(128).optional(),
    media: z.strictObject({ links: binding.shape.links, prints: binding.shape.prints }).optional(),
    migration: z.string().optional(),
    retiredAudio: z.array(Sha256).optional(),
    invalidated: z.array(Slug).default([]),
    base: z.record(z.string(), value).default({}),
  })
  .superRefine((l, c) => {
    const parts = new Set<string>(),
      taken = new Set<string>();
    for (const row of l.links) {
      if (parts.has(row.part) || !row.tracks[row.player])
        c.addIssue({ code: "custom", message: "Duplicate part or missing player" });
      parts.add(row.part);
      for (const [p, t] of Object.entries(row.tracks)) {
        const key = p + "/" + t.id;
        if (taken.has(key) || !l.peers[p as Peer]?.tracks.some((x) => digest(x) === digest(t)))
          c.addIssue({ code: "custom", message: "Unknown or duplicate track" });
        taken.add(key);
      }
    }
  });
export type Links = z.infer<typeof link2>;
export const path2 = "session/link.json";
export function decodeBinding(data: unknown, disconnected = false) {
  if (disconnected || data == null) return null;
  if ((data as { version?: number }).version === 1) {
    const old = binding.parse(data);
    return {
      version: 1 as const,
      peers: old.pair,
      links: old.links.map((l) => ({
        part: l.partId,
        player: l.player,
        tracks: {
          garageband: { id: String(l.gbTrack), name: l.gbName },
          lmms: {
            id: String(l.trackId),
            name: l.lmmsName,
            ...(l.clipId === undefined ? {} : { clip: String(l.clipId) }),
          },
        },
      })),
      source: old,
    };
  }
  return link2.parse(data);
}
export function proposed(song: Song, peers: Links["peers"]) {
  const rows: Mapping[] = [];
  for (const part of song.parts) {
    const tracks: Mapping["tracks"] = {};
    for (const p of peer.options) {
      const hits = peers[p]?.tracks.filter(
        (t) => t.name.normalize("NFC") === part.name.normalize("NFC") && (!t.role || t.role === part.kind),
      );
      if (hits?.length === 1 && song.parts.filter((x) => x.name === part.name).length === 1) tracks[p] = hits[0];
    }
    const player = peer.options.find((p) => tracks[p]);
    if (player) rows.push({ part: part.id, player, tracks });
  }
  return rows;
}
export function newSong(s: Settings, id: string, title: string): Song {
  const [n, d] = s.meter.split("/").map(Number) as [number, number];
  const lengthTicks = (480 * 4 * n * s.bars) / d;
  const beat = s.layout === "beat";
  return SongSchema.parse({
    schema: "snoop.song/1",
    id,
    title,
    ppq: 480,
    tempos: [{ tick: 0, bpm: s.bpm }],
    meters: [{ tick: 0, numerator: n, denominator: d }],
    keys: [{ tick: 0, ...s.key }],
    lengthTicks,
    parts:
      s.layout === "blank"
        ? []
        : [
            {
              id: beat ? "drums" : "keys",
              name: beat ? "Drums" : "Keys",
              kind: "midi",
              channel: beat ? 9 : 0,
              instrument: { gmProgram: 0, drums: beat },
              notes: beat
                ? Array.from({ length: Math.floor(lengthTicks / 480) }, (_, i) => ({
                    tick: i * 480,
                    duration: 100,
                    pitch: i % 2 ? 38 : 36,
                    velocity: 95,
                  }))
                : [],
            },
          ],
  });
}
export function sameTarget(a: Target | undefined, b: Target | undefined) {
  return (
    !!a &&
    !!b &&
    a.identity === b.identity &&
    a.name === b.name &&
    a.locator === b.locator &&
    digest(a.tracks) === digest(b.tracks)
  );
}
