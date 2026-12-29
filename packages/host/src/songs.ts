import { clearPrints, timelineTools } from "./timeline.js";
import { finalMaster, masterInput, masterPlan, print, unifiedPlan, takeHistory, unifiedMaster } from "./master.js";
import { sessionTools, linkFile, playbackParts, readLink, renderKey } from "./sessions.js";
import { linkPath, expect, same, verifyGarage } from "./session-native.js";
import { join } from "node:path";
import { selection as excerpt } from "./generators.js";
import { randomUUID } from "node:crypto";
import { lstat, readdir, mkdir, writeFile } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { digest, type Vault } from "@splitin/spiderman-core";
import { midiToSong, songToMidi } from "@snoop/midi";
import {
  decodeAudio,
  RATE,
  wave,
  SongSchema,
  Slug,
  Sha256,
  createRevision,
  latestRevision,
  listRevisions,
  readRevision,
  revisionName,
  verifyRevision,
  secondsToTicks,
  tickToSeconds,
  type RevisionFile,
  type Song,
} from "@snoop/song";
import { schema, type Args, type Risk, type Tool } from "./tools.js";
import {
  transfer,
  selection,
  source,
  contained,
  checkStems,
  hash,
  checkedBytes,
  type Call,
  type Roots,
} from "./transfers.js";

