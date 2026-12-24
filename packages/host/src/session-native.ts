// The LMMS bridge reads ticks. GarageBand exposes the current bar and beat,
// so report an interval for drift instead of inventing a sub-beat position.
import { z } from "zod";
import { type Song, Slug, Sha256, type Note } from "@snoop/song";
import { digest } from "@splitin/spiderman-core";
import type { Call } from "./transfers.js";

const index = z.int().nonnegative(),
  label = z.string().min(1).max(512);
const document = z.object({ name: label, path: z.string().min(1).nullable() });
const gbTrack = z.object({
  track: z.int().positive(),
  name: label,
  volume: z.number(),
  pan: z.number(),
  muted: z.boolean().optional(),
  soloed: z.boolean().optional(),
});
const clip = z.object({
  index,
  clip_id: index,
  start: index,
  length: z.int().positive(),
  name: z.string(),
  muted: z.boolean(),
});
const lmTrack = z.object({
  index,
  track_id: index,
  name: z.string(),
  type: z.string(),
  instrument: z.string().optional(),
  muted: z.boolean(),
  solo: z.boolean(),
  volume: z.number().optional(),
  panning: z.number().optional(),
  clips: z.array(clip),
});
const project = z.object({
  project_token: label,
  name: z.string(),
  tempo: z.number().positive(),
  ticks_per_bar: z.int().positive(),
  numerator: z.int().positive(),
  denominator: z.int().positive(),
  position: index,
  playing: z.boolean(),
  paused: z.boolean(),
});
const clock = z.object({
  playing: z.boolean(),
  recording: z.boolean().optional(),
  cycle: z.boolean().optional(),
  bar: z.int().positive().optional(),
  beat: z.int().positive().optional(),
});
const settings = z.object({
  tempo: z.number().positive(),
  timeSignature: z.string().optional(),
  keySignature: z.string().optional(),
});
export const identity = z.strictObject({
  garageband: document,
  lmms: z.strictObject({ name: z.string(), project_token: label }),
});
export type Pair = z.infer<typeof identity>;
export const route = z.strictObject({
  partId: Slug,
  gbTrack: z.int().positive(),
  lmmsTrack: index,
  clip: index.optional(),
  player: z.enum(["garageband", "lmms"]),
  garagebandPatch: z.array(label).min(1).max(12).optional(),
  lmmsPreset: z
    .string()
    .regex(/^[a-z0-9][a-z0-9 _-]{0,99}\.xpf$/i)
    .optional(),
});
const link = route.extend({
  gbName: label,
  lmmsName: z.string(),
  trackId: index,
  clipId: index.optional(),
  clipStart: index.optional(),
  songHash: Sha256,
  lmmsHash: Sha256.optional(),
  renderId: Slug.optional(),
  renderVerified: z.boolean().optional(),
  renderHash: Sha256.optional(),
  printHash: Sha256.optional(),
  renderOwner: z.enum(["garageband", "lmms"]).optional(),
  mix: z
    .strictObject({
      gbVolume: z.number(),
      gbPan: z.number(),
      lmmsVolume: z.number().optional(),
      lmmsPan: z.number().optional(),
    })
    .optional(),
  presetHash: Sha256.optional(),
});
export const binding = z.strictObject({
  version: z.literal(1),
  pair: identity,
  links: z.array(link).min(1).max(128),
  prints: z
    .array(z.strictObject({ id: Slug, app: z.enum(["garageband", "lmms"]), hash: Sha256 }))
    .max(256)
    .optional(),
});
export type Binding = z.infer<typeof binding>;
export type Link = Binding["links"][number];
export const linkPath = "session/link.json";
export function expect(ok: unknown, why: string): asserts ok {
  if (!ok) throw Error(why);
}
export function same(a: unknown, b: unknown) {
  return digest(a) === digest(b);
}
export async function garage(call: Call) {
  const { documents } = z.object({ documents: z.array(document).length(1) }).parse(await call("gb_status", {}));
  return documents[0]!;
}
export async function verifyGarage(call: Call, pair: Pair) {
  expect(same(await garage(call), pair.garageband), "GarageBand project changed. Reconnect the session.");
}
export async function verifyPair(call: Call, pair: Pair) {
  const [, lm] = await Promise.all([
    verifyGarage(call, pair),
    call("lmms_live_inspect", { view: "project" }).then((v) => project.parse(v)),
  ]);
  expect(
    lm.project_token === pair.lmms.project_token && lm.name === pair.lmms.name,
    "LMMS project changed. Reconnect the session.",
  );
  return lm;
}
export async function probe(call: Call, expected?: Pair) {
  const gb = await garage(call);
  if (expected) expect(same(expected.garageband, gb), "GarageBand project changed.");
  const lm = project
    .extend({ tracks: z.array(lmTrack) })
    .parse(await call("lmms_live_inspect", { view: "arrangement" }));
  const pair = { garageband: gb, lmms: { name: lm.name, project_token: lm.project_token } };
  if (expected) expect(same(expected, pair), "LMMS project changed.");
  const config = settings.parse(await call("gb_get_project_settings", {}));
  const tracks = z.object({ tracks: z.array(gbTrack) }).parse(await call("gb_get_mix", {})).tracks;
  const transport = clock.parse(await call("gb_transport", { action: "status" }));
  await verifyPair(call, pair);
  return { pair, garageband: { ...config, ...transport, tracks }, lmms: lm };
}
export type Snapshot = Awaited<ReturnType<typeof probe>>;
export function stopped(s: Snapshot) {
  expect(
    !s.lmms.playing && !s.lmms.paused && !s.garageband.playing && s.garageband.recording === false,
    "Stop both apps and verify GarageBand recording is off.",
  );
}
export function grid(song: Song, s: Snapshot, tempo = true) {
  const meter = song.meters[0]!,
    bpm = song.tempos[0]!.bpm;
  expect(song.tempos.length === 1 && song.meters.length === 1, "Use a constant tempo and meter for paired transport.");
  expect(
    s.lmms.numerator === meter.numerator &&
      s.lmms.denominator === meter.denominator &&
      s.lmms.ticks_per_bar === (192 * meter.numerator) / meter.denominator &&
      s.garageband.timeSignature?.replace(/\s/g, "") === meter.numerator + "/" + meter.denominator,
    "Show the GarageBand meter and match both projects to the song.",
  );
  if (tempo)
    expect(bpm === s.lmms.tempo && bpm === s.garageband.tempo, "Match both project tempos to the revision first.");
  return { bpm, meter };
}
export function drift(g: z.infer<typeof clock>, l: z.infer<typeof project>, elapsedMs: number) {
  if (!g.bar || !g.beat || g.beat > l.numerator || g.playing !== l.playing) return null;
  const width = l.ticks_per_bar / l.numerator;
  const msPerTick = 60000 / (48 * l.tempo);
  const delta = (l.position - ((g.bar - 1) * l.ticks_per_bar + (g.beat - 1) * width)) * msPerTick;
  const slack = l.playing ? elapsedMs : 0;
  const minMs = Math.floor(delta - width * msPerTick - slack),
    maxMs = Math.ceil(delta + slack);
  return {
    minMs,
    maxMs,
    elapsedMs: Math.ceil(elapsedMs),
    direction: minMs > 0 ? "lmms-ahead" : maxMs < 0 ? "garageband-ahead" : "within-resolution",
  };
}
export async function measure(call: Call, pair: Pair) {
  const t = performance.now();
  const [g, l] = await Promise.all([
    call("gb_transport", { action: "status" }).then((x) => clock.parse(x)),
    call("lmms_live_inspect", { view: "project" }).then((x) => project.parse(x)),
  ]);
  const duration = performance.now() - t;
  expect(l.project_token === pair.lmms.project_token, "LMMS project changed.");
  await verifyGarage(call, pair);
  return { garageband: g, lmms: l, drift: drift(g, l, duration) };
}
export function mapping(s: Snapshot, r: z.infer<typeof route>) {
  const g = s.garageband.tracks.filter((t) => t.track === r.gbTrack),
    l = s.lmms.tracks.filter((t) => t.index === r.lmmsTrack);
  expect(g.length === 1 && l.length === 1, "Missing or ambiguous native track");
  const gb = g[0]!,
    lm = l[0]!;
  expect(
    s.garageband.tracks.filter((t) => t.name === gb.name).length === 1,
    "Give GarageBand tracks unique names first.",
  );
  const c = r.clip === undefined ? undefined : lm.clips.find((c) => c.index === r.clip);
  if (r.clip !== undefined) expect(c && lm.type === "instrument", "Select an existing LMMS instrument clip.");
  return { gb, lm, c };
}
export function mapped(s: Snapshot, r: Link) {
  const { gb, lm, c } = mapping(s, r);
  expect(
    gb.name === r.gbName &&
      lm.track_id === r.trackId &&
      lm.name === r.lmmsName &&
      c?.clip_id === r.clipId &&
      c?.start === r.clipStart,
    "Track or clip changed. Reconnect before editing.",
  );
  return { gb, lm, c };
}
export function one<T>(values: T[], key: (v: T) => string | number) {
  return new Set(values.map(key)).size === values.length;
}
export const event = z.object({
  key: z.int().min(12).max(119),
  pos: index,
  length: z.int().positive(),
  volume: z.int().min(0).max(200),
  panning: z.number().optional(),
});
export type Event = z.infer<typeof event>;
function sorted(notes: Event[]) {
  return notes.sort((a, b) => a.pos - b.pos || a.key - b.key || a.length - b.length || a.volume - b.volume);
}
export async function nativeNotes(call: Call, pair: Pair, r: z.infer<typeof route>) {
  const response = z
    .object({ project_token: label, clip_hash: Sha256, notes: z.array(event).max(512) })
    .parse(await call("lmms_live_inspect", { view: "notes", track_index: r.lmmsTrack, pattern_index: r.clip }));
  expect(response.project_token === pair.lmms.project_token, "LMMS project changed.");
  expect(
    response.notes.every((n) => !n.panning),
    "Per-note panning requires manual reconciliation.",
  );
  return {
    notes: sorted(response.notes.map(({ key, pos, length, volume }) => ({ key, pos, length, volume }))),
    fingerprint: response.clip_hash,
  };
}
export function toLive(notes: Note[], ppq: number, start: number) {
  return sorted(
    notes.map((n) => ({
      key: n.pitch,
      pos: Math.round((n.tick * 48) / ppq) - start,
      length: Math.max(1, Math.round((n.duration * 48) / ppq)),
      volume: Math.round((n.velocity * 100) / 127),
    })),
  );
}
export function toSong(notes: Event[], ppq: number, start: number) {
  return notes.map((n) => ({
    pitch: n.key,
    tick: Math.round(((n.pos + start) * ppq) / 48),
    duration: Math.max(1, Math.round((n.length * ppq) / 48)),
    velocity: Math.max(1, Math.min(127, Math.round((n.volume * 127) / 100))),
  }));
}
export function direction(local: boolean, remote: boolean, equal: boolean) {
  return equal ? "matched" : local && remote ? "conflict" : remote ? "pull" : local ? "push" : "different";
}
export async function compare(song: Song, s: Snapshot, r: Link, call: Call) {
  const { c } = mapped(s, r);
  const p = song.parts.find((p) => p.id === r.partId);
  expect(c && p?.kind === "midi", "Select a mapped MIDI part and clip");
  const { notes: remote, fingerprint } = await nativeNotes(call, s.pair, r);
  const local = toLive(p.notes, song.ppq, c.start);
  const state = direction(r.songHash !== digest(p.notes), r.lmmsHash !== digest(remote), same(local, remote));
  return {
    state,
    local,
    remote,
    part: p,
    clip: c,
    fingerprint,
    review: digest({ pair: s.pair, r, local, remote, c, fingerprint }),
  };
}
// Each stop is independently guarded. A failed meter or mix read must not
// prevent stopping the other, still identifiable, project.
export async function stopPair(call: Call, pair: Pair) {
  const out = await Promise.allSettled([
    call("lmms_live_transport", { action: "stop", project_token: pair.lmms.project_token }),
    verifyGarage(call, pair).then(async () => {
      const state = clock.parse(await call("gb_transport", { action: "status" }));
      expect(state.recording === false, "Recording or unknown state");
      if (state.playing) await call("gb_transport", { action: "stop" });
    }),
  ]);
  expect(
    out.every((x) => x.status === "fulfilled"),
    "Stop outcome uncertain. Check both transports.",
  );
  const state = await measure(call, pair);
  expect(!state.garageband.playing && !state.lmms.playing && !state.lmms.paused, "Stop readback failed");
  return state;
}
export async function transport(call: Call, s: Snapshot, song: Song, action: "play" | "seek", bar: number) {
  const pair = s.pair;
  const command = (action: string, position?: number) =>
    call("lmms_live_transport", {
      action,
      project_token: pair.lmms.project_token,
      ...(position === undefined ? {} : { position }),
    });
  stopped(s);
  grid(song, s);
  expect(s.garageband.cycle === false, "Disable GarageBand cycle before paired transport.");
  const position = (bar - 1) * s.lmms.ticks_per_bar;
  expect((position * song.ppq) / 48 < song.lengthTicks, "Bar outside the arrangement");
  await verifyPair(call, pair);
  await call("gb_transport", { action: "playhead", bar });
  await verifyPair(call, pair);
  await command("seek", position);
  const cued = await measure(call, pair);
  expect(
    !cued.garageband.playing &&
      cued.garageband.recording === false &&
      !cued.lmms.playing &&
      cued.garageband.bar === bar &&
      cued.garageband.beat === 1 &&
      cued.lmms.position === position,
    "Seek readback failed. Inspect both playheads.",
  );
  if (action === "seek") return cued;
  try {
    const out = await Promise.allSettled([command("play"), call("gb_transport", { action: "continue" })]);
    expect(
      out.every((x) => x.status === "fulfilled"),
      "A transport did not start.",
    );
    const started = await measure(call, pair);
    expect(started.garageband.playing && started.lmms.playing, "Start readback failed");
    return started;
  } catch {
    await stopPair(call, pair);
    throw Error("Paired start uncertain. Stop requested on both apps. Check playback before retrying.");
  }
}
