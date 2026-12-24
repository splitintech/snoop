import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { digest } from "@splitin/spiderman-core";
import { Sha256, Slug, type readRevision, type RevisionFile, type Song } from "@snoop/song";
import { checkedBytes, hash, source, type Roots, type Call } from "./transfers.js";
import type { Risk } from "./tools.js";
import {
  binding,
  linkPath,
  same,
  expect,
  identity,
  route,
  grid,
  stopped,
  probe,
  one,
  mapping,
  mapped,
  compare,
  nativeNotes,
  toSong,
  transport,
  event,
  stopPair,
  measure,
  verifyPair,
  type Binding,
  type Link,
  type Snapshot,
} from "./session-native.js";
import { mediaTools } from "./session-media.js";

type Base = Awaited<ReturnType<typeof readRevision>>;
export type SessionContext = {
  roots: Roots;
  call: Call;
  current: (songId: string, n: number) => Promise<Base>;
  commit: (song: Song, base: Base, note: string, files?: RevisionFile[]) => Promise<unknown>;
  recheck: (b: Base) => Promise<void>;
  add: <T extends z.ZodObject>(
    name: string,
    description: string,
    input: T,
    risk: Risk,
    run: (q: z.infer<T>) => Promise<unknown>,
    job?: boolean,
    resourceKey?: string,
  ) => void;
};
export async function readLink(b: Base) {
  if (b.manifest.files.some((f) => f.path === "session/disconnected.json")) return null;
  const file = b.manifest.files.find((f) => f.path === linkPath);
  return file ? binding.parse(JSON.parse((await checkedBytes(b.dir, linkPath, file.sha256)).toString())) : null;
}
export function linkFile(session: Binding) {
  return { path: linkPath, data: JSON.stringify(binding.parse(session)) };
}
function findLink(session: Binding, id: string) {
  const link = session.links.find((r) => r.partId === id);
  expect(link, "Part is not mapped.");
  return link;
}
export function renderKey(song: Song, id: string) {
  return digest({
    part: song.parts.find((p) => p.id === id) ?? null,
    tempos: song.tempos,
    meters: song.meters,
    keys: song.keys,
    ppq: song.ppq,
  });
}
export function playbackParts(song: Song, session: Binding, ids?: string[]) {
  const selected = new Set(ids ?? song.parts.map((p) => p.id));
  for (const p of session.prints ?? []) {
    if (selected.has(p.id)) expect(p.hash === renderKey(song, p.id), "Refresh the stale native stem " + p.id);
  }
  for (const r of session.links) {
    expect(
      song.parts.some((p) => p.id === r.partId),
      "Missing mapped part. Reconnect the session.",
    );
    if (!r.renderId) {
      expect(
        r.player !== "garageband" || !selected.has(r.partId),
        "Collect a verified GarageBand stem for " + r.partId + " before exporting.",
      );
      continue;
    }
    if (!ids) {
      const owns = r.player === (r.renderOwner ?? "garageband");
      expect(owns || r.player !== "garageband", "Collect the selected GarageBand instrument before exporting.");
      expect(!owns || selected.has(r.renderId), "Refresh the missing or stale stem for " + r.partId);
      selected.delete(owns ? r.partId : r.renderId);
    }
    if (selected.has(r.renderId)) {
      expect(!selected.has(r.partId), "Choose one version of " + r.partId + " to avoid doubling.");
      expect(
        r.renderVerified &&
          r.renderHash === renderKey(song, r.partId) &&
          song.parts.some(
            (p) => p.id === r.renderId && p.kind === "audio" && (!r.printHash || digest(p) === r.printHash),
          ),
        "Refresh the unverified or stale stem for " + r.partId,
      );
    }
  }
  return [...selected];
}
function inventory(s: Snapshot) {
  return digest({
    pair: s.pair,
    gb: s.garageband.tracks.map(({ track, name }) => [track, name]),
    lm: s.lmms.tracks.map(({ index, name, track_id, type, clips }) => [index, name, track_id, type, clips]),
  });
}
function review(song: Song, session: Binding | null) {
  const advice: string[] = [];
  if (song.tempos.length > 1 || song.meters.length > 1) advice.push("Use aligned audio for tempo or meter changes.");
  const lanes = song.parts.map((p) => {
    const r = session?.links.find((l) => l.partId === p.id);
    if (p.kind === "audio") return { id: p.id, start: p.startTick, kind: p.kind };
    const ends = new Map<number, number>();
    let overlaps = 0,
      peaks = 0,
      last = 0;
    for (const n of p.notes) {
      if (n.tick < (ends.get(n.pitch) ?? 0)) overlaps++;
      if (n.velocity === 127) peaks++;
      ends.set(n.pitch, Math.max(ends.get(n.pitch) ?? 0, n.tick + n.duration));
      last = Math.max(last, n.tick + n.duration);
    }
    if (!p.notes.length) advice.push(p.name + " is empty. Exclude it from MIDI handoff.");
    if (overlaps) advice.push(p.name + " has " + overlaps + " overlapping same-pitch notes. Check note releases.");
    if (peaks) advice.push(p.name + " has " + peaks + " maximum-velocity hits. Check dynamics before mixing.");
    if (r?.player === "garageband" && !r.renderId)
      advice.push("Collect a GarageBand stem for " + p.name + " to preserve its sound in LMMS.");
    return { id: p.id, kind: p.kind, start: p.notes[0]?.tick, end: last, notes: p.notes.length, overlaps, peaks };
  });
  if (session)
    try {
      playbackParts(song, session);
    } catch (e) {
      advice.push(String(e));
    }
  return { advice, lanes };
}
function audible(s: Snapshot, r: Link) {
  const { gb, lm, c } = mapped(s, r);
  return (
    !gb.soloed &&
    !lm.solo &&
    (r.player === "lmms" ? gb.muted === true && !lm.muted && !c?.muted : gb.muted === false && lm.muted)
  );
}
const part = source.extend({ partId: Slug });
export function sessionTools(ctx: SessionContext) {
  const { add, roots, call, commit, current, recheck } = ctx;
  const get = ({ songId, revision }: z.infer<typeof source>) => current(songId, revision);
  const linked = async (q: z.infer<typeof source>) => {
    const base = await get(q),
      session = await readLink(base);
    expect(session, "Connect both projects first.");
    return { base, session };
  };
  const live = async (q: z.infer<typeof source>) => {
    const result = await linked(q);
    const snapshot = await probe(call, result.session.pair);
    stopped(snapshot);
    await recheck(result.base);
    return { ...result, snapshot };
  };
  add(
    "snoop_session_inspect",
    "Review arrangement, native tracks, playback routing and pending edits. Live inspection reads both open projects.",
    source.extend({ live: z.boolean().default(false) }),
    "read",
    async (q) => {
      const base = await get(q),
        session = await readLink(base);
      const result = { session, ...review(base.song, session) };
      if (!q.live) return result;
      const snapshot = await probe(call);
      const changes = [];
      if (session && same(session.pair, snapshot.pair)) {
        for (const r of session.links) {
          try {
            expect(
              base.song.parts.some((p) => p.id === r.partId),
              "Part removed",
            );
            const ready = audible(snapshot, r);
            if (!ready)
              result.advice.push("Route " + r.gbName + " to " + r.player + " before playback. Check mute and solo.");
            if (r.clip === undefined) changes.push({ partId: r.partId, state: "audio", ready });
            else {
              const { state, local, remote, review } = await compare(base.song, snapshot, r, call);
              changes.push({
                partId: r.partId,
                state,
                ready,
                review,
                songNotes: local.length,
                lmmsNotes: remote.length,
              });
            }
          } catch (e) {
            changes.push({ partId: r.partId, state: "blocked", message: String(e) });
          }
        }
      } else if (session) result.advice.push("Open the linked projects or review and reconnect the new pair.");
      try {
        grid(base.song, snapshot);
      } catch (e) {
        result.advice.push(String(e));
      }
      await verifyPair(call, snapshot.pair);
      return { ...result, snapshot, inventory: inventory(snapshot), changes };
    },
  );
  add(
    "snoop_session_bind",
    "Save the reviewed project identities, track links, playback owners and instrument choices in a new revision.",
    source.extend({ pair: identity, inventory: Sha256, tracks: z.array(route).min(1).max(128) }),
    "write",
    async (q) => {
      const base = await get(q),
        old = await readLink(base),
        s = await probe(call, q.pair);
      stopped(s);
      expect(s.pair.garageband.path && s.pair.lmms.name, "Save both projects first.");
      expect(q.inventory === inventory(s), "Track inventory changed. Inspect again.");
      expect(
        one(q.tracks, (r) => r.partId) && one(q.tracks, (r) => r.gbTrack) && one(q.tracks, (r) => r.lmmsTrack),
        "Map each part and native track only once.",
      );
      if (old?.prints?.length) expect(same(old.pair, s.pair), "Disconnect existing prints before changing projects.");
      const session: Binding = { version: 1, pair: s.pair, links: [], prints: old?.prints };
      for (const r of q.tracks) {
        const { gb, lm, c } = mapping(s, r);
        const p = base.song.parts.find((p) => p.id === r.partId);
        expect(p && (!c || p.kind === "midi"), "Select a compatible song part.");
        expect(!old?.prints?.some((t) => t.id === p.id), "Disconnect before mapping an unlinked print.");
        expect(!old?.links.some((t) => t.renderId === p.id), "Map the source part instead of its collected stem.");
        const a: Link = {
          ...r,
          gbName: gb.name,
          lmmsName: lm.name,
          trackId: lm.track_id,
          songHash: digest(p.kind === "midi" ? p.notes : p),
        };
        if (c) {
          a.clipId = c.clip_id;
          a.clipStart = c.start;
          a.lmmsHash = digest((await nativeNotes(call, s.pair, r)).notes);
        }
        if (r.lmmsPreset) a.presetHash = hash(await checkedBytes(roots.lmms, r.lmmsPreset));
        const previous = old?.links.find((t) => t.partId === p.id);
        if (
          previous &&
          same(old!.pair, s.pair) &&
          previous.trackId === a.trackId &&
          previous.clipId === a.clipId &&
          previous.clipStart === a.clipStart
        ) {
          // Changing a playback owner or a different track is not a decision
          // about conflicting MIDI edits. Preserve the last agreed baseline.
          a.songHash = previous.songHash;
          a.lmmsHash = previous.lmmsHash;
        }
        if (previous?.renderId && base.song.parts.some((t) => t.id === previous.renderId)) {
          a.renderId = previous.renderId;
          if (
            same(old!.pair.garageband, q.pair.garageband) &&
            previous.gbName === gb.name &&
            previous.gbTrack === gb.track &&
            same(previous.garagebandPatch ?? null, r.garagebandPatch ?? null)
          ) {
            a.renderOwner = previous.renderOwner;
            a.printHash = previous.printHash;
            a.mix = previous.mix;
            a.renderVerified =
              previous.renderVerified &&
              (previous.renderOwner !== "lmms" ||
                (previous.presetHash === a.presetHash &&
                  previous.trackId === a.trackId &&
                  same(old!.pair.lmms, q.pair.lmms)));
            a.renderHash = previous.renderHash;
          }
        }
        session.links.push(a);
      }
      expect(
        !old?.links.some(
          (t) =>
            t.renderId &&
            base.song.parts.some((p) => p.id === t.renderId) &&
            !q.tracks.some((a) => a.partId === t.partId),
        ),
        "Keep links to collected stems or remove their audio from the song first.",
      );
      const refreshed = await probe(call, q.pair);
      stopped(refreshed);
      expect(inventory(refreshed) === q.inventory, "Tracks changed during binding.");
      return commit(base.song, base, "Connect GarageBand and LMMS", [linkFile(session)]);
    },
  );
  add(
    "snoop_session_notes",
    "Reconcile a reviewed MIDI clip. Pull creates a revision. Push replaces unsaved LMMS notes, preserving the prior values in the revision.",
    part.extend({
      review: Sha256,
      direction: z.enum(["pull", "push", "sync"]),
      resolveConflict: z.boolean().default(false),
    }),
    "write",
    async (q) => {
      const { base, session, snapshot } = await live(q);
      grid(base.song, snapshot);
      const link = findLink(session, q.partId);
      const {
        review,
        local,
        remote,
        clip,
        part: p,
        state,
        fingerprint,
      } = await compare(base.song, snapshot, link, call);
      expect(q.review === review, "Clip changed since review. Inspect again.");
      expect(state !== "matched", "Already matched.");
      expect(
        state !== "conflict" || q.resolveConflict,
        "Conflict. Choose and explicitly confirm which version to keep.",
      );
      const direction = q.direction === "sync" ? state : q.direction;
      expect(direction === "pull" || direction === "push", "Choose which version to keep.");
      const files: RevisionFile[] = [
        { path: "source/clip.json", data: JSON.stringify({ review, remote, clip, direction }) },
      ];
      if (direction === "pull") {
        expect(
          remote.length && remote.every((n) => n.volume > 0 && n.volume <= 100),
          "Empty or extended-dynamics clip. Review in LMMS.",
        );
        p.notes = toSong(remote, base.song.ppq, clip.start);
        for (const n of p.notes) base.song.lengthTicks = Math.max(base.song.lengthTicks, n.tick + n.duration);
      } else {
        expect(
          local.length &&
            local.length <= 512 &&
            local.every((n) => event.safeParse(n).success && n.pos + n.length <= clip.length && n.volume > 0),
          "Choose 1–512 notes that fit the selected clip.",
        );
        await verifyPair(call, session.pair);
        await call("lmms_live_replace_notes", {
          project_token: session.pair.lmms.project_token,
          track_index: link.lmmsTrack,
          pattern_index: link.clip,
          expected_clip: fingerprint,
          notes: local,
        });
      }
      try {
        const end = await probe(call, session.pair);
        stopped(end);
        const result = await compare(base.song, end, link, call);
        expect(
          result.state === "matched" && same(result.remote, direction === "push" ? local : remote),
          "Note readback failed",
        );
        link.songHash = digest(p.notes);
        link.lmmsHash = digest(result.remote);
        return await commit(base.song, base, "Reconcile " + q.partId + " · " + direction, [
          ...files,
          linkFile(session),
        ]);
      } catch (e) {
        if (direction === "push") throw Error("LMMS edit outcome uncertain. Inspect before retrying. " + String(e));
        throw e;
      }
    },
  );
  add(
    "snoop_session_watch",
    "Sample playheads and report the possible drift interval including read latency.",
    source.extend({ samples: z.int().min(1).max(6).default(1) }),
    "read",
    async (q) => {
      const { base, session } = await linked(q);
      grid(base.song, await probe(call, session.pair));
      const readings = [];
      for (let i = 0; i < q.samples; i++) {
        if (i) await wait(300);
        readings.push(await measure(call, session.pair));
      }
      return { readings };
    },
  );
  add(
    "snoop_session_resync",
    "Confirm sustained drift, stop safely and re-cue both linked projects at a reviewed bar. Optionally resume.",
    source.extend({
      bar: z.int().min(1).max(9999),
      toleranceMs: z.int().min(0).max(2000).default(100),
      resume: z.boolean().default(false),
    }),
    "write",
    async (q) => {
      const { base, session } = await linked(q);
      const s = await probe(call, session.pair);
      grid(base.song, s);
      expect(
        s.garageband.cycle === false && s.garageband.recording === false && s.garageband.playing && s.lmms.playing,
        "Use resync during paired playback with cycle and recording off.",
      );
      expect(
        ((q.bar - 1) * s.lmms.ticks_per_bar * base.song.ppq) / 48 < base.song.lengthTicks,
        "Bar outside the arrangement",
      );
      const readings = [];
      for (let i = 0; i < 3; i++) {
        if (i) await wait(250);
        const point = await measure(call, session.pair);
        expect(
          point.garageband.playing &&
            point.lmms.playing &&
            point.garageband.recording === false &&
            point.garageband.cycle === false &&
            point.drift,
          "Cannot confirm drift or transport state.",
        );
        readings.push(point.drift);
      }
      const ahead = readings.every((r) => r.minMs > q.toleranceMs);
      const behind = readings.every((r) => r.maxMs < -q.toleranceMs);
      if (!ahead && !behind) return { corrected: false, readings };
      await recheck(base);
      await stopPair(call, session.pair);
      const stoppedPair = await probe(call, session.pair);
      if (q.resume)
        expect(
          !stoppedPair.garageband.tracks.some((t) => t.soloed !== false) &&
            !stoppedPair.lmms.tracks.some((t) => t.solo) &&
            session.links.every((r) => audible(stoppedPair, r)),
          "Check routing before resuming. Both projects stopped.",
        );
      await recheck(base);
      const after = await transport(call, stoppedPair, base.song, q.resume ? "play" : "seek", q.bar);
      return { corrected: true, readings, after };
    },
  );
  add(
    "snoop_session_transport",
    "Cue both apps at a bar, start together with verified routing, or stop both. Timing is best effort.",
    source.extend({ action: z.enum(["play", "seek", "stop"]), bar: z.int().min(1).max(9999).default(1) }),
    "write",
    async (q) => {
      const { base, session } = await linked(q);
      if (q.action === "stop") return stopPair(call, session.pair);
      const s = await probe(call, session.pair);
      if (q.action === "play") {
        expect(
          !s.garageband.tracks.some((t) => t.soloed !== false) && !s.lmms.tracks.some((t) => t.solo),
          "Clear solo and check track controls.",
        );
        expect(
          session.links.every((r) => base.song.parts.some((p) => p.id === r.partId) && audible(s, r)),
          "Check mapped track routing before playback.",
        );
      }
      await recheck(base);
      return transport(call, s, base.song, q.action, q.bar);
    },
  );
  add(
    "snoop_session_tempo",
    "Set constant tempo in both projects to the song and verify both readings.",
    source,
    "write",
    async (q) => {
      const { base, session, snapshot: s } = await live(q);
      const { bpm } = grid(base.song, s, false);
      expect(Number.isInteger(bpm) && bpm >= 40 && bpm <= 240, "Choose a supported integer tempo from 40 to 240.");
      const project_token = s.lmms.project_token;
      const { parameters } = z
        .object({ parameters: z.array(z.object({ name: z.string(), model_id: z.int(), automated: z.boolean() })) })
        .parse(await call("lmms_live_parameters", { project_token, target_type: "song" }));
      const tempo = parameters.filter((p) => p.name === "Tempo");
      expect(tempo.length === 1 && tempo[0]?.automated === false, "Resolve missing or automated tempo in LMMS.");
      await verifyPair(call, session.pair);
      try {
        if (s.garageband.tempo !== bpm) await call("gb_set_project_settings", { tempo: bpm });
        if (s.lmms.tempo !== bpm)
          await call("lmms_live_set_parameters", {
            project_token,
            values: [{ model_id: tempo[0].model_id, value: bpm }],
          });
        return grid(base.song, await probe(call, session.pair));
      } catch (e) {
        throw Error("Tempo outcome uncertain. Check both projects. " + String(e));
      }
    },
  );
  add(
    "snoop_session_mix",
    "Mute the secondary track before enabling the chosen player. Optionally set native levels and stereo position.",
    part.extend({
      pan: z.int().min(-100).max(100).optional(),
      gbVolume: z.int().min(0).max(233).optional(),
      lmmsVolume: z.int().min(0).max(200).optional(),
    }),
    "write",
    async (q) => {
      const { session, snapshot: s, base } = await live(q),
        r = findLink(session, q.partId);
      const { gb, lm, c } = mapped(s, r);
      expect(
        gb.muted !== undefined && gb.soloed === false && !lm.solo && !(r.player === "lmms" && c?.muted),
        "Check mute and clear solo before routing.",
      );
      const pan = q.pan === undefined ? undefined : Math.round(64 + q.pan * (q.pan > 0 ? 0.63 : 0.64));
      const gbActive = r.player === "garageband";
      const garage = () =>
        call("gb_set_track", { tracks: [{ track: r.gbTrack, mute: !gbActive, pan, volume: q.gbVolume }] });
      const lmms = () =>
        call("lmms_live_update_track", {
          project_token: s.lmms.project_token,
          track_index: r.lmmsTrack,
          muted: gbActive,
          panning: q.pan,
          volume: q.lmmsVolume,
        });
      try {
        await (gbActive ? lmms() : garage());
        const middle = await probe(call, session.pair);
        stopped(middle);
        const m = mapped(middle, r);
        expect(gbActive ? m.lm.muted : m.gb.muted, "Secondary track mute readback failed.");
        await (gbActive ? garage() : lmms());
        const end = await probe(call, session.pair),
          v = mapped(end, r);
        expect(
          audible(end, r) &&
            (pan === undefined || (v.gb.pan === pan && v.lm.panning === q.pan)) &&
            (q.gbVolume === undefined || v.gb.volume === q.gbVolume) &&
            (q.lmmsVolume === undefined || v.lm.volume === q.lmmsVolume),
          "Mixer readback failed.",
        );
        r.mix = { gbVolume: v.gb.volume, gbPan: v.gb.pan, lmmsVolume: v.lm.volume, lmmsPan: v.lm.panning };
        if (r.renderId) r.renderVerified = false;
        const revision = await commit(base.song, base, "Verify mixer for " + r.partId, [linkFile(session)]);
        return { ...v, ...(revision as object) };
      } catch (e) {
        throw Error("Routing outcome uncertain. Check mute and levels in both apps. " + String(e));
      }
    },
  );
  add(
    "snoop_session_preset",
    "Request the linked Library patch or pinned LMMS preset. Audition to confirm the instrument.",
    part.extend({ target: z.enum(["lmms", "garageband"]) }),
    "write",
    async (q) => {
      const { session, snapshot: s, base } = await live(q),
        r = findLink(session, q.partId);
      const { lm } = mapped(s, r);
      let result;
      if (q.target === "lmms") {
        expect(r.lmmsPreset && r.presetHash && lm.type === "instrument", "Link an LMMS preset to an instrument track.");
        await checkedBytes(roots.lmms, r.lmmsPreset, r.presetHash);
        result = await call("lmms_live_load_instrument_file", {
          project_token: s.lmms.project_token,
          track_index: r.lmmsTrack,
          file: r.lmmsPreset,
        });
      } else {
        expect(r.garagebandPatch, "Link an exact GarageBand Library path.");
        result = await call("gb_set_sound", { track: r.gbTrack, path: r.garagebandPatch });
      }
      if (r.renderId) r.renderVerified = false;
      const end = await probe(call, session.pair);
      const changed = mapping(end, r);
      expect(changed.lm.track_id === r.trackId && changed.gb.track === r.gbTrack, "Instrument track readback failed.");
      r.gbName = changed.gb.name;
      const revision = await commit(base.song, base, "Request " + q.target + " instrument", [linkFile(session)]);
      return { ...(revision as object), result, auditionRequired: true };
    },
  );
  add(
    "snoop_session_disconnect",
    "Save an unlinked revision without the collected proxies. The previous revision keeps all stems and links.",
    source,
    "write",
    async (q) => {
      const { session, base } = await linked(q);
      const song = structuredClone(base.song);
      song.parts = song.parts.filter((p) => !session.links.some((t) => t.renderId === p.id));
      return commit(song, base, "Disconnect native projects", [
        { path: "session/disconnected.json", data: JSON.stringify({ from: base.revision }) },
      ]);
    },
  );
  add(
    "snoop_session_settings",
    "Set the GarageBand meter or key to the selected song, then verify both project identities and the LCD.",
    source.extend({ field: z.enum(["meter", "key"]) }),
    "write",
    async (q) => {
      const { session, base, snapshot } = await live(q);
      const { meters, keys } = base.song;
      const meter = meters[0]!,
        key = keys[0];
      const field = q.field === "meter" ? "timeSignature" : "keySignature";
      if (q.field === "meter") {
        expect(
          meters.length === 1 &&
            snapshot.lmms.numerator === meter.numerator &&
            snapshot.lmms.denominator === meter.denominator,
          "First match the LMMS meter to the constant song meter.",
        );
      } else expect(keys.length === 1 && key?.tick === 0, "Choose a single key at the song start first.");
      const value = q.field === "meter" ? meter.numerator + "/" + meter.denominator : key!.tonic + " " + key!.mode;
      expect(snapshot.garageband[field], "Show the English GarageBand LCD first.");
      await verifyPair(call, session.pair);
      await call("gb_set_project_settings", { [field]: value });
      const end = await probe(call, session.pair);
      const normalized = (x: string) => x.toLowerCase().replaceAll(" ", "").replace("♭", "b").replace("♯", "#");
      expect(normalized(end.garageband[field] ?? "") === normalized(value), "GarageBand setting readback failed.");
      return { field, value };
    },
  );
  add(
    "snoop_session_snapshot",
    "Copy the linked saved GarageBand project to a new donor for region inspection. Save edits before copying.",
    source.extend({ file: z.string().regex(/^[a-z0-9][a-z0-9 _-]{0,58}[a-z0-9_-]\.band$|^[a-z0-9]\.band$/i) }),
    "write",
    async (q) => {
      const { session } = await live(q);
      await verifyPair(call, session.pair);
      const result = await call("gb_save_copy", { filename: q.file });
      await verifyPair(call, session.pair);
      const bytes = await checkedBytes(roots.garageband, "donors/" + q.file + "/Alternatives/000/ProjectData");
      return { file: q.file, sha256: hash(bytes), result };
    },
  );
  mediaTools(ctx);
}
