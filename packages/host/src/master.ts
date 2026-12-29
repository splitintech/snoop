import { randomUUID } from "node:crypto";
import { join, dirname } from "node:path";
import { writeFile, mkdir, mkdtemp, rename, chmod, lstat, open } from "node:fs/promises";
import { verifyReturns, strictCheck } from "./studio/returns.js";
import type { Links } from "./studio/model.js";
import { songToMidi } from "@snoop/midi";
import { digest } from "@splitin/spiderman-core";
import { z } from "zod";
import { decodeAudio, RATE, Sha256, readRevision, revisionName } from "@snoop/song";
import { checkedBytes, hash, source, transfer, type Call, type Roots } from "./transfers.js";
import { expect, type Binding } from "./session-native.js";
import { playbackParts } from "./sessions.js";

type Base = Awaited<ReturnType<typeof readRevision>>;
export const print = z.strictObject({
  targetLufs: z.number().min(-36).max(-6).default(-16),
  ceilingDb: z.number().min(-12).max(-0.1).default(-1),
  fadeOutSeconds: z.number().min(0).max(20).default(0),
});
export const masterInput = source.extend({
  review: Sha256,
  settings: print,
  allowInstrumentRebuild: z.boolean().default(false),
});
export function masterPlan(base: Base, session: Binding | null) {
  const ids = session ? playbackParts(base.song, session) : base.song.parts.map((p) => p.id);
  const lanes = base.song.parts
    .filter((p) => ids.includes(p.id))
    .map((p) => {
      const link = session?.links.find((l) => l.partId === p.id || l.renderId === p.id);
      const rebuilt =
        p.kind === "midi" && (!!link || !!p.expression?.length || !!p.instrument.lmms || !!p.instrument.garageband);
      if (p.kind === "midi") expect(p.notes.length, "Remove empty MIDI lanes before mastering.");
      return {
        id: p.id,
        name: p.name,
        kind: p.kind,
        player: link?.player,
        source: p.kind === "audio" ? p.sha256 : digest(p),
        rebuilt,
      };
    });
  expect(lanes.length && lanes.length <= 128, "Choose a revision with 1–128 audible parts.");
  const data = { songId: base.song.id, revision: base.revision, manifest: digest(base.manifest), lanes };
  const rebuild = lanes.filter((p) => p.rebuilt).map((p) => p.id);
  return {
    ...data,
    review: digest(data),
    rebuild,
    warning: rebuild.length
      ? "Unprinted MIDI will use LMMS import instruments. Native effects, automation and expression may differ. Collect native WAVs to keep the sound."
      : undefined,
  };
}

