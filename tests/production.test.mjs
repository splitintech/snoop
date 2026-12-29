import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { digest } from "@splitin/spiderman-core";
import { wave, createRevision, readRevision } from "@snoop/song";
import { Capture } from "../packages/host/dist/studio/capture.js";
import { materialize } from "../packages/host/dist/studio/takes.js";
import { link2, defaults, newSong } from "../packages/host/dist/studio/model.js";
import { validateGraph, Workflows } from "../packages/host/dist/studio/workflow.js";
import { Recovery, checkpoints } from "../packages/host/dist/studio/recovery.js";
import { available, collect, verifyReturns } from "../packages/host/dist/studio/returns.js";
import { playback } from "../packages/host/dist/studio/repository.js";
import { takeHistory, unifiedPlan, unifiedMaster } from "../packages/host/dist/master.js";
import { hash } from "../packages/host/dist/transfers.js";
const song = newSong(defaults.parse({ layout: "beat", bars: 1, bpm: 120 }), "song", "Fixture");
const route = { device: 1, source: 2, part: "drums" };
function memory() {
  const db = new Map();
  return { db, read: async (id) => structuredClone(db.get(id)), save: async (id, v) => db.set(id, structuredClone(v)) };
}
test("Two package inventories retain loader commands, directory permissions and signed payload identity", async () => {
  const { machPayload, compareBuilds } = await import("../scripts/unified-studio/build-manifest.mjs");
  const macho = Buffer.alloc(112);
  macho.writeUInt32LE(0xfeedfacf);
  macho.writeUInt32LE(3, 16);
  macho.writeUInt32LE(56, 20);
  // UUID, build version and signature command, followed by program and signature bytes.
  for (const [offset, value] of [[32, 0x1b], [36, 24], [56, 0x24], [60, 16], [72, 0x1d], [76, 16], [80, 104], [84, 8]])
    macho.writeUInt32LE(value, offset);
  const signed = Buffer.from(macho);
  signed.fill(0x41, 40, 56);
  signed.fill(0x52, 104);
  assert.equal(machPayload(signed), machPayload(macho));
  for (const offset of [64, 96]) {
    const different = Buffer.from(signed);
    different[offset]++;
    assert.notEqual(machPayload(different), machPayload(macho));
  }
  const entry = { path: "Contents/MacOS", directory: true, mode: 0o755 };
  assert.deepEqual(compareBuilds({ files: [entry] }, { files: [{ ...entry, mode: 0o700 }] }).changed, [entry.path]);
});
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
test("An armed native capture persists its clock, keeps pre-roll and pressure, and aligns edits across a seek", async () => {
  const store = memory(), source = { ...route, channels: [0] };
  let input;
  const c = new Capture(store, () => 400, undefined, (_route, events) => {
    input = events;
    const ready = Promise.resolve().then(() => events.ready("9007199254740999", 125, 3));
    return { ready, mark: (text, target) => events.marker(700000, text, target), stop: async () => events.end(1000000) };
  });
  await c.arm(song.id, 1, source, { startTick: 960, preRollMs: 100 });
  const started = await c.recover(song.id);
  assert.equal(started.head.clock.epoch, "9007199254740999");
  input.message(0, 50000, [0xd0, 111]);
  c.tap(source, [0x90, 1, 32]); // second listener used only for monitoring
  input.message(1, 100000, [0x90, 40, 99]);
  input.message(2, 300000, [0x80, 40, 12]);
  input.message(3, 400000, [0xa0, 40, 105]);
  c.mark("seek bar 2");
  input.message(4, 700000, [0x90, 41, 40]);
  input.message(5, 800000, [0x80, 41, 0]);
  await c.finish();
  const t = await c.recover(song.id);
  assert.deepEqual(t.events.filter((e) => e.bytes).map((e) => e.sourceSequence), [0,1,2,3,4,5]);
  const output = materialize(song, t);
  const { parseMidi } = await import("midi-file");
  const raw = parseMidi(output.files[1].data).tracks.flat();
  assert.ok(raw.some((e) => e.type === "channelAftertouch" && e.amount === 111));
  assert.ok(raw.some((e) => e.type === "noteAftertouch" && e.amount === 105));
  assert.ok(raw.some((e) => e.type === "noteOff" && e.velocity === 12));
  const placed = output.song.parts.filter((p) => output.ids.includes(p.id)).flatMap((p) => p.notes);
  assert.deepEqual(placed.map((n) => [n.tick, n.duration]), [[960,192],[1920,96]]);
  assert.equal(JSON.parse(output.files[0].data).rawOnly, 2);
});
test("Pressure and pre-roll-only takes preserve interleaved wire order and zero-velocity release", async () => {
  const store = memory();
  let time = 0;
  const capture = new Capture(store, () => time);
  await capture.arm(song.id, 1, route, { startTick: 0, preRollMs: 100 });
  const bytes = [[0xd2, 44], [0xc1, 17], [0xb2, 64, 127], [0x91, 55, 0], [0xe2, 5, 66], [0xa1, 60, 91]];
  for (const message of bytes) capture.tap(route, message);
  time = 250000;
  await capture.finish();
  const output = materialize(song, await capture.recover(song.id));
  assert.deepEqual(output.ids, []);
  const { parseMidi } = await import("midi-file");
  const messages = parseMidi(output.files[1].data).tracks[1].slice(0, -1);
  assert.deepEqual(messages.map((event) => event.channel), [2, 1, 2, 1, 2, 1]);
  assert.equal(messages[3].byte9, true);
  assert.equal(messages[4].value, (66 << 7) + 5 - 8192);
  assert.deepEqual(parseMidi(output.files[2].data).tracks.flat().filter((event) => "channel" in event), []);
});
test("A workflow with a lost commit response survives two restarts and verifies the exact child once", async () => {
  const journal = memory();
  const base = { song, revision: 1, manifest: { parent: null } };
  let published;
  let writes = 0;
  const context = {
    b: base, l: { id: "session", peers: {}, links: [] }, apps: [], ensure() {},
    revision: async () => base,
    save: async (next, id) => {
      writes++;
      published = { song: next, revision: 2, manifest: { parent: 1, note: "Studio plan " + id } };
      throw Error("Lost acknowledgement");
    },
  };
  let workflows = new Workflows(journal);
  const steps = [{ op: "tempo", id: "tempo", after: [], optional: false, value: 104 }];
  await workflows.perform({ mode: "draft", intent: "Change tempo", manual: { steps } }, context);
  const { approval } = (await workflows.view()).active;
  await assert.rejects(workflows.perform({ mode: "approve", approval }, context), /acknowledgement/);
  for (let restart = 0; restart < 2; restart++) {
    workflows = new Workflows(journal);
    await workflows.init();
    assert.equal((await workflows.view()).active.status, "unknown");
    await assert.rejects(workflows.perform({ mode: "approve", approval }, context), /Review/);
  }
  await assert.rejects(workflows.perform({ mode: "reconcile", approval }, context), /could not be verified/);
  context.b = published;
  await workflows.perform({ mode: "reconcile", approval }, context);
  const { active } = await workflows.view();
  assert.equal(active.status, "complete");
  assert.deepEqual(active.receipts.map((receipt) => receipt.revision), [2]);
  assert.equal(writes, 1);
});
test("Workflow job checks enforce the approved destination, budget, deadline and final digest", async () => {
  const step = { op: "musicStatus", id: "job", job: crypto.randomUUID(), requestDigest: digest("request"),
    destination: "queue/approved", costLimitCents: 8, after: [], optional: false, timeoutMs: 250 };
  let result = { ...step, state: "running" };
  let read = async () => result;
  const workflows = new Workflows(memory(), undefined, () => read());
  const context = { b: { song, revision: 1, manifest: {} }, l: { id: "session", peers: {}, links: [] },
    apps: [], ensure() {}, save: () => assert.fail("A job check must never dispatch a new job or edit the song") };
  await workflows.perform({ mode: "draft", intent: "Check authorized music job", manual: { steps: [step] } }, context);
  const { approval } = (await workflows.view()).active;
  const advance = () => workflows.perform({ mode: "approve", approval }, context);
  await advance();
  assert.equal((await workflows.view()).active.status, "waiting for job");
  result = { ...result, costLimitCents: 9 };
  await assert.rejects(advance(), /scope changed/);
  read = () => new Promise(() => {});
  await assert.rejects(advance(), /Timed out/);
  read = async () => ({ ...step, state: "complete", sha256: digest("verified output") });
  await advance();
  assert.equal((await workflows.view()).active.receipts[0].readback, digest("verified output"));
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
    assert.equal(next.view().unresolved.length, ["complete", "revision committed"].includes(point) ? 0 : 1);
    assert.equal(next.view().last.at(-1).point, point === "revision committed" ? "complete" : point);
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
  const take = (id) => [
    { path: "takes/raw.json", data: JSON.stringify({ id }) },
    { path: "takes/original.mid", data: Uint8Array.from([id]) },
    { path: "takes/quantized.mid", data: Uint8Array.from([id + 1]) },
  ];
  for (const [parent, n] of [[null, 1], [1, 2], [2, 1]]) {
    await createRevision({ songsDir: root, song: result.song, parent, files: [...result.files, ...take(n)] });
  }
  const base = await readRevision(root, s.id, 3),
    history = await takeHistory(base),
    plan = unifiedPlan(base, result.links, undefined, history);
  assert.deepEqual(history.map((x) => x.revision), [1, 2]);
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
  const delivery = dirname(output.path);
  const inventory = JSON.parse(await readFile(join(delivery, "transfer.json"), "utf8"));
  for (const n of [1, 2]) for (const f of take(n)) {
    const path = "takes/rev-00" + n + "/" + f.path.slice(6);
    assert.equal(hash(await readFile(join(delivery, path))), hash(f.data));
    assert.equal(inventory.files.find((row) => row.path === path)?.sha256, hash(f.data));
  }
  const { masterPlayback } = await import("../packages/host/dist/studio/returns.js");
  const preview = await masterPlayback(base, output.delivery, output.sha256);
  assert.equal(preview.song.parts.length, 1);
  await assert.rejects(masterPlayback(base, output.delivery, "0".repeat(64)), /identity/);
  const {chmod}=await import("node:fs/promises");
  const ancestor=join(root,s.id,"rev-001/takes/original.mid");
  await chmod(ancestor,0o600);await writeFile(ancestor,"changed");
  await assert.rejects(takeHistory(base));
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
      launch: id().replaceAll("-", ""),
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
    (a) => (a[1].launch = a[0].launch),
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

test("Concurrent creation reservations grant one request and survive reopening the directory", async (t) => {
  const { reserveProduction } = await import("../packages/host/dist/studio/repository.js");
  const { realpath } = await import("node:fs/promises");
  const root = await realpath(await mkdtemp(join(tmpdir(), "snoop-reservations-")));
  t.after(() => rm(root, {recursive:true,force:true}));
  const ids = [crypto.randomUUID(),crypto.randomUUID()];
  const requested = (id, title = "Session") => reserveProduction(root, "project", id, {title});
  const results = await Promise.allSettled(ids.map((id) => requested(id)));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const winner = ids[results.findIndex((r) => r.status === "fulfilled")];
  await requested(winner);
  await assert.rejects(requested(winner,"different destination"),/reserved/);
});
test("The desktop audit requires the ready production, immutable binding, launch mode and original receipt contents", async (t) => {
  const { verifyLaunch } = await import("../scripts/unified-studio/candidate.mjs");
  const { realpath } = await import("node:fs/promises");
  const root = await realpath(await mkdtemp(join(tmpdir(), "snoop-launch-proof-")));
  t.after(() => rm(root, { recursive:true, force:true }));
  const work = join(root, "local-run"), objects = join(root, "objects");
  await mkdir(work); await mkdir(objects);
  const id = crypto.randomUUID().replaceAll("-", ""), session = crypto.randomUUID(), mode = "local";
  const candidate = digest("build"), runtimeSha = digest("runtime"), frozen = { candidate, source: digest("src") };
  const launch = { id, mode, candidate, runtimeSha };
  const write = (p, d) => writeFile(p, JSON.stringify(d));
  const put = async (d) => { const h = hash(JSON.stringify(d)); await write(join(objects,h),d); return h; };
  frozen.bridge=hash("bridge");
  await mkdir(join(work,"state/Bridge"),{recursive:true});
  await writeFile(join(work,"state/Bridge/libsnoopbridge.so"),"bridge");
  await write(join(work,"session.json"),{mode,id});
  const s=hash(song.id),onSong=action=>({action,song:s,armed:false});
  const boots=[];
  for(const actions of [
    [{action:"settings"}],
    [{...onSong("auto"),stage:"Waiting for apps",selected:["garageband","mpc","lmms"]},onSong("retry"),onSong("retry"),
     {...onSong("arm"),armed:true,revision:2},{...onSong("publishTake"),revision:3}],
    [onSong("resume"),onSong("collectReturns")]
  ]){
    const boot=crypto.randomUUID(),record={...launch,boot,actions};
    await write(join(work,"closed-"+boot+".json"),record);
    boots.push({boot,digest:hash(JSON.stringify(record))});
  }
  await write(join(root, "launch-" + id + ".json"), { directory: "local-run", closed: launch,boots });
  await write(join(work, "binding.json"), { ...launch, ...frozen, kind: "unified-desktop" });
  await write(join(work, "started.json"), launch);
  const projects = Object.fromEntries(["mpc","garageband","lmms"].map((p) => [p, digest(p)]));
  const binding = JSON.stringify({ version:2, id:session, peers:Object.fromEntries(Object.entries(projects).map(([p,identity])=>[p,{identity}])) });
  await createRevision({ songsDir: join(work,"songs"), song, files:[{path:"session/link.json", data:binding}] });
  const path = join(work, "ready-" + session + ".json"), ready = { ...launch, production:session, projects, song:song.id, revision:1, binding:hash(binding) };
  await write(path,ready);
  const evidence = await put({ observed:true });
  const item = { launch:id, mode, kind:"local-unified", session, candidate, inventory:digest("inventory"), screenshots:Array(3).fill(evidence),
    comparisons:Array.from({length:10},()=>({id:crypto.randomUUID(),mix:evidence,stems:[evidence],residualDb:-80,peakDifference:0,frames:20,rate:48000,aligned:true,retries:0,silent:0,gaps:0,clipped:0})),
    steps:await Promise.all(Array.from("ABCDEFGHI",async step=>({step,session,live:true,reviewed:true,receipt:await put({launch:id,mode,session,candidate,step,artifacts:[evidence]})}))) };
  await verifyLaunch(root,item,frozen,runtimeSha);
  const {verifyBoots}=await import("../scripts/unified-studio/candidate.mjs");
  await assert.rejects(verifyBoots(work,launch,boots,"other"));
  await assert.rejects(verifyBoots(work,launch,[boots[0],boots[1],boots[1]],song.id),/Reused/);
  await assert.rejects(verifyBoots(work,launch,[boots[0],boots[1],{...boots[2],digest:digest("other")}],song.id),/Changed/);
  await writeFile(join(work,"state/Bridge/libsnoopbridge.so"),"other");
  await assert.rejects(verifyLaunch(root,item,frozen,runtimeSha),/bridge changed/);
  await writeFile(join(work,"state/Bridge/libsnoopbridge.so"),"bridge");
  await assert.rejects(verifyLaunch(root,{...item,mode:"mcp"},frozen,runtimeSha));
  await write(path,{...ready,projects:{...projects,mpc:digest("replaced")}});
  await assert.rejects(verifyLaunch(root,item,frozen,runtimeSha));
  await write(path,ready);
  await write(join(objects,item.steps[0].receipt),{...launch});
  await assert.rejects(verifyLaunch(root,item,frozen,runtimeSha),/receipt content/);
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


test("Owner review binds the exact candidate, date and all three sessions",async()=>{
  const {ownerDecision}=await import("../scripts/unified-studio/candidate.mjs");
  const runs=Array.from({length:3},()=>({session:crypto.randomUUID()}));
  const candidate=digest("fixture");
  const input={candidate,decision:"pending",reviewer:"fixture",at:new Date().toISOString(),sessions:runs.map(x=>x.session),notes:"Under review"};
  assert.equal(ownerDecision(input,candidate,runs),"pending");
  assert.throws(()=>ownerDecision(input,digest("other"),runs));
  assert.throws(()=>ownerDecision({...input,sessions:[...input.sessions.slice(1),input.sessions[1]]},candidate,runs));
  assert.throws(()=>ownerDecision({...input,at:"2099-01-01T00:00:00.000Z"},candidate,runs));
});

test("an explicit runtime manifest excludes late Finder metadata and refuses symbolic links", async t => {
  const { runtimeResources } = await import("../scripts/phase9/image.mjs");
  const { symlink } = await import("node:fs/promises");
  const root = await mkdtemp(join(tmpdir(), "snoop-resources-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "module"));
  await writeFile(join(root, "module", "bin"), "cli");
  await writeFile(join(root, ".DS_Store"), "finder");
  const manifest = await runtimeResources(root);
  assert.deepEqual(manifest, { [join("runtime", "module", "bin")]: join("runtime", "module", "bin") });
  await writeFile(join(root, "module", ".DS_Store"), "late");
  assert.deepEqual(await runtimeResources(root), manifest);
  await symlink(join(root, "module", "bin"), join(root, "link"));
  await assert.rejects(runtimeResources(root), /Unexpected runtime resource/);
});
