import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { createHost } from "@snoop/host";
import { demoSong, verifyRevision } from "@snoop/song";
import { coreMidi, openVirtualOutput } from "@snoop/midi";
import { createAkaiRegistry } from "../packages/akai-mcp/dist/snoop/index.js";
import { connect, PROJECT } from "../packages/garageband-mcp/dist/snoop/test/harness.js";
import { appPort } from "../packages/host/dist/apps.js";

const native = process.env.SNOOP_PHASE9_NATIVE === "1";
async function folder(t) {
  const root = await mkdtemp(join(tmpdir(), "snoop-drill-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
async function done(d, r) {
  for (let i = 0; i < 600 && ["queued", "running"].includes(r.state); i++) {
    await wait(25);
    r = await d.status(r.id);
  }
  return r;
}
async function add(d, revision) {
  const params = revision
    ? { song: { ...demoSong(), title: "New edition" }, baseRevision: revision }
    : { song: demoSong() };
  const plan = await done(d, await d.submit("snoop_plan", params));
  const copy = await done(d, await d.submit("snoop_apply_to_copy", { planId: plan.result.planId }));
  assert.equal(copy.state, "succeeded");
  return { songId: params.song.id, revision: copy.result.revision };
}
async function setup(t, render = false) {
  const root = await folder(t);
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    SNOOP_SONGS_DIR: root,
    LMMS_WORKSPACE: join(root, "lmms"),
    LMMS_RENDER_TIMEOUT_SECONDS: "0.001",
  };
  let calls = 0;
  const gb = {
    tools: [
      {
        name: "gb_open_midi_as_new_project",
        description: "Open",
        provider: "garageband",
        toolset: "gb.core",
        risk: "write",
        inputSchema: { type: "object" },
        validate: async (q) => q,
        run: async (q) => {
          calls++;
          return { opened: q.path };
        },
      },
    ],
    async close() {},
  };
  const host = await createHost({ env, ephemeral: true, ports: [render ? await appPort("lmms", env) : gb] });
  t.after(() => host.close());
  const d = host.dispatcher;
  return { root, d, ref: await add(d), opens: () => calls };
}
test("drill stale-revision", async (t) => {
  const { d, ref, root, opens } = await setup(t);
  const p = await d.submit("snoop_send_to_garageband", ref);
  assert.equal(p.state, "awaiting_approval");
  await add(d, 1);
  const r = await done(d, await d.approve(p.id, p.inputDigest));
  assert.equal(r.state, "failed");
  assert.match(r.message, /Stale revision/i);
  assert.equal(opens(), 0);
  for (const n of [1, 2]) assert.ok((await verifyRevision(root, ref.songId, n)).ok);
});
test("drill duplicate-prompt", async (t) => {
  const { d, ref, root, opens } = await setup(t);
  const submit = () => d.submit("snoop_send_to_garageband", ref);
  const [p, q] = await Promise.all([submit(), submit()]);
  assert.equal(p.id, q.id);
  assert.equal(opens(), 0);
  assert.equal((await done(d, await d.approve(p.id, p.inputDigest))).state, "succeeded");
  await assert.rejects(d.approve(q.id, q.inputDigest));
  assert.equal((await submit()).id, p.id);
  assert.equal(opens(), 1);
  assert.ok((await verifyRevision(root, ref.songId, 1)).ok);
});
async function garage(t, state) {
  const pair = await connect({ state });
  t.after(async () => {
    await pair.client.close();
    await rm(pair.fake.root, { recursive: true, force: true });
  });
  return pair;
}
test("drill surprise-dialog", async (t) => {
  const { client, fake } = await garage(t);
  await writeFile(join(fake.root, "song.mid"), Buffer.from("MThd"));
  fake.state.nodes = [{ path: [0, 0], role: "AXSheet", childCount: 0 }];
  const attempt = () => client.fail("gb_open_midi_as_new_project", { path: "song.mid" });
  assert.match(await attempt(), /unexpected dialog/);
  assert.equal(
    fake.axCalls.some((c) => c.name === "press"),
    false,
  );
  fake.state.nodes = [];
  fake.state.chooser = true;
  assert.match(await attempt(), /project chooser/);
  fake.state.chooser = false;
  fake.state.documents = [{ name: "Personal", modified: true, path: null }];
  assert.match(await attempt(), /already has/);
  assert.equal(fake.state.documents[0].modified, true);
  assert.ok(fake.names().every((n) => n === "getStatus"));
});
test("drill missing-patch", async (t) => {
  const { client, fake } = await garage(t, PROJECT);
  assert.match(await client.fail("gb_set_sound", { track: 1, search: "bass", choose: "Bass" }), /one installed sound/);
  assert.deepEqual(
    fake.helperCalls.filter((c) => c.action === "snoop.findSound").map((c) => c.payload),
    [{ track: 1, query: "bass" }],
  );
});
test("drill killed-render", { skip: !native }, async (t) => {
  const { d, root, ref } = await setup(t, true);
  const r = await done(d, await d.submit("snoop_export", { ...ref, format: "mix" }));
  assert.equal(r.state, "unknown_outcome");
  assert.match(r.next, /Inspect/);
  assert.match(r.message, /LMMS did not finish rendering/);
  const files = await readdir(root, { recursive: true });
  assert.ok(files.some((n) => n.endsWith(".mmp")));
  assert.ok(
    !files.some(
      (n) => n.includes(".render-") || n.endsWith(".wav") || (n.includes("transfers/") && n.endsWith("manifest.json")),
    ),
  );
  assert.ok((await verifyRevision(root, ref.songId, 1)).ok);
});
test("drill unplugged-mpk", async (t) => {
  const root = await folder(t);
  const id = "Snoop unplug " + process.pid;
  let present = true;
  const backend = native ? coreMidi() : { inputs: () => (present ? [id] : []), openInput: () => ({ close() {} }) };
  const source = native ? openVirtualOutput(id, backend) : null;
  t.after(() => {
    if (present) source?.close();
  });
  const registry = createAkaiRegistry({ env: { SNOOP_AKAI_DIR: root }, backend });
  t.after(() => registry.close());
  const call = (name, args = {}) => {
    const tool = registry.tools.find((t) => t.name === name);
    return tool.run(tool.input.parse(args));
  };
  const port = backend.inputs().find((p) => p.includes(id));
  assert.ok(port);
  await call("akai_start_recording", { port, bpm: 120 });
  await wait(80);
  source?.noteOn(0, 60, 80);
  await wait(100);
  source?.close();
  present = false;
  await wait(550);
  if (!native) present = true; // even a reconnected device must not finish a broken take
  await assert.rejects(call("akai_stop_recording"), /disconnected/);
  await assert.rejects(call("akai_stop_recording"), /No active take/);
  const files = await readdir(root);
  assert.equal(files.length, 1);
  assert.match(files[0], /\.json$/);
  const raw = JSON.parse(await readFile(join(root, files[0]), "utf8"));
  assert.equal(raw.disconnected, true);
  if (native) assert.ok(raw.events.some((e) => e.bytes[1] === 60));
});
