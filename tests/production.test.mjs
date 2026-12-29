import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { digest } from "@splitin/spiderman-core";
import { wave, createRevision, readRevision } from "@snoop/song";
import { Capture } from "../packages/host/dist/studio/capture.js";
import { materialize } from "../packages/host/dist/studio/takes.js";
import { link2, defaults, newSong } from "../packages/host/dist/studio/model.js";
import { validateGraph } from "../packages/host/dist/studio/workflow.js";
import { Recovery, checkpoints } from "../packages/host/dist/studio/recovery.js";
import { available, collect, verifyReturns } from "../packages/host/dist/studio/returns.js";
import { playback } from "../packages/host/dist/studio/repository.js";
import { unifiedPlan, unifiedMaster } from "../packages/host/dist/master.js";
import { hash } from "../packages/host/dist/transfers.js";
const song = newSong(defaults.parse({ layout: "beat", bars: 1, bpm: 120 }), "song", "Fixture");
const route = { device: 1, source: 2, part: "drums" };
function memory() {
  const db = new Map();
  return { db, read: async (id) => structuredClone(db.get(id)), save: async (id, v) => db.set(id, structuredClone(v)) };
}
test("An hour of virtual time preserves stopped transport, held notes and expression across chunks", async () => {
  const store = memory();
  let time = 0;
  const c = new Capture(store, () => time);
  c.tap(route, [144, 60, 80]);
  await c.arm(song.id, 2, route);
  c.tap(route, [144, 60, 100]);
  time = 2000;
  c.mark("stop transport");
  for (let i = 0; i < 900; i++) {
    time += 3;
    c.tap(route, [176, 1, i % 128]);
    if (i % 128 === 0) await new Promise((resolve) => setImmediate(resolve));
  }
  c.tap(route, [224, 12, 88]);
  c.tap(route, [176, 64, 127]);
  time = 3600000;
  c.tap(route, [128, 60, 0]);
  c.tap(route, [176, 64, 0]);
  await c.finish();
  c.tap(route, [144, 52, 127]);
  const t = await c.recover(song.id);
  assert.equal(t.events.length, 907);
  assert.ok(t.head.chunks >= 2);
  assert.equal(t.head.closed, true);
  assert.equal(t.events.at(-1).us, 3600000000);
  const m = materialize(song, t);
  assert.equal(m.song.parts.at(-1).notes.length, 1);
  assert.equal(m.song.parts.at(-1).expression.length, 903);
  assert.equal(m.files.length, 3);
  store.db.get("take-" + t.head.id + "-0").events[0].marker = "changed";
  await assert.rejects(c.recover(song.id), /chunk|integrity/);
});
test("An interrupted take never becomes complete. A disk failure retains the buffer for a retry.", async () => {
  const s = memory(),
    save = s.save,
    c = new Capture(s);
  await c.arm(song.id, 2, route);
  c.tap(route, [144, 62, 100]);
  s.save = async () => {
    throw Error("disk full");
  };
  await assert.rejects(c.finish(), /flush/);
  s.save = save;
  await c.finish();
  const t = await c.recover(song.id);
  assert.equal(t.head.closed, false);
  assert.equal(t.events.length, 2);
});
test("A plan cannot contain unknown commands, foreign apps, invalid dependency order or repeated IDs", () => {
  const one = { id: "one", op: "inspect", app: "lmms", after: [], optional: false };
  for (const steps of [
    [{ ...one, op: "snoop_master" }],
    [{ ...one, app: "mpc" }],
    [{ ...one, after: ["one"] }],
    [one, one],
    [{ ...one, command: "play" }],
  ])
    assert.throws(() => validateGraph({ steps }, song, ["lmms"]));
});
for (const point of checkpoints)
  test("Restart after " + point + " cannot replay the original dispatch", async () => {
    const db = memory(),
      saved = db.save;
    const base = { song, revision: 2, manifest: { revision: 2 } };
    let current,
      called = 0,
      dead = false;
    const lib = { access: { inspect: async () => base } };
    db.save = async (k, v) => {
      if (dead) throw Error("offline");
      await saved(k, v);
      if (v.recent.at(-1).point === point) {
        dead = true;
        throw Error("interrupted");
      }
    };
    const r = new Recovery(db, lib, "old");
    await assert.rejects(
      r.track(
        "edit",
        {},
        () => current,
        async () => {
          called++;
          current = base;
        },
        () => {},
      ),
    );
    db.save = saved;
    const next = new Recovery(db, lib, "new");
    await next.init();
    assert.equal(called, ["prepared", "dispatched"].includes(point) ? 0 : 1);
    assert.equal(next.view().unresolved.length, point === "complete" ? 0 : 1);
    assert.equal(next.view().last.at(-1).point, point);
  });
