import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { credentials, endpoint } from "@snoop/models";
import { createHost, serveLocal } from "@snoop/host";
import { wave, RATE, demoSong, createRevision, verifyRevision, readRevision } from "@snoop/song";
import { Music } from "../packages/host/dist/music.js";
import {
  generate,
  generation,
  settings,
  origin,
  authorize,
  capabilities,
  providers,
} from "../packages/host/dist/generators.js";
import {
  exactFrameShift,
  sampleRestart,
  delayedRestart,
  compareAttempts,
  checkStems,
} from "../packages/host/dist/transfers.js";
import {
  chooseMpc,
  mpcEdition,
  visibleProducts,
  readiness,
  softwareTools,
} from "../packages/akai-mcp/dist/snoop/software.js";
import { instrumentTools, ranked, panel } from "../packages/akai-mcp/dist/snoop/instruments.js";

async function folder(t) {
  const root = await mkdtemp(join(tmpdir(), "snoop-studio-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
const tone = () => {
  const pcm = Buffer.alloc(RATE * 4 * 2);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(Math.round(400 * Math.sin(i * 0.08)), i);
  return wave(pcm);
};
const request = (provider = "ace-step", extra = {}) =>
  generation.parse({
    provider,
    prompt: "Muted brass",
    seconds: 60,
    requestId: randomUUID(),
    destination: origin(provider),
    costLimitCents: 0,
    ...extra,
  });
const paid = (provider) => settings.parse({ provider, apiKey: "fixture-key", requestCents: 50, maxCents: 100 });
test("MPC 3 preference, conflicting copies, explicit legacy configuration and product privacy", () => {
  const legacy = { id: "com.akaipro.mpcbeats", name: "MPC Beats", path: "/old", version: "2.10" };
  const current = { ...legacy, id: "com.akaipro.mpc", path: "/current", version: "3.6.1", name: "MPC" };
  assert.equal(chooseMpc([legacy, current]).selected, current);
  assert.equal(chooseMpc([legacy, current], legacy.path).selected, legacy);
  assert.ok(chooseMpc([current, { ...current, path: "/another" }]).conflict);
  assert.equal(chooseMpc([{ ...current, id: "com.fake.mpc" }]).selected, undefined);
  const nodes = ["person@example.org", "License code 12345", "MPC 3 Beats", "Installer", "MPK mini IV"].map(
    (title) => ({ title, role: "AXStaticText" }),
  );
  assert.deepEqual(visibleProducts(nodes), ["MPC 3 Beats", "MPK mini IV"]);
  assert.equal(mpcEdition(nodes), "beats");
  assert.equal(mpcEdition([...nodes, { role: "AXWindow", title: "MPC 3 Desktop" }]), "unknown");
  assert.equal(mpcEdition([]), "unknown");
});
test("mapping diagnostics never grant live credit for a port pair", async () => {
  const device = { musicReady: true, ports: [{ kind: "daw", inputs: ["D"], outputs: ["O"] }] };
  const api = softwareTools({ status: async () => ({ version: "3.4", running: true, installed: true }) }, () => device);
  const r = await api.find((t) => t.name === "mpc3_verify_mapping").run({});
  assert.ok(r.available && !r.verified);
  device.ports[0].inputs.push("another");
  assert.equal(readiness(device).daw, false);
});
test("instrument browser only touches unique presets in the instrument panel and reads back changes", async () => {
  const node = (role, title, path, more = {}) => ({ role, title, path, ...more });
  const nodes = [
    node("AXWindow", "Studio Instrument Collection", [0]),
    node("AXList", "Presets", [0, 0]),
    node("AXRow", "Warm piano", [0, 0, 0], { actions: ["AXPress"] }),
    node("AXButton", "Preset", [0, 1], { value: "Bass" }),
    node("AXRow", "Other app", [1, 0]),
  ];
  assert.equal(panel(nodes).choices.length, 1);
  assert.throws(() => panel([...nodes, node("AXSheet", "", [2])]));
  assert.equal(ranked(["Brass", "Warm brass", "Keys"], "brass warm")[0].name, "Warm brass");
  let clicks = 0;
  const sys = {
    trusted: async () => true,
    runningApps: async () => [{ pid: 42, active: true, bundleId: "com.apple.garageband10" }],
    snapshot: async () => ({ nodes }),
    press: async () => {
      clicks++;
      nodes[3].value = "Warm piano";
    },
    sleep: async () => {},
  };
  const load = instrumentTools(sys).find((t) => t.name === "sic_load_preset");
  const args = { window: nodes[0].title, preset: "Warm piano", expected: "Bass" };
  assert.equal((await load.run(args)).loaded, "Warm piano");
  await assert.rejects(load.run(args), /changed/);
  assert.equal(clicks, 1);
});
test("Gemini endpoint and generator permissions, origin, capabilities and cost checks", () => {
  assert.equal(endpoint({ provider: "gemini" }).baseUrl, "https://generativelanguage.googleapis.com/v1beta/openai");
  assert.equal(providers.length, 10);
  assert.equal(capabilities("udio").mode, "guided");
  assert.equal(capabilities("suno").connector, "https://api.suno.com/mcp");
  for (const dest of ["http://remote.test", "https://user:pass@remote.test", "https://remote.test/override"])
    assert.throws(() => origin("yue2", dest));
  assert.throws(() => origin("lyria-4", "https://unexpected.test"));
  assert.throws(() => authorize(request("lyria-4"), paid("lyria-4")), /cost/);
  assert.throws(() => authorize(request("lyria-4", { seconds: 16, costLimitCents: 100 }), paid("lyria-4")), /duration/);
});
test("Lyria only receives an explicitly attached reference and sends the credential in a header", async () => {
  const c = paid("lyria-4"),
    ref = tone();
  const body = await generate(
    request("lyria-4", { costLimitCents: 50 }),
    c,
    new AbortController().signal,
    undefined,
    async (url, args) => {
      assert.match(url, /lyria-4:generateContent$/);
      assert.equal(args.headers["x-goog-api-key"], "fixture-key");
      assert.equal(args.redirect, "error");
      assert.equal(JSON.parse(args.body).contents[0].parts.length, 1);
      return Response.json({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/wav", data: ref.toString("base64") } }] } }],
      });
    },
  );
  assert.deepEqual(body, ref);
});
test("ACE-Step submits once, polls its job, and never follows a cross-origin audio location", async () => {
  const urls = [];
  await assert.rejects(
    generate(
      request(),
      settings.parse({ provider: "ace-step" }),
      new AbortController().signal,
      undefined,
      async (url, init) => {
        urls.push(url);
        assert.equal(init.redirect, "error");
        return Response.json({
          data:
            urls.length === 1
              ? { task_id: "1" }
              : [{ status: 1, task_id: "1", result: JSON.stringify([{ file: "https://other.test/music.wav" }]) }],
        });
      },
    ),
    /location/,
  );
  assert.equal(urls.length, 2);
});
test("generation preserves originals, rejects replay, verifies trim, and detects tampering across restarts", async (t) => {
  const root = await folder(t),
    keys = credentials(true),
    m = new Music(root, keys, "x", async () => tone()),
    q = request();
  m.configure({ provider: q.provider });
  await m.start(q);
  await m.active.get(q.requestId).done;
  const restored = new Music(root, keys, "x", async () => {
    throw Error("Unexpected resubmission");
  });
  const id = q.requestId;
  assert.equal((await restored.status(id)).state, "complete");
  await assert.rejects(restored.start(q), /already recorded/);
  const clip = await restored.clip({ id, start: 0.5, end: 1.5 });
  assert.equal(clip.wav.length, RATE * 4 + 44);
  assert.equal(clip.peaks.length, 120);
  await assert.rejects(restored.clip({ id, start: 1.5, end: 3 }), /outside/);
  const dir = join(root, ".music", id);
  assert.deepEqual(await readFile(join(dir, "original.wav")), tone());
  await writeFile(join(dir, "take.wav"), "invalid");
  await assert.rejects(restored.clip({ id, start: 0 }), /hash/);
});
test("aborting generation records cancellation and never sends an automatic retry", async (t) => {
  const root = await folder(t),
    q = request();
  let n = 0;
  const m = new Music(root, credentials(true), "x", async (_a, _b, signal) => {
    n++;
    await wait(60000, null, { signal });
  });
  m.configure({ provider: q.provider });
  await m.start(q);
  const result = await m
    .tools()
    .find((t) => t.name === "snoop_music_cancel")
    .run({ id: q.requestId });
  assert.equal(result.state, "cancelled");
  assert.equal(n, 1);
});
test("only owners may configure providers, generation and import require approval, originals are immutable", async (t) => {
  const root = await folder(t),
    song = demoSong();
  await createRevision({ songsDir: root, song, expectedLatest: null });
  const host = await createHost({ ephemeral: true, env: { SNOOP_SONGS_DIR: root }, ports: [] });
  const d = host.dispatcher,
    server = await serveLocal(d);
  t.after(async () => {
    await server.close();
    await host.close();
  });
  const configure = (token) =>
    fetch(server.url + "/v1/music/settings", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ provider: "ace-step" }),
    });
  assert.equal((await configure(server.mcpToken)).status, 403);
  assert.equal((await configure(server.ownerToken)).status, 200);
  let count = 0;
  d.music.render = async () => {
    count++;
    return tone();
  };
  const q = request();
  const a = await d.submit("snoop_music_generate", q);
  assert.equal(a.state, "awaiting_approval");
  assert.equal(count, 0);
  const r = await d.approve(a.id, a.inputDigest);
  assert.equal(r.state, "succeeded", r.message);
  const id = q.requestId;
  await d.music.active.get(id)?.done;
  const clip = { id, start: 0, end: 1 };
  const { sha256 } = (await d.submit("snoop_music_select_clip", clip)).result;
  const p = await d.submit("snoop_music_import", { songId: song.id, revision: 1, name: "Piano", bar: 3, clip, sha256 });
  assert.equal(p.state, "awaiting_approval");
  const saved = await d.approve(p.id, p.inputDigest);
  assert.equal(saved.state, "succeeded", saved.message);
  const revision = await readRevision(root, song.id, 2);
  assert.equal(revision.song.parts.at(-1).startTick, 8 * song.ppq);
  assert.equal((await verifyRevision(root, song.id, 1)).ok, true);
  assert.equal(count, 1);
});
test("one-frame sample slip is classified without accepting a corrupt reconstruction", async (t) => {
  const root = await folder(t);
  const pcm = Buffer.alloc(RATE * 4);
  tone().copy(pcm, 8, 44, 44 + RATE * 4 - 32);
  const early = Buffer.alloc(pcm.length);
  pcm.copy(early, 0, 4);
  assert.equal(exactFrameShift(pcm, early), -1);
  assert.equal(exactFrameShift(early, pcm), 1);
  const f = join(root, "mix.wav"),
    s = join(root, "solo.wav");
  await writeFile(f, wave(pcm));
  await writeFile(s, wave(early));
  assert.equal((await checkStems(f, [s])).issue, "residual");
  early[53] ^= 1;
  assert.equal(exactFrameShift(pcm, early), null);
});

