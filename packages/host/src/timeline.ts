import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { digest } from "@splitin/spiderman-core";
import {
  SongSchema,
  KeySchema,
  MeterSchema,
  TempoSchema,
  Slug,
  Sha256,
  ticksPerBar,
  tickToSeconds,
  secondsToTicks,
  decodeAudio,
  RATE,
  type RevisionFile,
  type Song,
} from "@snoop/song";
import { checkedBytes, checkStems, contained, hash, source } from "./transfers.js";
import { expect, type Binding } from "./session-native.js";
import { linkFile, readLink, renderKey, type SessionContext } from "./sessions.js";

const mapEdit = source.extend({
  tempos: z.array(TempoSchema).min(1).max(2048).optional(),
  meters: z.array(MeterSchema).min(1).max(2048).optional(),
  keys: z.array(KeySchema).max(2048).optional(),
  moves: z
    .array(
      z.strictObject({
        partId: Slug,
        deltaTicks: z.int().min(-100000000).max(100000000),
        // Optional half-open range. Never cut a held note at a region boundary.
        from: z.int().nonnegative().optional(),
        until: z.int().positive().optional(),
      }),
    )
    .max(128)
    .default([]),
});
export function arrange(original: Song, q: z.infer<typeof mapEdit>, linked: Binding | null) {
  const song = structuredClone(original);
  if (q.tempos) song.tempos = q.tempos;
  if (q.keys) song.keys = q.keys;
  if (q.meters) song.meters = q.meters;
  for (const [i, m] of song.meters.entries()) {
    const prev = song.meters[i - 1];
    expect(!prev || (m.tick - prev.tick) % ticksPerBar(song.ppq, prev) === 0, "Move meter changes to bar boundaries.");
  }
  expect(new Set(q.moves.map((m) => m.partId)).size === q.moves.length, "Move a lane only once per edit.");
  for (const { partId, deltaTicks, from = 0, until = Number.MAX_SAFE_INTEGER } of q.moves) {
    const p = song.parts.find((p) => p.id === partId);
    expect(p && from < until, "Check the selected lane and range.");
    expect(
      !linked?.links.some((l) => l.renderId === partId) && !linked?.prints?.some((l) => l.id === partId),
      "Move the source part and refresh its native audio.",
    );
    if (p.kind === "audio") {
      expect(from === 0 && until === Number.MAX_SAFE_INTEGER, "Move audio as a complete region.");
      p.startTick += deltaTicks;
    } else {
      const selected = (t: number) => t >= from && t < until;
      for (const n of p.notes) {
        const end = n.tick + n.duration;
        expect(!(n.tick < from && end > from) && !(n.tick < until && end > until), "Range cuts through a held note.");
        if (selected(n.tick)) n.tick += deltaTicks;
        song.lengthTicks = Math.max(song.lengthTicks, n.tick + n.duration);
      }
      for (const ev of p.expression ?? []) {
        if (selected(ev.tick)) ev.tick += deltaTicks;
        song.lengthTicks = Math.max(song.lengthTicks, ev.tick);
      }
    }
  }
  for (const m of [...song.keys, ...song.meters, ...song.tempos])
    expect(m.tick < song.lengthTicks, "Map entry after song end.");
  const valid = SongSchema.parse(song);
  expect(digest(original) !== digest(valid), "No change to the arrangement.");
  return valid;
}