test("Verified three-app stereo returns, stale MIDI, channel swaps and reviewed output package", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "snoop-print-"));
  await mkdir(join(root, song.id));
  t.after(() => rm(root, { recursive: true, force: true }));
  const aliases = ["garageband", "lmms", "mpc"];
  const peers = Object.fromEntries(aliases.map((app) => [app, { identity: digest(app), name: app, tracks: [] }]));
  const links = link2.parse({ version: 2, id: crypto.randomUUID(), peers, links: [] });
  const s = { ...song, parts: aliases.map((id) => ({ ...song.parts[0], id })) };
  const b = { song: s, revision: 1 };
  const { dir } = await available(root, s.id);
  const frames = 96000;
  const sample = (f) => {
    const pcm = Buffer.alloc(frames * 4);
    for (let n = 0; n < frames; n++) for (let c = 0; c < 2; c++) pcm.writeInt16LE(f(n, c), (n * 2 + c) * 2);
    return wave(pcm);
  };
  const tone = (n, c, i) => ((n % (21 + i)) + c + 1) * (i + 1);
  const mix = sample((n, c) => aliases.reduce((a, _, i) => a + tone(n, c, i), 0));
  const rows = [],
    references = {};
  for (const [i, app] of aliases.entries()) {
    const file = app + ".wav",
      wav = sample((n, c) => tone(n, c, i));
    references[app] = app + "-mix.wav";
    rows.push({ part: app, state: "include", file, app, startFrames: 0, latency: 0 });
    await writeFile(join(dir, file), wav);
    await writeFile(join(dir, references[app]), wav);
  }
  await writeFile(join(dir, "mix.wav"), mix);
  const attempt = async () =>
    collect(root, b, links, {
      rows,
      references,
      mix: "mix.wav",
      confirm: true,
      inventory: (await available(root, s.id)).inventory,
    });
  const result = await attempt();
  assert.equal(verifyReturns(result.song, result.links).rows.length, 3);
  assert.equal(playback(result.song, result.links).length, 3);
  assert.throws(() => playback(result.song, result.links, ["mpc", result.links.returns.rows[2].print]), /once/);
  const stale = structuredClone(result.song);
  stale.parts[0].notes[0].pitch++;
  assert.throws(() => verifyReturns(stale, result.links), /fresh/);
  await writeFile(
    join(dir, "mpc.wav"),
    sample((n, c) => tone(n, 1 - c, 2)),
  );
  await assert.rejects(attempt(), /Reconstruction/);
  const c = new Capture(memory(), () => 0);
  await c.arm(s.id, 1, route);
  c.tap(route, [144, 60, 90]);
  c.tap(route, [128, 60, 0], undefined, 100);
  await c.finish();
  const recorded = materialize(s, await c.recover(s.id)).files;
  await createRevision({ songsDir: root, song: result.song, files: [...result.files, ...recorded] });
  const base = await readRevision(root, s.id, 1),
    plan = unifiedPlan(base, result.links);
  const master = (settings) =>
    unifiedMaster(
      { lmms: root },
      async (name, args) => {
        if (name === "lmms_master_audio") {
          await writeFile(join(root, args.output), mix);
          return { file: args.output };
        }
        return {
          audio: args.audio,
          channels: 2,
          clippedSamples: 0,
          truePeakDbfs: -2,
          integratedLufs: -16,
          sampleRate: 48000,
        };
      },
      base,
      result.links,
      { settings, review: plan.review, allowInstrumentRebuild: false },
      async () => {},
    );
  await assert.rejects(master({ ...plan.settings, ceilingDb: -3 }), /Review/);
  const output = await master(plan.settings);
  assert.equal(hash(await readFile(output.path)), output.sha256);
  assert.equal(output.reconstruction.diagnostic.peak, 0);
  assert.equal(output.takes.length, 3);
  for (const take of output.takes) {
    const bytes = await readFile(join(output.path, "..", take.delivered));
    assert.equal(hash(bytes), take.sha256);
    assert.deepEqual(bytes, await readFile(join(base.dir, take.path)));
  }
  const { masterPlayback } = await import("../packages/host/dist/studio/returns.js");
  const preview = await masterPlayback(base, output.delivery, output.sha256);
  assert.equal(preview.song.parts.length, 1);
  await assert.rejects(masterPlayback(base, output.delivery, "0".repeat(64)), /identity/);
});

