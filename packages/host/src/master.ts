import { randomUUID } from "node:crypto";
import { join, dirname } from "node:path";
import { writeFile } from "node:fs/promises";
import { digest } from "@splitin/spiderman-core";
import { z } from "zod";
import { decodeAudio, RATE, Sha256, type readRevision } from "@snoop/song";
import { checkedBytes, hash, source, transfer, type Call, type Roots } from "./transfers.js";
import { expect, type Binding } from "./session-native.js";
import { playbackParts } from "./sessions.js";

type Base = Awaited<ReturnType<typeof readRevision>>;
const print = z.strictObject({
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
            peak: z.number(),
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