export function clearPrints(song: Song, session: Binding, app: "garageband" | "lmms") {
  const prior = session.prints?.filter((p) => p.app === app) ?? [];
  song.parts = song.parts.filter((p) => !prior.some((t) => t.id === p.id));
  session.prints = session.prints?.filter((p) => p.app !== app);
}
export function timelineTools({ roots, current, commit, add, recheck, call }: SessionContext) {
  add(
    "snoop_session_arrange",
    "Edit timing maps or move whole lanes and selected MIDI regions. Create a revision and invalidate outdated stems.",
    mapEdit,
    "write",
    async (q) => {
      const base = await current(q.songId, q.revision);
      const song = arrange(base.song, q, await readLink(base));
      for (const p of song.parts)
        if (p.kind === "audio") {
          const clip = await decodeAudio(await contained(base.dir, p.file));
          song.lengthTicks = Math.max(
            song.lengthTicks,
            Math.ceil(secondsToTicks(song, tickToSeconds(song, p.startTick) + clip.frames / RATE)),
          );
        }
      return commit(song, base, "Update the arrangement", [
        { path: "source/arrangement.json", data: JSON.stringify(q) },
      ]);
    },
  );
  // Commit real LMMS renders from an explicitly reviewed saved copy. The live
  // bridge has no safe interface for serializing an arbitrary open instrument.
  add(
    "snoop_session_collect_lmms",
    "Render a reviewed workspace MMP with its native instruments and automation. Match audible track names to the session and retain checked WAVs.",
    source.extend({
      file: z.string().regex(/^[a-z0-9][a-z0-9 _-]{0,75}\.mmp$/i),
      sha256: Sha256,
      unlinked: z
        .array(z.strictObject({ name: z.string().min(1), include: z.boolean() }))
        .max(128)
        .default([]),
    }),
    "write",
    async (q) => {
      const base = await current(q.songId, q.revision);
      const session = await readLink(base);
      expect(session, "Link both projects before collecting native stems.");
      const song = structuredClone(base.song);
      const project = q.file,
        folder = "print-" + randomUUID(),
        output = folder + ".wav";
      const bytes = await checkedBytes(roots.lmms, project, q.sha256);
      const view = z
        .object({
          tempo: z.number(),
          meter: z.array(z.number()).length(2),
          tracks: z.array(z.object({ solo: z.boolean() })),
        })
        .parse(await call("lmms_inspect_arrangement", { project }));
      expect(
        song.tempos.length === 1 &&
          song.meters.length === 1 &&
          view.tempo === song.tempos[0]!.bpm &&
          view.meter[0] === song.meters[0]!.numerator &&
          view.meter[1] === song.meters[0]!.denominator &&
          !view.tracks.some((t) => t.solo),
        "Clear solo and match the LMMS copy to the constant song tempo and meter.",
      );
      const verify = async () => {
        await recheck(base);
        await checkedBytes(roots.lmms, project, q.sha256);
      };
      await call("lmms_render_mix", { project, output });
      await verify();
      const { stems } = z
        .object({
          stems: z
            .array(z.object({ file: z.string().regex(/^[^/]+\.wav$/i), track: z.string().min(1) }))
            .min(1)
            .max(128),
        })
        .parse(await call("lmms_render_stems", { project, outputDirectory: folder }));
      await verify();
      const wanted = session.links.filter((l) => l.player === "lmms");
      expect(
        new Set(stems.map((s) => s.track)).size === stems.length &&
          new Set(stems.map((s) => s.file)).size === stems.length &&
          new Set(session.links.map((l) => l.lmmsName)).size === session.links.length,
        "Give each track a unique name.",
      );
      expect(
        wanted.every((l) => stems.some((s) => s.track === l.lmmsName)),
        "Expected LMMS track missing or muted.",
      );
      expect(
        !session.links.some((l) => l.player === "garageband" && stems.some((s) => s.track === l.lmmsName)),
        "Mute GarageBand-owned tracks in the reviewed LMMS copy.",
      );
      const extras = stems.filter((s) => !wanted.some((l) => l.lmmsName === s.track));
      expect(
        extras.length === q.unlinked.length && extras.every((s) => q.unlinked.some((t) => t.name === s.track)),
        "Review all unlinked audible tracks by name.",
      );
      const paths = await Promise.all(stems.map((s) => contained(roots.lmms, join(folder, s.file))));
      const mix = await contained(roots.lmms, output);
      const hashes = await Promise.all([mix, ...paths].map(async (p) => hash(await checkedBytes(roots.lmms, p))));
      const check = await checkStems(mix, paths);
      expect(
        check.verified,
        "Native stems do not reconstruct the saved project mix. Inspect the effects and rendered files.",
      );
      const files: RevisionFile[] = [
        { path: "source/return.mmp", data: bytes },
        { path: "source/native-mix.wav", data: await checkedBytes(roots.lmms, mix, hashes[0]) },
        { path: "source/lmms.json", data: JSON.stringify({ request: q, check, stems, hashes }) },
      ];
      clearPrints(song, session, "lmms");
      for (const [i, stem] of stems.entries()) {
        const link = wanted.find((l) => l.lmmsName === stem.track);
        if (!link && !q.unlinked.some((t) => t.name === stem.track && t.include)) continue;
        if (link?.renderId) song.parts = song.parts.filter((p) => p.id !== link.renderId);
        const id = "lmms-" + (base.revision + 1) + "-" + (i + 1);
        const file = "audio/" + id + ".wav";
        const data = await checkedBytes(roots.lmms, paths[i]!, hashes[i + 1]);
        files.push({ path: file, data });
        song.parts.push({
          id,
          file,
          kind: "audio",
          name: stem.track.slice(0, 100),
          startTick: 0,
          sha256: hash(data),
          source: "LMMS " + q.file,
        });
        if (link) {
          link.renderId = id;
          link.printHash = digest(song.parts.at(-1)!);
          link.renderOwner = "lmms";
          link.renderVerified = true;
          link.renderHash = renderKey(song, link.partId);
        } else (session.prints ??= []).push({ id, app: "lmms", hash: renderKey(song, id) });
      }
      song.lengthTicks = Math.max(song.lengthTicks, Math.ceil(secondsToTicks(song, check.frames / RATE)));
      await verify();
      return commit(song, base, "Collect native LMMS tracks", [...files, linkFile(session)]);
    },
    true,
    "songId",
  );
}