test("Local acceptance rejects mixed builds, missing or reused evidence, retries and release promotion", async () => {
  const { validateLocal } = await import("../scripts/unified-studio/candidate.mjs");
  const { validateRun } = await import("../scripts/phase9/gate.mjs");
  const id = () => crypto.randomUUID(),
    h = () => digest(id());
  const identity = { candidate: h(), inventory: h(), source: h() };
  const modes = ["local", "api", "mcp"].map((mode) => {
    const session = id();
    return {
      kind: "local-unified",
      session,
      mode,
      ...identity,
      screenshots: [h(), h(), h()],
      steps: Array.from("ABCDEFGHI", (step) => ({ step, live: true, session, receipt: h(), reviewed: true })),
      comparisons: Array.from({ length: 10 }, () => ({
        id: id(),
        mix: h(),
        stems: [h()],
        residualDb: -75,
        peakDifference: 2,
        frames: 768000,
        rate: 48000,
        aligned: true,
        retries: 0,
        silent: 0,
        gaps: 0,
        clipped: 0,
      })),
    };
  });
  assert.equal(validateLocal(modes, identity).comparisons, 30);
  assert.throws(() => validateRun(modes[0], "local", identity.source));
  for (const change of [
    (a) => a.pop(),
    (a) => (a[2].candidate = h()),
    (a) => (a[0].comparisons[0].retries = 1),
    (a) => (a[0].comparisons[1].peakDifference = 5),
    (a) => a[0].steps.reverse(),
    (a) => (a[2].screenshots = a[0].screenshots),
  ]) {
    const copy = structuredClone(modes);
    change(copy);
    assert.throws(() => validateLocal(copy, identity));
  }
});

