import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { demoSong, createRevision, verifyRevision, wave } from "@snoop/song";
import { scheduleSong, songToMidi, midiToSong, transportMmc } from "@snoop/midi";
import { createHost } from "@snoop/host";
import { arrange } from "../packages/host/dist/timeline.js";
import { playbackParts, renderKey } from "../packages/host/dist/sessions.js";
import { masterPlan } from "../packages/host/dist/master.js";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
test("expressive take preserves signed bend limits, modulation and pedal on disk, on the timeline and over USB", () => {
  const song = demoSong(),
    p = song.parts[0];
  p.expression = [
    { type: "cc", controller: 1, tick: 0, value: 17 },
    { type: "bend", tick: 1, value: -8192 },
    { type: "cc", controller: 64, tick: 9, value: 127 },
    { type: "bend", tick: 21, value: 8191 },
    { type: "cc", controller: 64, tick: 32, value: 0 },
  ];
  const imported = midiToSong(songToMidi(song, [p.id]), { id: "test" });
  assert.deepEqual(imported.parts[0].expression, p.expression);
  const messages = scheduleSong(imported).filter((m) => m.bytes[0] >> 4 === 14);
  assert.deepEqual(
    messages.map((m) => m.bytes.slice(1)),
    [
      [0, 0],
      [127, 127],
    ],
  );
  const shifted = arrange(song, { moves: [{ partId: p.id, deltaTicks: 24 }] }, null);
  assert.deepEqual(
    shifted.parts[0].expression.map((e) => e.tick),
    [24, 25, 33, 45, 56],
  );
  assert.equal(song.parts[0].expression[0].tick, 0);
  assert.throws(() => arrange(song, { moves: [{ partId: p.id, deltaTicks: -1 }] }, null));
  assert.throws(
    () => arrange(song, { moves: [], meters: [...song.meters, { tick: 3, numerator: 3, denominator: 4 }] }, null),
    /bar/,
  );
  assert.equal(transportMmc([240, 127, 1, 6, 6, 247]), true);
  assert.equal(transportMmc([240, 127, 1, 6, 6, 0, 247]), false);
  assert.equal(transportMmc([240, 125, 1, 6, 6, 247]), false);
});
test("a master cannot use absent or stale prints, including a key-only or linked mixer change", () => {
  const song = demoSong(),
    partId = song.parts[0].id;
  const route = { partId, player: "garageband" };
  const session = { links: [route] };
  assert.throws(() => playbackParts(song, session), /Collect/);
  const base = { song, manifest: {}, revision: 1 };
  song.parts.push({
    kind: "audio",
    name: "print",
    id: "print",
    startTick: 0,
    file: "audio/p.wav",
    sha256: "0".repeat(64),
  });
  Object.assign(route, { renderVerified: true, renderId: "print", renderHash: renderKey(song, partId) });
  assert.equal(masterPlan(base, session).lanes.find((l) => l.id === "print").player, "garageband");
  const keys = song.keys;
  song.keys = [{ tick: 0, tonic: keys[0]?.tonic === "F" ? "C" : "F", mode: "major" }];
  assert.throws(() => masterPlan(base, session), /stale/);
  song.keys = keys;
  route.renderVerified = false;
  assert.throws(() => masterPlan(base, session), /stale/);
  route.player = "lmms";
  assert.ok(masterPlan(base, session).rebuild.includes(partId));
  route.renderOwner = "lmms";
  route.renderVerified = true;
  assert.ok(!playbackParts(song, session).includes(partId));
  song.parts.pop();
  assert.throws(() => playbackParts(song, session), /stale/);
});
test("approved final master binds the source, validates a single independent mix and verifies the delivered PCM", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "snoop-final-"));
  const lm = join(dir, "lmms");
  await mkdir(lm);
  t.after(() => rm(dir, { recursive: true, force: true }));
  const song = demoSong(),
    data = wave(Buffer.alloc(19200, 7), 4800);
  song.parts = [
    { id: "calibration", kind: "audio", name: "Calibration", file: "audio/input.wav", sha256: sha(data), startTick: 0 },
  ];
  await createRevision({ songsDir: dir, song, expectedLatest: null, files: [{ path: "audio/input.wav", data }] });
  let mastered = 0,
    clipped = 0;
  const project = async (q) => {
    await writeFile(join(lm, q.output), "project", { flag: "wx" });
    return { index: 0 };
  };
  const operations = {
    lmms_create_project: project,
    lmms_add_sample_track: project,
    lmms_add_sample_clip: project,
    lmms_inspect_project: () => [{ name: "Calibration", patterns: [] }],
    lmms_render_mix: async (q) => {
      await writeFile(join(lm, q.output), data, { flag: "wx" });
      return {};
    },
    lmms_render_stems: async (q) => {
      const folder = join(lm, q.outputDirectory);
      await mkdir(folder);
      await writeFile(join(folder, "only.wav"), data);
      return { stems: [{ file: "only.wav" }] };
    },
    lmms_master_audio: async (q) => {
      mastered++;
      assert.equal(q.trimTail, false);
      await writeFile(join(lm, q.output), await readFile(join(lm, q.audio)), { flag: "wx" });
      return { file: q.output, before: { lufs: -19, truePeakDb: -10 } };
    },
    lmms_analyze_audio: (q) => ({
      audio: q.audio,
      sampleRate: 48000,
      channels: 2,
      integratedLufs: -16,
      truePeakDbfs: -2,
      clippedSamples: clipped,
    }),
  };
  const tools = Object.entries(operations).map(([name, run]) => ({
    provider: "lmms",
    toolset: "lmms.core",
    name,
    description: name,
    inputSchema: { type: "object" },
    risk: "draft",
    validate: async (q) => q,
    run,
  }));
  const host = await createHost({
    ephemeral: true,
    env: { SNOOP_SONGS_DIR: dir },
    ports: [{ tools, async close() {} }],
  });
  t.after(() => host.close());
  const d = host.dispatcher,
    ref = { songId: song.id, revision: 1 };
  const { review } = (await d.submit("snoop_master_review", ref)).result;
  const request = async (review, settings = {}) => {
    const proposal = await d.submit("snoop_master", { ...ref, review, settings });
    assert.equal(proposal.state, "awaiting_approval");
    let r = await d.approve(proposal.id, proposal.inputDigest);
    for (let n = 0; r.state === "running" && n < 600; n++) {
      await wait(25);
      r = await d.status(r.id);
    }
    return r;
  };
  assert.match((await request("0".repeat(64))).message, /Review/);
  assert.equal(mastered, 0);
  const ok = await request(review);
  assert.equal(ok.state, "succeeded", ok.message);
  const receipt = JSON.parse(await readFile(ok.result.receipt, "utf8"));
  assert.equal(receipt.sha256, sha(await readFile(receipt.path)));
  assert.equal(receipt.review, review);
  assert.deepEqual(receipt.stems, [sha(data)]);
  clipped = 1;
  assert.equal((await request(review, { targetLufs: -18 })).state, "failed");
  assert.equal((await verifyRevision(dir, ref.songId, 1)).ok, true);
});
