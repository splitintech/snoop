import { digest } from "@splitin/spiderman-core";
import type { Note, Song } from "@snoop/song";
import { peer, type Inventory, type Links, type Peer, type Values, type Value, type Field } from "./model.js";

export function ticks(tick: number, from: number, to: number) {
  if (![tick, from, to].every(Number.isSafeInteger) || tick < 0 || from <= 0 || to <= 0)
    throw Error("Invalid timebase");
  const n = BigInt(tick) * BigInt(to),
    d = BigInt(from);
  const result = Number((n * 2n + d) / (2n * d));
  if (!Number.isSafeInteger(result)) throw Error("Time outside safe range");
  return result;
}
export function translate(notes: Note[], from: number, to: number) {
  return notes.map((n) => {
    const tick = ticks(n.tick, from, to),
      end = ticks(n.tick + n.duration, from, to);
    if (end <= tick) throw Error("Note collapses at destination resolution. Use a MIDI transfer.");
    return { ...n, tick, duration: end - tick };
  });
}
export function canonical(song: Song, links: Links): Values {
  const out: Values = { ...links.base, tempo: song.tempos[0]!.bpm };
  for (const link of links.links) {
    const part = song.parts.find((p) => p.id === link.part);
    if (part?.kind === "midi") out[link.part + "/notes"] = part.notes;
  }
  return out;
}
export type Change = {
  field: string;
  prior: Value;
  current: Value;
  edits: Partial<Record<Peer, Value>>;
  winner: Value;
  conflict: boolean;
};
const equal = (a: unknown, b: unknown) => digest(a) === digest(b);
// Compare notes in absolute song ticks, accepting independent additions/deletions.
// When identity is ambiguous keep complete alternatives instead of guessing.
export function mergeNotes(base: Note[], local: Note[], incoming: Note[][]): Note[] | null {
  const key = (n: Note) => n.tick + "@" + n.pitch;
  const sets = [base, local, ...incoming].map((ns) => new Map(ns.map((n) => [key(n), n])));
  if ([base, local, ...incoming].some((ns, i) => ns.length !== sets[i]!.size)) return null;
  const result: Note[] = [];
  const changed: Note[] = [];
  const keys = new Set(sets.flatMap((m) => [...m.keys()]));
  const removed = base.some((n) => sets.slice(1).some((m) => !m.has(key(n))));
  const inserted = [...keys].some((k) => !sets[0]!.has(k));
  if (removed && inserted) return null;
  for (const k of keys) {
    const original = sets[0]!.get(k) ?? null;
    const choices = sets
      .slice(1)
      .map((m) => m.get(k) ?? null)
      .filter((n) => !equal(n, original));
    if (choices.some((n) => !equal(n, choices[0]))) return null;
    const n = choices.length ? choices[0] : original;
    if (choices.length) {
      const region = n ?? original!;
      if (
        changed.some(
          (c) =>
            c.pitch === region.pitch && c.tick < region.tick + region.duration && region.tick < c.tick + c.duration,
        )
      )
        return null;
      changed.push(region);
    }
    if (n) result.push(n);
  }
  // An edited note may also overlap an unchanged held note. Preserve both
  // proposals for review instead of inferring which voice should release.
  const sorted=result.sort((a,b)=>a.tick-b.tick||a.pitch-b.pitch);
  const ends=new Map<number,number>();
  for(const n of sorted){
    if((ends.get(n.pitch)??0)>n.tick)return null;
    ends.set(n.pitch,n.tick+n.duration);
  }
  return sorted;
}
export function changes(base: Values, current: Values, observations: Inventory[]): Change[] {
  const result: Change[] = [];
  for (const [field, prior] of Object.entries(base)) {
    const local = current[field] ?? prior,
      edits: Change["edits"] = {};
    for (const p of observations) {
      const v = p.values[field];
      if (v !== undefined && !equal(v, prior)) edits[p.peer] = v;
    }
    const remote = Object.values(edits);
    if (remote.length === 0 && equal(local, prior)) continue;
    const all = equal(local, prior) ? remote : [local, ...remote];
    let winner = all[0]!,
      conflict = all.some((n) => !equal(n, winner));
    if (conflict) {
      const merged =
        Array.isArray(prior) && Array.isArray(local) && remote.every(Array.isArray)
          ? mergeNotes(prior, local, remote)
          : null;
      winner = merged ?? local;
      conflict = !merged;
    }
    result.push({ field, prior, current: local, edits, winner, conflict });
  }
  return result;
}
export function mappedValues(p: Inventory, links: Links): Inventory {
  const values: Values = {};
  for (const [path, v] of Object.entries(p.values)) {
    const [id, key] = path.split("/");
    if (!key) {
      values[path] = v;
      continue;
    }
    const link = links.links.find((l) => l.tracks[p.peer]?.id === id);
    if (link) values[link.part + "/" + key] = v;
  }
  return { ...p, values };
}
export function destination(path: string, p: Inventory, l: Links) {
  const [id, key] = path.split("/");
  const track = l.links.find((x) => x.part === id)?.tracks[p.peer];
  const field = (key ?? id) as Field;
  if (p.fields?.[field] !== "verified") return null;
  return !key ? path : track ? track.id + "/" + key : null;
}
export function initialValues(song: Song, l: Links, observations: Inventory[]) {
  const result = canonical(song, l);
  for (const p of peer.options) {
    const obs = observations.find((x) => x.peer === p);
    if (!obs) continue;
    for (const [field, v] of Object.entries(mappedValues(obs, l).values))
      if (result[field] === undefined) result[field] = v;
  }
  return result;
}
export function intervals(observations: Inventory[]) {
  const ref = observations[0];
  return observations.slice(1).map((p) => {
    if (!ref?.clock || !p.clock || ref.playing !== p.playing) return { peer: p.peer, available: false as const };
    const sampled = p.clock.sampledAt ?? p.observed, reference = ref.clock.sampledAt ?? ref.observed;
    const elapsed = p.playing && sampled !== undefined && reference !== undefined ? sampled - reference : 0;
    const diff = p.clock.at - ref.clock.at - elapsed;
    return { peer: p.peer, reference: ref.peer, domain: p.clock.domain, referenceDomain: ref.clock.domain,
      available: true as const, min: diff - ref.clock.width, max: diff + p.clock.width };
  });
}
export type Readings = ReturnType<typeof intervals>;
export function sustained(history: Readings[]) {
  if (history.length !== 3) return false;
  return history[0]!.some((r) =>
    [1, -1].some((sign) =>
      history.every((h) => {
        const p = h.find((x) => x.peer === r.peer);
        return p?.available && (sign === 1 ? p.min > 100 : p.max < -100);
      }),
    ),
  );
}
export async function bounded<T>(job: Promise<T>, ms = 7000) {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      job,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error("Timed out. Inspect the actual project before retrying.")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export type Command = "play" | "stop" | "seek";
export async function conduct(
  peers: Inventory[],
  action: Command,
  bar: number,
  send: (p: Inventory, action: Command, bar: number) => Promise<void>,
  valid: () => boolean,
) {
  if (
    action !== "stop" &&
    peers.some((p) => p.recording !== false || p.cycle !== false || p.solo !== false || p.playing !== false)
  )
    throw Error("Stop all apps and verify recording, cycle and solo are off.");
  const stop = async () => {
    const failed: Peer[] = [];
    for (const p of peers)
      try {
        await bounded(send(p, "stop", bar), 3500);
      } catch {
        failed.push(p.peer);
      }
    if (failed.length) throw Error("Use native Stop immediately in " + failed.join(", ") + ". Stop was not confirmed.");
  };
  if (action === "stop") return stop();
  try {
    for (const step of action === "play" ? (["seek", "play"] as const) : (["seek"] as const))
      for (const p of peers) {
        if (!valid()) throw Error("Transport cancelled");
        await bounded(send(p, step, bar));
      }
  } catch (e) {
    await stop();
    throw e;
  }
}