test("Local and Gemini planners are passive at boot and issue one scoped request only on consent", async () => {
  const { StudioModels } = await import("@snoop/models");
  const { graph } = await import("../packages/host/dist/studio/workflow.js");
  const { z } = await import("zod");
  for (const provider of ["lm-studio", "gemini"]) {
    const profile = {
      provider,
      id: "fixture",
      mode: "tools",
      model: "test-model",
      checkedAt: Date.now(),
      ...(provider === "gemini" ? { credential: crypto.randomUUID() } : {}),
    };
    const calls = [];
    let credential = "test-only";
    const model = new StudioModels(
      {},
      { load: async () => ({ profiles: [profile], active: profile.id }) },
      { get: () => credential },
      async (url, options) => {
        calls.push([url, JSON.parse(options.body)]);
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "step1",
                    type: "function",
                    function: {
                      name: "propose_steps",
                      arguments: JSON.stringify({
                        steps: [{ id: "test", op: "tempo", value: 110, after: [], optional: false }],
                      }),
                    },
                  },
                ],
              },
            },
          ],
        });
      },
    );
    const p = await model.planner();
    assert.equal(calls.length, 0);
    assert.equal(p.local, provider === "lm-studio");
    const propose = () => model.propose(p, "Change tempo", z.toJSONSchema(graph), new AbortController().signal);
    assert.equal((await propose()).steps[0].value, 110);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][1].tools.length, 1);
    assert.equal(calls[0][1].tools[0].function.name, "propose_steps");
    if (profile.credential) {
      credential = null;
      await assert.rejects(propose(), /Reconnect/);
    }
    profile.mode = "chat-only";
    await assert.rejects(propose(), /manual controls/);
    assert.equal(calls.length, 1);
    await model.close();
  }
});