export async function finalMaster(
  roots: Roots,
  call: Call,
  base: Base,
  session: Binding | null,
  q: z.infer<typeof masterInput>,
  verify: () => Promise<void>,
) {
  const plan = masterPlan(base, session);
  expect(plan.review === q.review, "Review this exact revision and its selected tracks before mastering.");
  expect(
    !plan.rebuild.length || q.allowInstrumentRebuild,
    "Collect the native prints or explicitly approve rebuilding MIDI instruments.",
  );
  await verify();
  const exported = await transfer(
    roots,
    call,
    base,
    {
      songId: base.song.id,
      revision: base.revision,
      partIds: plan.lanes.map((p) => p.id),
    },
    "stems",
    verify,
  );
  const { render } = z
    .object({
      render: z.object({
        mix: z.string(),
        stems: z.array(z.string()),
        attempts: z.array(z.object({ check: z.object({ verified: z.literal(true) }) })).length(1),
        check: z.object({
          verified: z.literal(true),
          aligned: z.literal(true),
          frames: z.int().positive(),
          residualDb: z.number().max(-60),
          diagnostic: z.object({
            gaps: z.array(z.unknown()).length(0),
            silentStems: z.array(z.unknown()).length(0),
            clipped: z.literal(0),
            peak: z.number().max(4),
          }),
        }),
      }),
    })
    .parse(exported.result);
  expect(render.stems.length === plan.lanes.length, "Missing or extra rendered lanes.");
  const dir = dirname(exported.manifest);
  const mix = exported.files.find((f) => f.path === render.mix);
  expect(mix, "Missing mix digest.");
  const audio = "premaster-" + randomUUID() + ".wav",
    output = "master-" + randomUUID() + ".wav";
  const input = await checkedBytes(dir, render.mix, mix.sha256);
  await writeFile(join(roots.lmms, audio), input, { flag: "wx" });
  const result = z
    .object({ file: z.literal(output), before: z.object({ lufs: z.number(), truePeakDb: z.number() }) })
    .parse(await call("lmms_master_audio", { audio, output, ...q.settings, trimTail: false }));
  await checkedBytes(roots.lmms, audio, mix.sha256);
  const bytes = await checkedBytes(roots.lmms, output),
    sha256 = hash(bytes);
  const measured = z
    .object({
      audio: z.literal(output),
      sampleRate: z.literal(RATE),
      channels: z.literal(2),
      clippedSamples: z.literal(0),
      truePeakDbfs: z.number(),
      integratedLufs: z.number(),
    })
    .parse(await call("lmms_analyze_audio", { audio: output }));
  expect(measured.truePeakDbfs <= q.settings.ceilingDb + 0.01, "Measured true peak exceeds the requested ceiling.");
  const decoded = await decodeAudio(join(roots.lmms, output));
  expect(
    decoded.frames === render.check.frames && decoded.pcm.some((x) => x !== 0),
    "Master is silent or its length changed.",
  );
  await checkedBytes(roots.lmms, output, sha256);
  await verify();
  const artifacts = [render.mix, ...render.stems];
  const hashes = await Promise.all(
    artifacts.map(async (path) => {
      const f = exported.files.find((x) => x.path === path);
      expect(f, "Missing render file.");
      await checkedBytes(dir, path, f.sha256);
      return f.sha256;
    }),
  );
  const path = join(dir, "master.wav"),
    receipt = join(dir, "master.json");
  const report = {
    ...plan,
    settings: q.settings,
    allowInstrumentRebuild: q.allowInstrumentRebuild,
    reconstruction: render.check,
    mixSha256: hashes[0],
    stems: hashes.slice(1),
    before: result.before,
    measured,
    lufsDelta: measured.integratedLufs - q.settings.targetLufs,
    transferManifestSha256: hash(await checkedBytes(dir, exported.manifest)),
    sha256,
    path,
    receipt,
  };
  await writeFile(path, bytes, { flag: "wx" });
  await checkedBytes(dir, path, sha256);
  await verify();
  await writeFile(receipt, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  return report;
}

const takePaths = new Set(["takes/raw.json", "takes/original.mid", "takes/quantized.mid", "takes/groove.mid"]);
function takeFiles(b: Base) {
  return b.manifest.files.filter((f) => takePaths.has(f.path));
}
export async function takeHistory(base: Base) {
  const publications = new Map<string, { revision: number; files: ReturnType<typeof takeFiles> }>();
  const root = dirname(dirname(base.dir));
  let current = base;
  while (true) {
    const files = takeFiles(current);
    if(current.song.id!==base.song.id||current.manifest.revision!==current.revision)throw Error("Invalid take revision identity.");
    if(files.length){
      if(!files.some(f=>f.path==="takes/raw.json")||!files.some(f=>f.path==="takes/original.mid"))throw Error("Incomplete take source inventory.");
      for(const f of files)await checkedBytes(current.dir,f.path,f.sha256);
    }
    const signature = digest(files);
    // Descending through parents leaves the earliest verified publication of each distinct take.
    if (files.length) publications.set(signature, { revision: current.revision, files });
    const parent = current.manifest.parent;
    if (parent == null) break;
    if (parent >= current.revision) throw Error("Invalid take revision ancestry.");
    current = await readRevision(root, base.song.id, parent);
  }
  return [...publications.values()].sort((a, b) => a.revision - b.revision);
}
export function unifiedPlan(base: Base, links: Links, settings = print.parse({}),
  takes: Awaited<ReturnType<typeof takeHistory>> = takeFiles(base).length ? [{ revision: base.revision, files: takeFiles(base) }] : []) {
  const r = verifyReturns(base.song, links);
  const lanes = r.rows.map((row) => ({
    ...row,
    id: row.print,
    name: base.song.parts.find((p) => p.id === row.part)!.name,
    kind: "audio",
    player: row.app,
    reason: "Verified additive return",
  }));
  const body = {
    songId: base.song.id,
    revision: base.revision,
    manifest: digest(base.manifest),
    mix: r.mix,
    frames: r.frames,
    sampleRate: RATE,
    lanes,
    excluded: r.excluded,
    takes,
    settings,
    rebuild: [],
  };
  return { ...body, review: digest(body) };
}
export async function unifiedMaster(
  roots: Roots,
  call: Call,
  b: Base,
  l: Links,
  q: z.infer<typeof masterInput>,
  verify: () => Promise<void>,
) {
  const plan = unifiedPlan(b, l, q.settings, await takeHistory(b));
  expect(
    plan.review === q.review && !q.allowInstrumentRebuild,
    "Review these exact sources and output settings first.",
  );
  await verify();
  const parent = join(dirname(b.dir), "masters");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  if ((await lstat(parent)).isSymbolicLink()) throw Error("Unsafe master destination");
  const stage = await mkdtemp(join(parent, ".pending-")),
    delivery = randomUUID(),
    dir = join(parent, "master-" + delivery);
  const inventory: { path: string; sha256: string; bytes: number }[] = [];
  const save = async (path: string, bytes: Uint8Array) => {
    const f = await open(join(stage, path), "wx", 0o600);
    try {
      await f.writeFile(bytes);
      await f.sync();
    } finally {
      await f.close();
    }
    const sha256 = hash(bytes);
    await checkedBytes(stage, path, sha256);
    inventory.push({ path, sha256, bytes: bytes.length });
    return join(stage, path);
  };
  try {
    const stems = [];
    const mix = await checkedBytes(b.dir, "returns/mix.wav", plan.mix);
    const mixPath = await save("mix.wav", mix);
    for (const lane of plan.lanes) {
      const p = b.song.parts.find((a) => a.id === lane.id);
      if (p?.kind !== "audio") throw Error("Missing printed audio");
      stems.push(await save("stem-" + lane.part + ".wav", await checkedBytes(b.dir, p.file, lane.hash)));
    }
    const reconstruction = await strictCheck(mixPath, stems);
    await save("editable.mid", songToMidi(b.song));
    const audio = "pre-" + randomUUID() + ".wav",
      output = "master-" + randomUUID() + ".wav";
    await mkdir(roots.lmms, { recursive: true });
    await writeFile(join(roots.lmms, audio), mix, { flag: "wx", mode: 0o600 });
    await verify();
    z.object({ file: z.literal(output) }).parse(
      await call("lmms_master_audio", { audio, output, ...q.settings, trimTail: false }),
    );
    await checkedBytes(roots.lmms, audio, plan.mix);
    const bytes = await checkedBytes(roots.lmms, output),
      sha256 = hash(bytes);
    const measured = z
      .object({
        audio: z.literal(output),
        sampleRate: z.literal(RATE),
        channels: z.literal(2),
        clippedSamples: z.literal(0),
        truePeakDbfs: z.number().max(q.settings.ceilingDb + 0.01),
        integratedLufs: z.number(),
      })
      .parse(await call("lmms_analyze_audio", { audio: output }));
    await checkedBytes(roots.lmms, output, sha256);
    const decoded = await decodeAudio(await save("master.wav", bytes));
    expect(
      decoded.frames === plan.frames &&
        decoded.info.channels === 2 &&
        decoded.info.sampleRate === RATE &&
        decoded.pcm.some((x) => x !== 0),
      "Master length, rate or channels changed.",
    );
    const path = join(dir, "master.wav"),
      receipt = join(dir, "master.json");
    for (const take of plan.takes) {
      const source = join(dirname(b.dir), revisionName(take.revision));
      const destination = "takes/" + revisionName(take.revision);
      await mkdir(join(stage, destination), { recursive: true, mode: 0o700 });
      for (const f of take.files) {
        await save(destination + "/" + f.path.slice("takes/".length), await checkedBytes(source, f.path, f.sha256));
      }
    }
    const report = { ...plan, delivery, reconstruction, measured, sha256, duration: decoded.frames / RATE };
    await save("master.json", Buffer.from(JSON.stringify(report, null, 2)));
    await save(
      "transfer.json",
      Buffer.from(JSON.stringify({ revision: b.revision, review: q.review, files: inventory }, null, 2)),
    );
    for (const item of inventory) {
      await checkedBytes(stage, item.path, item.sha256);
      await chmod(join(stage, item.path), 0o400);
    }
    await verify();
    await rename(stage, dir);
    return { ...report, path, receipt };
  } catch (e) {
    await rename(stage, join(parent, ".quarantine-" + randomUUID())).catch(() => {});
    throw e;
  }
}