test("a stereo dropout following a timing slip stays a failure even after exact realignment", async (t) => {
  const dir = await folder(t),
    clean = join(dir, "reference.wav"),
    damaged = join(dir, "damaged.wav");
  const pcm = Buffer.alloc(48000 * 4);
  for (let i = 1; i < 47999; i++) pcm.writeUInt32LE(0x11220000 + i, i * 4);
  const early = Buffer.from(pcm);
  pcm.copy(early, 0, 4, 4 * 513);
  early.fill(0, 512 * 4, 665 * 4);
  const expected = { initialOffsetFrames: -1, firstSilentFrame: 512, silentFrames: 153, realignedFrame: 665 };
  assert.deepEqual(sampleRestart(pcm, early), expected);
  await writeFile(clean, wave(pcm));
  await writeFile(damaged, wave(early));
  for (const [first, second, affected] of [
    [clean, damaged, "second"],
    [damaged, clean, "first"],
  ]) {
    const diffs = await compareAttempts({ mix: clean, stems: [first] }, { mix: clean, stems: [second] });
    assert.deepEqual(diffs[0].restart, { ...expected, affected });
  }
  assert.equal((await checkStems(damaged, [damaged], [clean])).issue, "source-dropout");
  early.copy(early, 665 * 4, 666 * 4, 667 * 4);
  assert.deepEqual(sampleRestart(pcm, early), { ...expected, realignedFrame: 666, repeatedFrame: 665 });
  early[8194] ^= 1;
  assert.equal(sampleRestart(pcm, early), null);
  assert.equal(sampleRestart(pcm, pcm), null);
});