test("candidate remeasures private audio and rejects a falsely reported pass", async (t) => {
  const { verifyComparison } = await import("../scripts/unified-studio/candidate.mjs");
  const root = await mkdtemp(join(tmpdir(), "snoop-comparison-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "objects"));
  const buf = Buffer.alloc(4 * 48000, 5);
  const bytes = wave(buf),
    id = hash(bytes);
  await writeFile(join(root, "objects", id), bytes);
  const record = {
    id: crypto.randomUUID(),
    mix: id,
    stems: [id],
    rate: 48000,
    frames: 48000,
    peakDifference: 0,
    residualDb: -150,
    aligned: true,
    retries: 0,
    gaps: 0,
    clipped: 0,
    silent: 0,
  };
  await verifyComparison(root, record);
  await assert.rejects(verifyComparison(root, { ...record, residualDb: -90 }), /residual/);
  buf.fill(0, 512 * 4, 525 * 4);
  const damaged = wave(buf),
    bad = hash(damaged);
  await writeFile(join(root, "objects", bad), damaged);
  await assert.rejects(verifyComparison(root, { ...record, stems: [bad] }), /Reconstruction/);
});

test("New recordings keep older sources by digest and subsequent edits retain both", async (t) => {
  const { inheritSources } = await import("../packages/host/dist/studio/repository.js");
  const root = await mkdtemp(join(tmpdir(), "snoop-archive-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const assets = (n) =>
    ["raw.json", "original.mid", "quantized.mid"].map((path) => ({ path: "takes/" + path, data: n + path }));
  await createRevision({ songsDir: root, song, files: assets(1) });
  const a = await readRevision(root, song.id, 1);
  const files = assets(2);
  await inheritSources(a, files);
  await createRevision({ songsDir: root, song, files });
  const b = await readRevision(root, song.id, 2);
  const carried = [];
  await inheritSources(b, carried);
  assert.equal(carried.length, 6);
  assert.equal(carried.find((x) => x.path === "takes/original.mid").data.toString(), "2original.mid");
  assert.equal(
    carried.find((x) => x.path === "takes/" + hash(Buffer.from("1raw.json")) + "/original.mid").data.toString(),
    "1original.mid",
  );
  const original = [];
  await inheritSources(a, original);
  assert.equal(original.length, 3);
});
test("Raw storage survives restart and legacy heads, and over-budget takes are protected", async () => {
  const { captureUsage, captureBudget } = await import("../packages/host/dist/studio/capture.js");
  const db = memory(),
    c = new Capture(db);
  await c.arm(song.id, 1, route);
  await c.finish();
  const head = db.db.get("take-" + (await c.list(song.id))[0]);
  const measured = await captureUsage(db, song.id);
  assert.ok(measured.bytes > 0);
  delete head.bytes;
  assert.deepEqual(await captureUsage(db, song.id), measured);
  head.bytes = captureBudget;
  await assert.rejects(new Capture(db).arm(song.id, 1, route), /archive/);
  assert.equal((await c.list(song.id)).length, 1);
});
test("Acknowledged interruptions do not reopen when the host starts again", async () => {
  const db = memory();
  const a = new Recovery(db, {}, "first");
  await assert.rejects(
    a.track(
      "inspect",
      {},
      () => undefined,
      async () => {
        throw Error("interrupted");
      },
      () => {},
    ),
  );
  await a.keep(a.view().unresolved[0].id);
  const b = new Recovery(db, {}, "second");
  await b.init();
  assert.deepEqual(b.view().unresolved, []);
});

test("Bound rehearsal preserves private state across boots, excludes prompts and rejects a changed runtime", async (t) => {
  const { session: desktop } = await import("../apps/desktop/qualification.mjs");
  const { launchProof } = await import("../scripts/unified-studio/candidate.mjs");
  const { realpath, readdir, unlink } = await import("node:fs/promises");
  const root = await realpath(await mkdtemp(join(tmpdir(), "local-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const mode = "local",
    session = crypto.randomUUID(),
    id = session.replaceAll("-", "");
  const manifest = {
    candidate: digest("candidate"),
    runtimeSha: digest("runtime"),
    bridge: hash(Buffer.from("bridge")),
    inventory: digest("inventory"),
    source: digest("source"),
    image: digest("image"),
  };
  const save = (name, v) => writeFile(join(root, name), JSON.stringify(v));
  await save("session.json", { mode, id, unified: session });
  await save("binding.json", { mode, session, id, ...manifest });
  await mkdir(join(root, "state/Bridge"), { recursive: true });
  await writeFile(join(root, "state/Bridge/libsnoopbridge.so"), "bridge");
  await writeFile(join(root, ".run-key"), Buffer.alloc(32, 12), { mode: 0o600 });
  const { createHost } = await import("@snoop/host");
  for (const actions of [
    ["settings", "auto", "retry", "retry", "create", "attach", "arm", "publishTake"],
    ["resume", "collectReturns"],
  ]) {
    const s = await desktop(root);
    assert.equal(s.isolation.ephemeral, false);
    const host = await createHost({ env: s.env, ...s.isolation, ports: [] });
    try {
      const before = await host.dispatcher.studio.view();
      if (actions.includes("auto"))
        await host.dispatcher.studio.command({ action: "settings", settings: { pattern: "TakeTest" } });
      else assert.equal(before.settings.pattern, "TakeTest");
      const studio = {
        command: async (input) => ({
          run: { id: "private-project" },
          stage: input.action === "auto" ? "Waiting for apps" : "Ready",
          revision: 2,
          capture: { armed: input.action === "arm" },
        }),
      };
      await s.start({ dispatcher: { studio } }, {});
      for (const action of actions) await studio.command({ action, prompt: "secret prompt" });
    } finally {
      await s.close();
      await host.close();
    }
  }
  await assert.rejects(launchProof(root, manifest, mode, session), /Incomplete/);
  await unlink(join(root, ".run-key"));
  const proof = await launchProof(root, manifest, mode, session);
  assert.equal(Object.keys(proof.records).filter((x) => x.startsWith("boot-")).length, 2);
  for (const name of await readdir(root))
    if (name.startsWith("studio-"))
      assert.doesNotMatch(await readFile(join(root, name), "utf8"), /private-project|secret prompt/);
  await assert.rejects(launchProof(root, { ...manifest, runtimeSha: digest("other") }, mode, session), /runtimeSha/);
  await assert.rejects(launchProof(root, manifest, "mcp", session), /mode/);
  await assert.rejects(launchProof(root, manifest, mode, crypto.randomUUID()), /id/);
  await writeFile(join(root, "state/Bridge/libsnoopbridge.so"), "changed");
  await assert.rejects(launchProof(root, manifest, mode, session), /Bridge/);
});