type Base = Awaited<ReturnType<typeof readRevision>>;
const proposal = z.strictObject({
  song: SongSchema,
  baseRevision: z.int().positive().nullable().default(null),
  note: z.string().max(500).optional(),
});
const plan = z.object({ kind: z.literal("snoop-plan"), change: proposal, baseDigest: Sha256.nullable() });
const recording = z.object({
  raw: z.string(),
  midi: z.string(),
  quantized: z.string(),
  overflow: z.boolean(),
  port: z.string(),
});
const collection = z.object({
  mix: z.string(),
  restored: z.literal(true),
  manifest: z.string(),
  stems: z
    .array(z.object({ name: z.string(), file: z.string(), track: z.number(), originallyMuted: z.boolean().optional() }))
    .min(1)
    .max(128),
});
const id = z.strictObject({ id: Sha256 });
const noLink = async (path: string) => {
  const stat = await lstat(path).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "ENOENT") throw e;
  });
  if (stat?.isSymbolicLink()) throw new Error("Symbolic link in song folder");
};
import { bindingFile, invalidate, playback, readStudio, type Access } from "./studio/repository.js";
export function songTools(
  roots: Roots,
  vault: Vault,
  call: Call,
  status: (id: string) => Promise<Args>,
  apps: Tool[],
  music: import("./music.js").Music,
  now = Date.now,
  register?: (access: Access) => void,
) {
  const tools: Tool[] = music.tools();
  const songsDir = roots.songs;
  let sessionBusy = false;
  function add<T extends z.ZodObject>(
    name: string,
    description: string,
    input: T,
    risk: Risk,
    run: (args: z.infer<T>) => Promise<unknown>,
    job = false,
    resourceKey?: string,
  ) {
    tools.push({
      provider: "song",
      toolset: name.startsWith("snoop_session_") ? "snoop.session" : "snoop.core",
      name,
      description,
      inputSchema: schema(input),
      risk,
      job,
      resourceKey,
      validate: async (args) => input.parse(args),
      // Pin the proposed revision before any owner decision. Full content and
      // latest-revision checks run again outside the short dispatch lease.
      ...(risk === "write"
        ? {
            sourceDigest: async (args: Args) => {
              const song = join(songsDir, Slug.parse(args.songId));
              const directory = join(song, revisionName(source.shape.revision.parse(args.revision)));
              await noLink(song);
              await noLink(directory);
              return hash(await checkedBytes(directory, "manifest.json"));
            },
          }
        : {}),
      run: async (args) => {
        if (risk === "read" || !(name.startsWith("snoop_session_") || name === "snoop_collect_from_garageband"))
          return run(input.parse(args));
        if (sessionBusy) throw Error("Session operation already in progress.");
        sessionBusy = true;
        try {
          return await run(input.parse(args));
        } finally {
          sessionBusy = false;
        }
      },
    });
  }
  async function inspect(songId: string, n: number): Promise<Base> {
    const path = join(songsDir, songId, revisionName(n));
    await noLink(join(songsDir, songId));
    await noLink(path);
    for (const item of await readdir(path, { recursive: true, withFileTypes: true })) {
      if (!item.isDirectory() && !item.isFile()) throw new Error("Unsafe revision file");
    }
    const base = await readRevision(songsDir, songId, n);
    const report = await verifyRevision(songsDir, songId, n);
    if (!report.ok || !base.manifest.files.some((f) => f.path === "song.json"))
      throw new Error("Revision integrity failure: " + report.problems.join(", "));
    for (const part of base.song.parts) {
      if (part.kind === "audio" && !base.manifest.files.some((f) => f.path === part.file && f.sha256 === part.sha256))
        throw new Error("Missing committed audio " + part.id);
    }
    return base;
  }
  async function current(songId: string, n: number | null) {
    await noLink(join(songsDir, songId));
    if ((await latestRevision(songsDir, songId)) !== n) throw new Error("Stale revision. Inspect the latest song.");
    return n === null ? null : inspect(songId, n);
  }
  async function recheck(base: Base) {
    const fresh = await current(base.songId, base.revision);
    if (digest(fresh!.manifest) !== digest(base.manifest)) throw new Error("Source manifest changed");
  }
  function checkAudio(song: Song, base: Base | null, extra: RevisionFile[] = []) {
    for (const p of song.parts)
      if (
        p.kind === "audio" &&
        !extra.some((f) => f.path === p.file) &&
        !base?.song.parts.some((orig) => orig.kind === "audio" && orig.file === p.file && orig.sha256 === p.sha256)
      )
        throw new Error("Plans can only reference committed source audio");
  }
  async function commit(song: Song, base: Base | null, note?: string, files: RevisionFile[] = [], inherit = base) {
    checkAudio(song, base, files);
    if (inherit) {
      for (const f of inherit.manifest.files) {
        if (
          !/^(?:takes\/(?:raw\.json|original\.mid|quantized\.mid|groove\.mid)|returns\/(?:mix\.wav|report\.json))$/.test(
            f.path,
          ) ||
          files.some((x) => x.path === f.path)
        )
          continue;
        files.push({ path: f.path, data: await checkedBytes(inherit.dir, f.path, f.sha256) });
      }
    }
    if (base && !files.some((f) => f.path === linkPath || f.path === "session/disconnected.json")) {
      const state = await readStudio(base);
      if (state?.version === 2) files.push(bindingFile(invalidate(base, song, state)));
      else if (state) files.push(linkFile(state.source));
    }
    for (const part of song.parts) {
      if (part.kind === "midi") files.push({ path: "parts/" + part.id + ".mid", data: songToMidi(song, [part.id]) });
      else if (!files.some((f) => f.path === part.file))
        files.push({ path: part.file, data: await checkedBytes(base!.dir, part.file, part.sha256) });
    }
    if (base) await recheck(base);
    const parent = base?.revision ?? null;
    const result = await createRevision({ songsDir, song, parent, expectedLatest: parent, note, files });
    await inspect(song.id, result.revision);
    return result;
  }
  const context = {
    add,
    roots,
    call,
    commit,
    recheck,
    current: async (id: string, n: number) => (await current(id, n))!,
  };
  sessionTools(context);
  timelineTools(context);
  add(
    "snoop_capabilities",
    "List host capabilities, tool counts and approval rules.",
    z.strictObject({}),
    "read",
    async () => ({
      providers: Object.fromEntries(
        ["song", "garageband", "lmms", "akai"].map((provider) => [
          provider,
          [...tools, ...apps].filter((t) => t.provider === provider).length,
        ]),
      ),
      approvals: "Only the owner can approve writes and destructive actions. Inspect unknown outcomes before retrying.",
      workflow: ["snoop_plan", "snoop_apply_to_copy", "snoop_status", "snoop_export"],
      formats: ["midi", "mix", "stems"],
      mastering: ["snoop_master_review", "snoop_master"],
      contentRetentionHours: 24,
    }),
  );
  add("snoop_list_songs", "List song IDs, latest revisions and history.", z.strictObject({}), "read", async () => {
    const songs = [];
    const dirs = await readdir(songsDir, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return [];
      throw e;
    });
    for (const d of dirs)
      if (d.isDirectory() && Slug.safeParse(d.name).success) {
        const revisions = await listRevisions(songsDir, d.name);
        if (revisions.length) songs.push({ songId: d.name, latest: revisions.at(-1), revisions });
      }
    return songs;
  });
  add("snoop_inspect_song", "Read and verify a song revision, including its parts and hashes.", source, "read", (q) =>
    inspect(q.songId, q.revision),
  );
  add(
    "snoop_plan",
    "Preview a complete song change. For edits supply the latest baseRevision and the edited song from snoop_inspect_song. No app or song files change.",
    proposal,
    "draft",
    async (change) => {
      const base = await current(change.song.id, change.baseRevision);
      checkAudio(change.song, base);
      const data = { kind: "snoop-plan", change, baseDigest: base ? digest(base.manifest) : null };
      const expiresAt = now() + 86400000;
      const planId = await vault.put("local", "plan:" + digest(data), data, expiresAt);
      return { planId, expiresAt, songId: change.song.id, nextRevision: (change.baseRevision ?? 0) + 1, ...change };
    },
  );
  add(
    "snoop_apply_to_copy",
    "Apply a verified plan to a new immutable revision and write per-part MIDI.",
    z.strictObject({ planId: Sha256 }),
    "draft",
    async (q) => {
      const { change, baseDigest } = plan.parse(await vault.get("local", q.planId));
      const base = await current(change.song.id, change.baseRevision);
      if ((base ? digest(base.manifest) : null) !== baseDigest) throw new Error("Source manifest changed");
      return commit(change.song, base, change.note);
    },
    true,
  );
  add(
    "snoop_status",
    "Check a receipt or job by id. A running job has been handed off and should be polled.",
    id,
    "read",
    (q) => status(q.id),
  );
  add(
    "snoop_master_review",
    "Verify an immutable song and list exactly which parts will reach the final master.",
    source.extend({ settings: print.optional() }),
    "read",
    async (q) => {
      const base = (await current(q.songId, q.revision))!;
      const l = await readStudio(base);
      if (l?.version === 2) return unifiedPlan(base, l, q.settings, await takeHistory(base));
      return masterPlan(base, await readLink(base));
    },
  );
  add(
    "snoop_master",
    "Render a reviewed song to verified stems and master its mix. Save the WAV, hashes, settings, loudness and measured true peak.",
    masterInput,
    "write",
    async (q) => {
      const base = (await current(q.songId, q.revision))!;
      const l = await readStudio(base);
      if (l?.version === 2) return unifiedMaster(roots, call, base, l, q, () => recheck(base));
      return finalMaster(roots, call, base, await readLink(base), q, () => recheck(base));
    },
    true,
  );
  for (const target of ["garageband", "lmms", "mpc", "export"] as const) {
    const input = target === "export" ? selection.extend({ format: z.enum(["midi", "mix", "stems"]) }) : selection;
    const description = {
      garageband: "Open MIDI as a new GarageBand project. Audio is omitted.",
      lmms: "Make and inspect a new LMMS project from MIDI and committed audio.",
      mpc: "Prepare an MPC Beats bundle with up to eight MIDI tracks and two aligned audio clips.",
      export: "Export MIDI or render an LMMS mix or stems. Inspect the stem comparison before using stems.",
    };
    add(
      target === "export" ? "snoop_export" : "snoop_send_to_" + target,
      description[target] + " Returns a job ID.",
      input,
      target === "garageband" ? "write" : "draft",
      async (q) => {
        const base = (await current(q.songId, q.revision))!;
        const dest =
          target === "export" ? z.enum(["midi", "mix", "stems"]).parse("format" in q ? q.format : undefined) : target;
        const binding = await readStudio(base);
        if (binding?.version === 2 && dest !== "garageband" && dest !== "midi")
          q.partIds = playback(base.song, binding, q.partIds);
        const state = binding?.version === 1 ? binding.source : null;
        if (state && dest !== "garageband" && dest !== "midi") q.partIds = playbackParts(base.song, state, q.partIds);
        return transfer(roots, call, base, q, dest, () => recheck(base));
      },
      true,
      target === "garageband" ? "songId" : undefined,
    );
  }
  add(
    "snoop_collect_from_garageband",
    "Export the expected open project's mix and solo tracks. Append aligned committed audio and a reconstruction report to a new revision.",
    source.extend({
      expected: z.strictObject({ name: z.string().min(1), path: z.string().nullable() }),
      unlinked: z
        .array(z.strictObject({ track: z.int().positive(), name: z.string(), include: z.boolean() }))
        .max(128)
        .default([]),
    }),
    "write",
    async (q) => {
      const base = (await current(q.songId, q.revision))!;
      const song = structuredClone(base.song);
      const session = await readLink(base);
      if (session) {
        expect(same(session.pair.garageband, q.expected), "Session project mismatch.");
        await verifyGarage(call, session.pair);
      }
      const result = collection.parse(await call("gb_export_stems", { expected: q.expected, title: song.id }));
      const mix = await contained(roots.garageband, result.mix);
      const paths = await Promise.all(result.stems.map((s) => contained(roots.garageband, s.file)));
      expect(new Set(result.stems.map((t) => t.track)).size === result.stems.length, "Duplicate stem track.");
      const check = await checkStems(
        mix,
        paths.filter((_, i) => !result.stems[i]!.originallyMuted),
      );
      if (!check.aligned) throw new Error("Stem lengths differ. Inspect the export.");
      const files: RevisionFile[] = [
        { path: "source/garageband.json", data: await checkedBytes(roots.garageband, result.manifest) },
        { path: "source/mix.wav", data: await checkedBytes(roots.garageband, mix) },
        { path: "source/check.json", data: JSON.stringify({ check, expected: q.expected, unlinked: q.unlinked }) },
      ];
      if (session) {
        await verifyGarage(call, session.pair);
        const extra = result.stems.filter(
          (t) => !t.originallyMuted && !session.links.some((l) => l.gbTrack === t.track),
        );
        expect(
          q.unlinked.length === extra.length &&
            extra.every((t) => q.unlinked.some((u) => u.track === t.track && u.name === t.name)),
          "Review each unlinked audible GarageBand track by name and track number before collecting.",
        );
        clearPrints(song, session, "garageband");
        for (const link of session.links) {
          expect(
            result.stems.filter(
              (t) =>
                t.track === link.gbTrack &&
                t.name === link.gbName &&
                (link.player !== "garageband" || !t.originallyMuted),
            ).length === 1,
            "GarageBand track changed during stem collection.",
          );
          if (link.player === "garageband" && link.renderId)
            song.parts = song.parts.filter((p) => p.id !== link.renderId);
        }
      }
      for (const [i, stem] of result.stems.entries()) {
        const route = session?.links.find((r) => r.gbTrack === stem.track);
        if (stem.originallyMuted || (route && route.player !== "garageband")) continue;
        if (session && !route && !q.unlinked.some((u) => u.track === stem.track && u.include)) continue;
        const id = "gb-" + (base.revision + 1) + "-" + (i + 1);
        if (route) {
          route.renderOwner = "garageband";
          route.renderId = id;
          route.renderVerified = check.verified;
          route.renderHash = renderKey(song, route.partId);
        }
        const data = await checkedBytes(roots.garageband, stem.file);
        const file = "audio/" + id + ".wav";
        files.push({ path: file, data });
        song.parts.push({
          id,
          kind: "audio",
          name: stem.name.slice(0, 100) || id,
          startTick: 0,
          file,
          sha256: hash(data),
          source: "GarageBand track " + stem.track,
        });
        if (route) route.printHash = digest(song.parts.at(-1)!);
        if (session && !route) {
          expect(check.verified, "Unlinked tracks need verified reconstruction.");
          (session.prints ??= []).push({ id, app: "garageband", hash: renderKey(song, id) });
        }
      }
      if (session) files.push(linkFile(session));
      song.lengthTicks = Math.max(song.lengthTicks, Math.ceil(secondsToTicks(song, check.frames / 48000)));
      return {
        ...(await commit(song, base, "GarageBand stems", files)),
        check,
        warning: check.verified ? undefined : "The stems do not reconstruct the mix. Inspect effects, mute and solo.",
      };
    },
    true,
    "songId",
  );
  add(
    "snoop_capture_from_akai",
    "Record a bounded performance into a new revision. Retain raw events and both MIDI takes. grid is in ticks at 480 PPQ.",
    source.extend({
      durationSeconds: z.number().min(0.1).max(180),
      port: z.string().trim().min(1).max(256),
      grid: z.int().min(1).max(7680).default(120),
      strength: z.number().min(0).max(1).default(1),
      useGroove: z.boolean().default(false),
    }),
    "write",
    async (q) => {
      const base = (await current(q.songId, q.revision))!;
      const song = structuredClone(base.song);
      await call("akai_start_recording", { port: q.port, bpm: song.tempos[0]!.bpm, title: song.id });
      await wait(q.durationSeconds * 1000);
      const take = recording.parse(await call("akai_stop_recording", { grid: q.grid, strength: q.strength }));
      if (take.port !== q.port || take.overflow)
        throw new Error("Port changed or take overflowed. Inspect the original recording.");
      const raw = await checkedBytes(roots.akai, take.raw);
      const midi = await checkedBytes(roots.akai, take.midi);
      const quantized = await checkedBytes(roots.akai, take.quantized);
      const input = midiToSong(q.useGroove ? quantized : midi, { id: "take" });
      const convert = (tick: number) => Math.round(secondsToTicks(song, tickToSeconds(input, tick)));
      let n = 0;
      for (const p of input.parts)
        if (p.kind === "midi" && p.notes.length) {
          const notes = p.notes.map((note) => {
            const tick = convert(note.tick),
              duration = Math.max(1, convert(note.tick + note.duration) - tick);
            song.lengthTicks = Math.max(song.lengthTicks, tick + duration);
            return { ...note, tick, duration };
          });
          if (p.expression)
            p.expression = p.expression.map((event) => {
              const tick = convert(event.tick);
              song.lengthTicks = Math.max(song.lengthTicks, tick);
              return { ...event, tick };
            });
          song.parts.push({ ...p, id: "take-" + (base.revision + 1) + "-" + ++n, notes });
        }
      if (!n) throw new Error("No playable notes. Original take retained.");
      return commit(song, base, q.useGroove ? "Akai groove" : "Akai performance", [
        { path: "takes/raw.json", data: raw },
        { path: "takes/original.mid", data: midi },
        { path: "takes/groove.mid", data: quantized },
      ]);
    },
    true,
    "port",
  );
  add(
    "snoop_music_import",
    "Copy a verified take or clip to the chosen bar in a fresh revision. Never overwrite a source.",
    source.extend({
      clip: excerpt,
      sha256: Sha256,
      bar: z.int().min(1).max(9999),
      name: z.string().trim().min(1).max(100),
    }),
    "write",
    async (q) => {
      const base = (await current(q.songId, q.revision))!,
        song = structuredClone(base.song);
      if (song.meters.length !== 1) throw Error("Use a single-meter destination for bar alignment");
      const meter = song.meters[0]!,
        startTick = ((q.bar - 1) * song.ppq * meter.numerator * 4) / meter.denominator;
      const clip = await music.clip(q.clip);
      if (clip.sha256 !== q.sha256) throw Error("Clip changed. Review its waveform again.");
      const id = "take-" + randomUUID(),
        file = "audio/" + id + ".wav";
      song.parts.push({
        kind: "audio",
        name: q.name,
        id,
        file,
        startTick,
        sha256: clip.sha256,
        source: clip.provider + " " + q.clip.id,
      });
      song.lengthTicks = Math.max(
        song.lengthTicks,
        Math.ceil(secondsToTicks(song, tickToSeconds(song, startTick) + clip.seconds)),
      );
      return {
        ...(await commit(SongSchema.parse(song), base, "Imported " + clip.provider, [{ path: file, data: clip.wav }])),
        partId: id,
        startTick,
      };
    },
  );
  add(
    "snoop_music_to_garageband",
    "Place up to 64 stereo parts on consecutive mono track pairs of a new GarageBand copy. Requires an empty, matching 4/4 donor saved by the owner.",
    source.extend({
      partId: Slug,
      donor: z.string().regex(/^donors\/[a-z0-9][a-z0-9 _-]{0,79}\.band$/i),
      track: z.int().min(1).max(254),
      additionalParts: z.array(Slug).max(63).default([]),
    }),
    "write",
    async (q) => {
      const base = (await current(q.songId, q.revision))!,
        s = base.song;
      const ids = [q.partId, ...q.additionalParts];
      expect(
        new Set(ids).size === ids.length && q.track + 2 * ids.length - 1 <= 255,
        "Choose unique audio lanes and leave a stereo track pair for each.",
      );
      expect(
        s.tempos.length === 1 &&
          s.meters.length === 1 &&
          s.meters[0]!.numerator === 4 &&
          s.meters[0]!.denominator === 4,
        "Choose a constant-tempo 4/4 revision for this donor.",
      );
      const state = await readLink(base);
      if (state) playbackParts(s, state, ids);
      const info = z.object({
        tempo: z.number(),
        audio: z.array(
          z.object({ bar: z.number(), beat: z.number(), track: z.number(), file: z.string(), seconds: z.number() }),
        ),
      });
      const donor = info.parse(await call("gb_inspect_band_file", { path: q.donor }));
      if (donor.tempo !== s.tempos[0]!.bpm || donor.audio.length)
        throw Error("Choose an empty donor with matching tempo");
      const name = "take-" + randomUUID();
      const folder = join(roots.garageband, "stems");
      await mkdir(folder, { recursive: true });
      await noLink(folder);
      const placements = [];
      for (const [i, id] of ids.entries()) {
        const part = s.parts.find((p) => p.id === id);
        expect(part?.kind === "audio", "Only committed WAV parts can be placed.");
        const clip = await decodeAudio(await contained(base.dir, part.file));
        const bar = Math.floor(part.startTick / (s.ppq * 4)) + 1;
        const lead = Math.round(RATE * (tickToSeconds(s, part.startTick) - tickToSeconds(s, (bar - 1) * s.ppq * 4)));
        const data = wave(clip.pcm, lead + clip.frames, lead);
        const wav = "stems/" + name + "-" + i + ".wav";
        const track = q.track + 2 * i;
        await writeFile(join(roots.garageband, wav), data, { flag: "wx", mode: 0o600 });
        placements.push({ id, wav, bar, track, pair: track + 1, lead, sha256: hash(data) });
      }
      const filename = name + ".band";
      const args = {
        donor: q.donor,
        filename,
        audio: placements.map(({ wav, bar, track, pair }) => ({ wav, bar, track, pair })),
      };
      await call("gb_build_band_file", { ...args, dry_run: true });
      await recheck(base);
      for (const p of placements) await checkedBytes(roots.garageband, p.wav, p.sha256);
      await call("gb_build_band_file", { ...args, dry_run: false });
      const path = "bands/" + filename,
        result = info.parse(await call("gb_inspect_band_file", { path }));
      if (
        result.tempo !== donor.tempo ||
        result.audio.length !== 2 * placements.length ||
        placements.some(
          ({ track, bar, pair }) =>
            ![track, pair].every((t) =>
              result.audio.some((p) => p.track === t && p.bar === bar && p.beat === 1 && p.file && p.seconds > 0),
            ),
        )
      )
        throw Error("GarageBand placement readback failed. Inspect the new copy.");
      for (const p of placements) await checkedBytes(roots.garageband, p.wav, p.sha256);
      await recheck(base);
      return { path, placement: result.audio, sources: placements, verified: true };
    },
    true,
  );
  register?.({
    inspect,
    commit,
    create: async (song) => {
      const plan = (await tools.find((t) => t.name === "snoop_plan")!.run({ song, baseRevision: null })) as {
        planId: string;
      };
      return tools.find((t) => t.name === "snoop_apply_to_copy")!.run({ planId: plan.planId });
    },
  });
  return tools;
}
