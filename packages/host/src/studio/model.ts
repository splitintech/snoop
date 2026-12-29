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
  resource: Sha256.optional(),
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
  edition?: string;
  activation?: "active" | "inactive" | "unknown";
  playing?: boolean;
  recording?: boolean;
  cycle?: boolean;
  solo?: boolean;
  clock?: { at: number; width: number; sampledAt?: number; domain?: string };
  values: Values;
  observed?: number;
  input?: string;
  fields?: Partial<Record<Field, "read" | "verified">>;
};
type Operation = { read: string; write?: string; readback?: string };
const gbMix = { read: "gb_get_mix", write: "gb_set_track", readback: "gb_get_mix" };
const lmMix = { read: "get_arrangement", write: "update_track", readback: "get_arrangement" };
const clipRead = { read: "get_notes" };
const operations: Record<Peer, Partial<Record<Field, Operation>>> = {
  garageband: {
    tempo: { read: "gb_get_project_settings", write: "gb_set_project_settings", readback: "gb_get_project_settings" },
    meter: { read: "gb_get_project_settings" }, key: { read: "gb_get_project_settings" },
    volume: gbMix, pan: gbMix, transport: { read: "gb_transport", write: "gb_transport", readback: "gb_transport" },
    playhead: { read: "gb_transport" },
  },
  lmms: {
    tempo: { read: "get_arrangement", write: "studio_tempo", readback: "get_arrangement" },
    meter: { read: "get_arrangement" }, notes: { ...clipRead, write: "replace_notes", readback: "get_notes" },
    velocity: clipRead, duration: clipRead, position: clipRead,
    volume: lmMix, pan: lmMix, transport: { read: "get_arrangement", write: "transport", readback: "get_arrangement" },
    playhead: { read: "get_arrangement" },
  },
  mpc: {
    tempo: { read: "Tempo control", write: "Tempo control", readback: "Tempo control" },
    meter: { read: "Time Signature control" },
    transport: { read: "Transport controls", write: "Play/Stop controls", readback: "Transport controls" },
    playhead: { read: "Bar and Beat controls" },
  },
};
export function capabilities(p: Inventory) {
  return fields.map((field) => {
    const op = operations[p.peer][field];
    const component = p.peer === "lmms" && ["velocity", "duration", "position"].includes(field);
    const mode = p.fields?.[field] ?? (component && p.fields?.notes ? "read" : undefined);
    const active = p.status === "ready" && !!mode && !!op;
    const write = active && mode === "verified" && !!op.write;
    const verify = active && !!op.readback;
    return {
      field,
      app: p.peer,
      version: p.version ?? "unknown",
      observe: active, write, verify, matrixVersion: 2,
      operations: { observe: active ? op.read : undefined, write: write ? op.write : undefined,
        verify: verify ? op.readback : undefined },
      source: active ? "poll" : "reviewed transfer",
      edition: p.edition ?? (p.peer === "mpc" ? "Unverified" : p.peer === "lmms" ? "LMMS" : "GarageBand"),
      qualification:"unqualified" as const,
      notification:false,
      precision: field === "playhead" ? p.clock?.width : field === "notes" && p.peer === "lmms" ? 48 : undefined,
      state: field === "transport" ? "transport" : "stopped",
      requires: p.peer === "lmms" ? "matching bridge and project token" : p.peer === "garageband" ? "Accessibility and Automation" : "activated Beats edition and Accessibility",
      evidence: mode ? "Adapter available · live verification pending" : "No live evidence",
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
export type InstrumentPatch = z.infer<typeof patch>;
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
    publishedTakes: z.array(z.uuid()).optional(),
    invalidated: z.array(Slug).default([]),
    handoffs: z.array(z.strictObject({
      peer, project: Sha256, field: z.string().min(1), expected: Sha256, observed: Sha256.optional(),
      reason: z.enum(["unavailable", "quantization"]),
    })).max(4096).optional(),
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
// A suggestion is never an instruction to write. Changed assignments must
// pass review and fresh document checks in the coordinator.
export function suggestionsFor(song:Song,apps:Inventory[],prior?:Links) {
  const norm=(s:string)=>s.trim().normalize("NFC").toLowerCase();
  return song.parts.flatMap((part,index)=>apps.flatMap(app=>{
    const doc=app.document;
    if(!doc)return [];
    const old=prior?.peers[app.peer]?.identity===doc.identity?prior?.links.find(x=>x.part===part.id)?.tracks[app.peer]:undefined;
    const ranked=doc.tracks.map((t,i)=>{
      const notes=app.values[t.id+"/notes"];
      const content=part.kind==="midi" && !!part.notes.length && Array.isArray(notes) && digest(part.notes)===digest(notes);
      const name=norm(t.name)===norm(part.name);
      const role=!t.role || t.role===part.kind;
      const stable=!!old && old.id===t.id;
      const moved=stable && (old.clip!==t.clip || old.start!==t.start || old.name!==t.name || prior!.peers[app.peer]!.tracks.findIndex(k=>k.id===t.id)!==i);
      const reasons=[stable?"previous track ID":"",content?"matching notes":"",name?"matching name":"",t.role&&role?"matching role":"",i===index?"same position":"",moved?"changed track or clip":"",role?"":"different role"].filter(Boolean);
      return {track:t,score:(stable?100:0)+(content?40:0)+(name?20:0)+(role?2:0)+(i===index?1:0),reasons,eligible:role&&!moved&&(stable||content||name)};
    }).sort((a,b)=>b.score-a.score);
    const first=ranked[0]; if(!first)return [];
    const ambiguous=ranked.some((x,i)=>i>0&&first.score-x.score<=1)||song.parts.some(x=>x.id!==part.id&&norm(x.name)===norm(part.name));
    return [{part:part.id,peer:app.peer,track:first.track,eligible:first.eligible&&!ambiguous,reason:(ambiguous?"Ambiguous · ":"")+first.reasons.join(", ")}];
  }));
}
export function proposed(song:Song,peers:Links["peers"],apps?:Inventory[],prior?:Links) {
  const choices=suggestionsFor(song,apps??peer.options.flatMap(p=>peers[p]?[{peer:p,status:"ready" as const,detail:"",values:{},document:peers[p]}]:[]),prior);
  const rows:Mapping[]=[];
  for(const part of song.parts){
    const tracks:Mapping["tracks"]={};
    for(const c of choices.filter(c=>c.part===part.id && c.eligible)){
      if(choices.filter(x=>x.eligible && x.peer===c.peer && x.track.id===c.track.id).length===1)tracks[c.peer]=c.track;
    }
    const player=peer.options.find(p=>tracks[p]);
    if(player)rows.push({part:part.id,player,tracks});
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