test("a late 13-frame dropout followed by a repeated frame blocks the whole stereo render", async (t) => {
  const dir = await folder(t),
    ref = join(dir, "clean.wav"),
    damaged = join(dir, "damaged.wav");
  const pcm = Buffer.alloc(76000 * 4);
  for (let n = 23228; n < 71226; n++) pcm.writeUInt32LE(0x14180000 + n, n * 4);
  const bad = Buffer.from(pcm);
  bad.fill(0, 56600 * 4, 56613 * 4);
  pcm.copy(bad, 56614 * 4, 56613 * 4, -4 + pcm.length);
  const expected = {
    initialOffsetFrames: 0,
    firstSilentFrame: 56600,
    silentFrames: 13,
    repeatedFrame: 56613,
    finalOffsetFrames: 1,
  };
  assert.deepEqual(delayedRestart(pcm, bad), expected);
  await writeFile(ref, wave(pcm));
  await writeFile(damaged, wave(bad));
  for (const [a, b, affected] of [
    [ref, damaged, "second"],
    [damaged, ref, "first"],
  ]) {
    const diff = await compareAttempts({ mix: ref, stems: [a] }, { mix: ref, stems: [b] });
    assert.deepEqual(diff[0].restart, { ...expected, affected });
  }
  assert.equal((await checkStems(ref, [damaged], [ref])).issue, "source-dropout");
  bad[70000 * 4 + 2] ^= 1;
  assert.equal(delayedRestart(pcm, bad), null);
  assert.equal(delayedRestart(pcm, pcm), null);
});
