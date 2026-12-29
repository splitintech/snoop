import { dirname, join } from "node:path";
import { mkdir, readdir, lstat, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { digest } from "@splitin/spiderman-core";
import {
  RATE,
  Slug,
  Sha256,
  wave,
  decodeAudio,
  SongSchema,
  tickToSeconds,
  type Song,
  type RevisionFile,
} from "@snoop/song";
import { z } from "zod";
import { checkedBytes, checkStems, hash, contained } from "../transfers.js";
import { peer, type Links, type Peer } from "./model.js";
import type { Base } from "./repository.js";
const filename = z.string().regex(/^[\p{L}\p{N} _.-]{1,120}\.wav$/iu);
const row = z.discriminatedUnion("state", [
  z.strictObject({ part: Slug, state: z.enum(["muted", "not soloed", "unused"]) }),
  z.strictObject({
    part: Slug,
    state: z.literal("include"),
    app: peer,
    file: filename,
    startFrames: z
      .int()
      .min(0)
      .max(RATE * 1200),
    latency: z
      .int()
      .min(0)
      .max(RATE * 2),
  }),
]);
export const returnInput = z.strictObject({
  inventory: Sha256,
  rows: z.array(row).min(1).max(128),
  mix: filename,
  references: z.partialRecord(peer, filename),
  confirm: z.literal(true),
});
export async function available(root: string, id: string) {
  const dir = join(root, id, "returns");
  if ((await lstat(join(root, id))).isSymbolicLink()) throw Error("Use a local song folder.");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if ((await lstat(dir)).isSymbolicLink()) throw Error("Use a local returns folder.");
  await contained(root, dir);
  const files = [];
  for (const item of await readdir(dir, { withFileTypes: true })) {
    if (item.isFile() && filename.safeParse(item.name).success) {
      if (files.length >= 160) throw Error("Review a smaller return folder.");
      const data = await checkedBytes(dir, item.name);
      files.push({ name: item.name, sha: hash(data), bytes: data.length });
    }
  }
  files.sort((a, b) => a.name.localeCompare(b.name));
  return { dir, files, inventory: digest(files) };
}
export function sourceIdentity(s: Song, l: Links) {
  return digest(JSON.parse(JSON.stringify([s, l.peers, l.links, l.sounds ?? [], l.base])));
}
export function verifyReturns(s: Song, l: Links) {
  const r = l.returns;
  if (!r || !r.rows.length || sourceIdentity(s, l) !== r.source)
    throw Error("Review all parts and collect fresh returns for this revision.");
  const ids = new Set<string>(),
    files = new Set<string>();
  for (const row of r.rows) {
    const a = s.parts.find((x) => x.id === row.print);
    const p = s.parts.find((x) => x.id === row.part);
    if (
      !p ||
      ids.has(row.part) ||
      files.has(row.hash) ||
      l.invalidated.includes(row.part) ||
      row.source !== digest(p) ||
      a?.kind !== "audio" ||
      a.sha256 !== row.hash ||
      l.peers[row.app]?.identity !== row.project
    )
      throw Error("Missing, stale or duplicated return.");
    ids.add(row.part);
    files.add(row.hash);
  }
  return r;
}
export async function strictCheck(mix: string, stems: string[]) {
  const c = await checkStems(mix, stems);
  if (
    !c.verified ||
    !c.aligned ||
    c.residualDb === null ||
    c.residualDb > -60 ||
    !c.diagnostic ||
    c.diagnostic.peak > 4 ||
    c.diagnostic.clipped ||
    c.diagnostic.gaps.length ||
    c.diagnostic.silentStems.length
  )
    throw Error("Reconstruction failed. Use clean additive exports with the same start and tail.");
  return c;
}
export async function collect(root: string, b: Base, links: Links, q: z.infer<typeof returnInput>) {
  const { dir, files, inventory } = await available(root, b.song.id);
  if (q.inventory !== inventory) throw Error("Exports changed. Scan and review again.");
  const scratch = await mkdtemp(join(tmpdir(), "snoop-return-"));
  const used = new Set<string>();
  const read = async (name: string) => {
    const expected = files.find((f) => f.name === name);
    if (!expected) throw Error("Review the selected WAV first.");
    if (used.has(name)) throw Error("Supply distinct exports for stems and each reference.");
    used.add(name);
    const path = join(scratch, "source-" + used.size + ".wav");
    const bytes = await checkedBytes(dir, name, expected.sha);
    if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE")
      throw Error("Use a PCM stereo WAV.");
    await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
    const x = await decodeAudio(path);
    if (x.info.channels !== 2 || !x.pcm.some((x) => x !== 0)) throw Error("Each export must be audible stereo.");
    for (let i = 0; i < x.pcm.length; i += 2)
      if ([32767, -32768].includes(x.pcm.readInt16LE(i))) throw Error("Clipped source. Export again.");
    return { ...x, sha: expected.sha, path };
  };
  try {
    const mix = await read(q.mix);
    const song = structuredClone(b.song),
      l = structuredClone(links);
    // Keep revoked audio out of later inventories, even after a rename,
    // changed WAV metadata, different placement, or an intervening exclusion.
    const retired = new Set(l.retiredAudio);
    for (const row of l.returns?.rows ?? []) {
      if (!l.invalidated.includes(row.part)) continue;
      retired.add(row.original);
      retired.add(row.hash);
      if (row.pcm) retired.add(row.pcm);
    }
    if (retired.size) l.retiredAudio = [...retired];
    const old = new Set(l.returns?.rows.map((x) => x.print));
    song.parts = song.parts.filter((x) => !old.has(x.id));
    const selected = new Set(q.rows.map((x) => x.part));
    if (
      selected.size !== q.rows.length ||
      selected.size !== song.parts.length ||
      !song.parts.every((x) => selected.has(x.id))
    )
      throw Error("Review every part exactly once.");
    const frames = mix.frames;
    if (frames < Math.round(tickToSeconds(song, song.lengthTicks) * RATE))
      throw Error("Export through the end of the arrangement and preserve tails.");
    const data: RevisionFile[] = [],
      stems: string[] = [],
      groups = new Map<Peer, string[]>();
    const returns: NonNullable<Links["returns"]> = {
      mix: hash(wave(mix.pcm)),
      frames,
      rows: [],
      excluded: [],
      source: "",
    };
    const refs = new Map<Peer, Awaited<ReturnType<typeof read>>>();
    for (const x of q.rows) {
      if (x.state !== "include") {
        returns.excluded.push({ part: x.part, reason: x.state });
        continue;
      }
      const p = song.parts.find((a) => a.id === x.part)!,
        track = l.links.find((r) => r.part === x.part)?.tracks[x.app];
      const inv = l.peers[x.app],
        ref = q.references[x.app];
      if (!inv || !ref) throw Error("Select an independent reference for each contributing app.");
      if (!refs.has(x.app)) refs.set(x.app, await read(ref));
      const wav = await read(x.file);
      if (x.latency >= wav.frames || x.startFrames + wav.frames - x.latency > frames)
        throw Error("Do not truncate the stem or its tail.");
      if (wav.pcm.subarray(0, x.latency * 4).some((n) => n !== 0))
        throw Error("Latency compensation would remove audio.");
      const bytes = wave(wav.pcm.subarray(x.latency * 4), frames, x.startFrames),
        sha = hash(bytes);
      const pcm = hash(wav.pcm);
      if ([pcm, sha, wav.sha].some((h) => retired.has(h)))
        throw Error("This stem was invalidated by an edit. Export the changed track again before collecting it.");
      if (returns.rows.some((r) => r.hash === sha || r.original === wav.sha || r.pcm === pcm))
        throw Error("Duplicate source or monitoring.");
      const print = "return-" + sha.slice(0, 20),
        file = "audio/" + print + ".wav";
      const path = join(scratch, print + ".wav");
      await writeFile(path, bytes, { flag: "wx" });
      data.push({ path: file, data: bytes });
      stems.push(path);
      const g = groups.get(x.app) ?? [];
      g.push(path);
      groups.set(x.app, g);
      song.parts.push({
        kind: "audio",
        name: ("Print · " + p.name).slice(0, 100),
        id: print,
        file,
        startTick: 0,
        sha256: sha,
        source: "Owner-exported " + x.app + " · " + x.part,
      });
      returns.rows.push({
        part: x.part,
        app: x.app,
        track: track?.id ?? "owner-confirmed",
        project: inv.identity,
        source: digest(p),
        print,
        hash: sha,
        original: wav.sha,
        pcm,
        startFrames: x.startFrames,
        latency: x.latency,
        frames: wav.frames,
        reference: refs.get(x.app)!.sha,
      });
      const sound = l.sounds?.find((s) => s.part === x.part);
      if (sound) sound.printed = sha;
      l.invalidated = l.invalidated.filter((id) => id !== x.part);
    }
    const checks = [];
    for (const [app, paths] of groups) checks.push({ app, check: await strictCheck(refs.get(app)!.path, paths) });
    const check = await strictCheck(mix.path, stems);
    data.push(
      { path: "returns/mix.wav", data: wave(mix.pcm) },
      { path: "returns/report.json", data: JSON.stringify({ checks, check, inventory, ownerConfirmed: true }) },
    );
    l.returns = returns;
    const output = SongSchema.parse(song);
    returns.source = sourceIdentity(output, l);
    verifyReturns(output, l);
    return { song: output, links: l, files: data };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function masterPlayback(base: Base, id: string, sha256: string): Promise<Base> {
  const dir = dirname(base.dir),
    path = "masters/master-" + z.uuid().parse(id) + "/";
  const report = JSON.parse((await checkedBytes(dir, path + "master.json")).toString("utf8"));
  if (report.manifest !== digest(base.manifest) || report.sha256 !== sha256 || report.revision !== base.revision)
    throw Error("Master identity changed.");
  await checkedBytes(dir, path + "master.wav", Sha256.parse(sha256));
  return {
    ...base,
    dir,
    song: {
      ...base.song,
      parts: [{ id: "master", kind: "audio", name: "Master", file: path + "master.wav", sha256, startTick: 0 }],
    },
  };
}
