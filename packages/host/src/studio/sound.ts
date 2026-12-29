import { z } from "zod";
import { Slug, type Song } from "@snoop/song";
import { digest } from "@splitin/spiderman-core";
import { patch, sound, type Inventory, type Links, type Track } from "./model.js";
import type { Adapter } from "./native.js";

export type Patch = z.infer<typeof patch>;
export type Discovery = { candidates: Patch[]; warnings: string[] };
export function rankPatches(data: Discovery, query: string, existing?: z.infer<typeof sound>) {
  const key = (s: string) => s.normalize("NFC").trim().toLowerCase();
  const target = key(query);
  const score = (p: Patch) =>
    (existing?.locked && existing.choice.preset === p.preset && existing.choice.kind === p.kind ? 20 : 0) +
    (existing?.verified && existing.observed?.preset === p.preset && existing.observed?.kind === p.kind ? 10 : 0) +
    (key(p.preset) === target ? 6 : key(p.preset.split("/").at(-1)!) === target ? 4 : 0) +
    (p.kind === "library" ? 1 : 0);
  const candidates = data.candidates
    .map((x) => patch.parse(x))
    .sort((a, b) => score(b) - score(a) || a.preset.localeCompare(b.preset, "en"));
  const exact = candidates.filter((x) => key(x.preset) === target || key(x.preset.split("/").at(-1)!) === target);
  const recommended =
    exact.length === 1 && !existing?.locked ? choose(candidates, exact[0]!.preset, existing, exact[0]) : undefined;
  return { ...data, candidates, recommended };
}
type Sound = z.infer<typeof sound>;
export const soundAction = z.strictObject({
  part: Slug,
  operation: z.enum(["prefer", "restore", "load", "inspect", "manual", "audition", "measure", "accept", "unlock"]),
  candidate: patch.optional(),
  locked: z.boolean().default(false),
  map: z.array(z.string().min(1)).max(128).optional(),
  confirm: z.boolean().default(false),
});
export function choose(candidates: Patch[], desired: string, existing?: Sound, approved?: Patch) {
  if (existing?.locked) return existing.choice;
  if (existing?.verified && existing.observed?.app === "garageband" && existing.observed.preset === desired)
    return existing.observed;
  for (const kind of ["library", "unit"]) {
    const exact = candidates.filter((p) => p.app === "garageband" && p.kind === kind && p.preset === desired);
    if (exact.length === 1) return exact[0]!;
  }
  if (!approved) throw Error("No exact preset. Check installation and activation, or review a specific alternative.");
  return approved;
}
export function soundRoute(l: Links, id: string, p: Patch) {
  const t = l.links.find((x) => x.part === id)?.tracks[p.app];
  if (!t || !l.peers[p.app]) throw Error("Link the assigned track first.");
  return digest([l.peers[p.app]!.identity, t]);
}
export function describe(song: Song, l: Links) {
  return song.parts.map((p) => {
    const row = l.links.find((x) => x.part === p.id),
      record = l.sounds?.find((s) => s.part === p.id);
    const original =
      p.kind === "audio"
        ? (p.source ?? "Original audio")
        : (p.instrument.lmms ?? p.instrument.mpc ?? p.instrument.garageband ?? "Original MIDI");
    return {
      id: p.id,
      name: p.name,
      kind: p.kind,
      drums: p.kind === "midi" && !!p.instrument.drums,
      edit: Object.keys(row?.tracks ?? {}),
      player: row?.player,
      original,
      record,
      stale: l.invalidated.includes(p.id),
    };
  });
}
export async function changeSound(
  song: Song,
  l: Links,
  apps: Inventory[],
  adapter: Adapter,
  q: z.infer<typeof soundAction>,
  ensure: () => void,
  options: Patch[] = [],
) {
  const row = l.links.find((x) => x.part === q.part),
    part = describe(song, l).find((x) => x.id === q.part);
  if (!row || part?.kind !== "midi") throw Error("Keep original audio, samples and Drummer performances as prints.");
  const old = part.record,
    op = q.operation;
  const proposal = op === "restore" ? old?.previous : op === "prefer" ? q.candidate : old?.choice;
  if (!proposal) throw Error("Review a specific patch first.");
  if (old?.locked && digest(old.choice) !== digest(proposal)) throw Error("Unlock the current instrument first.");
  const suggested = choose(options, proposal.preset, old, proposal);
  // A recommendation must never redirect a reviewed choice to a different player or pad map.
  const choice = digest(proposal) === digest(suggested) ? suggested : proposal;
  const route = soundRoute(l, q.part, choice);
  const inv = apps.find((p) => p.peer === choice.app)!,
    track = row.tracks[choice.app]!;
  if (
    !inv ||
    inv.document?.identity !== l.peers[choice.app]?.identity ||
    /drummer|audio|sample/i.test(track.role ?? "")
  )
    throw Error("Verify the software instrument and project.");
  const proposing = op === "prefer" || op === "restore";
  if (proposing && part.drums && (!q.map?.length || !choice.pads || digest(q.map) !== digest(choice.pads)))
    throw Error("Compare drum note and pad assignments before switching.");
  if (!proposing && (!old || old.route !== route)) throw Error("Track identity changed. Review a new proposal.");
  const next: Sound = proposing
    ? {
        part: part.id,
        original: part.original,
        desired: choice.preset,
        choice,
        route,
        locked: q.locked,
        verified: false,
        result: "found",
        presets: { ...old?.presets, [choice.app]: choice.preset },
        previous: old?.result === "accepted" ? old.choice : old?.previous,
      }
    : structuredClone(old!);
  if (op === "unlock") next.locked = false;
  else if (!proposing) {
    if (!adapter.monitor) throw Error("Track selection cannot be verified.");
    await adapter.monitor(inv, track, false);
    ensure();
    if (op !== "inspect" && !q.confirm) throw Error("Confirm this action separately.");
    if (op === "load" && (choice.kind !== "library" || choice.app !== "garageband" || !adapter.patch))
      throw Error("Open this preset manually and confirm the selection.");
    const inspect = async (load = false) => {
      const preset = await adapter.patch?.(inv, track, load ? choice.preset : undefined);
      ensure();
      if (choice.kind === "library" && preset && preset !== choice.preset)
        throw Error("Library path does not match. Inspect the selected track.");
      return choice.kind === "library" && preset === choice.preset;
    };
    const verified = await inspect(op === "load");
    if (op === "manual" || op === "load" || op === "inspect") {
      next.verified = verified;
      next.observed = verified ? choice : undefined;
      next.result = verified ? "selected" : op === "manual" ? "manual" : "found";
    } else {
      if (
        !["selected", "manual", "sent", "silent", "audible", "accepted"].includes(next.result) ||
        (next.verified && !verified)
      )
        throw Error("Inspect the sound or confirm an opaque panel first.");
      if (op === "accept") {
        if (!["sent", "audible", "manual", "selected"].includes(next.result))
          throw Error("Audition the selected sound first.");
        next.result = "accepted";
        row.player = choice.app;
      } else {
        if (!adapter.audition) throw Error("Audition in the native app, then confirm manually.");
        const peak = await adapter.audition(inv, track, op === "measure");
        ensure();
        if (verified && !(await inspect())) throw Error("Patch changed during audition.");
        next.peak = peak;
        next.result = peak === undefined ? "sent" : peak > 0 ? "audible" : "silent";
      }
    }
    await adapter.monitor(inv, track, false);
    ensure();
  }
  if (op !== "unlock") {
    delete next.printed;
    l.invalidated = [...new Set([...l.invalidated, part.id])];
  }
  l.sounds = [...(l.sounds ?? []).filter((s) => s.part !== part.id), sound.parse(next)];
  return l;
}
export async function checkSound(l: Links, id: string, adapter: Adapter, inv: Inventory, t: Track) {
  const s = l.sounds?.find((x) => x.part === id);
  if (!s) return;
  if (s.result !== "accepted" || s.choice.app !== inv.peer || soundRoute(l, id, s.choice) !== s.route)
    throw Error("Review and accept this sound before forwarding.");
  if (s.verified && (await adapter.patch?.(inv, t)) !== s.choice.preset)
    throw Error("Patch changed. Reconfirm the sound.");
}
