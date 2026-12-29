import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHost, serveLocal } from "@snoop/host";
import { digest } from "@splitin/spiderman-core";
import { defaults, decodeBinding, link2 } from "../packages/host/dist/studio/model.js";
import { Router, inventory, routeInput } from "../packages/host/dist/studio/routing.js";
import { changes, conduct, sustained, translate, intervals, mergeNotes } from "../packages/host/dist/studio/sync.js";
import { place } from "../packages/host/dist/studio/audio.js";
const all = ["garageband", "lmms", "mpc"];
const extension = { garageband: "band", lmms: "mmp", mpc: "xpj" };
async function rig(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "snoop-owners-")));
  const states = Object.fromEntries(all.map((peer) => [peer, { peer, status: "closed", values: {}, detail: "Start" }]));
  const events = [];
  const adapter = {
    async inspect(p) {
      return structuredClone(states[p]);
    },
    async launch(p) {
      assert.equal(states[p].status, "closed");
      events.push("launch " + p);
      states[p].status = "idle";
    },
    async create(p, r) {
      assert.equal(states[p].status, "idle");
      events.push("create " + p);
      const name = r.id + "." + extension[p];
      states[p] = {
        peer: p,
        document: {
          identity: digest(name),
          name,
          tracks:
            r.settings.layout === "blank" ? [] : [{ name: r.settings.layout === "beat" ? "Drums" : "Keys", id: "1" }],
        },
        token: "private",
        detail: "Active",
        status: "ready",
        values: { tempo: r.settings.bpm, meter: r.settings.meter, "1/volume": 0.5 },
        playing: false,
        recording: false,
        solo: false,
        cycle: false,
        clock: { at: 0, width: 1 },
        fields: { tempo: "verified", volume: "verified", transport: "verified" },
      };
    },
    async owns(p, id, d) {
      return d.name === id + "." + extension[p];
    },
    async change(i, path, v) {
      events.push("change " + i.peer);
      states[i.peer].values[path] = v;
    },
    async transport(i, action) {
      events.push(action + " " + i.peer);
      states[i.peer].playing = action === "play";
    },
  };
  const options = {
    ports: [],
    key: randomBytes(32),
    env: { SNOOP_SONGS_DIR: join(root, "songs"), SNOOP_STATE_DIR: root },
    studioAdapter: adapter,
  };
  let host = await createHost(options);
  t.after(async () => {
    await host.close();
    await rm(root, { recursive: true, force: true });
  });
  const act = async (action, body = {}) => host.dispatcher.studio.command({ action, ...body });
  const view = () => host.dispatcher.studio.view();
  const start = async (selected = all, layout = "keys") => {
    let s = await act("new", { settings: { selected, layout } });
    if (s.stage === "Waiting for apps") s = await act("inspect");
    assert.equal(s.stage, "Review creation");
    s = await act("create", { review: s.review });
    if (selected.length) s = await act("attach", { review: s.review, links: s.links });
    assert.equal(s.stage, "Ready");
    return s;
  };
  return {
    act,
    view,
    start,
    events,
    states,
    adapter,
    root,
    host,
    options,
    restart: async () => {
      await host.close();
      host = await createHost(options);
    },
  };
}
for (let m = 0; m < 8; m++)
  test("Studio selection " + m + " creates once and reopens with fresh tokens", async (t) => {
    const { act, view, start, states, events, restart, root, options } = await rig(t);
    assert.equal((await view()).stage, "Idle");
    assert.deepEqual(events, []);
    assert(!(await readdir(root)).includes("songs"));
    await assert.rejects(createHost(options));
    const selected = all.filter((_, i) => m & (1 << i));
    const s = await start(selected, m % 2 ? "keys" : "blank");
    assert.match(s.run.id, /^studio-\d{4}-\d{2}-\d{2}-[a-f0-9]{12}$/);
    assert(!JSON.stringify(s).includes("private"));
    if (selected.includes("lmms")) assert(s.run.outputs.includes(s.run.id + ".mmp"));
    assert.equal(s.apps.length, selected.length);
    assert.equal(s.revision, 2);
    assert.equal(events.length, 2 * selected.length);
    await act("inspect");
    await restart();
    for (const p of selected) states[p].token = "new-token";
    const next = await act("resume");
    assert.equal(next.run.id, s.run.id);
    if (selected.length) assert.equal((await act("attach", { review: next.review, links: next.links })).revision, 2);
    assert.equal(events.length, 2 * selected.length);
  });
test("Wait for every app, forbid duplicate New, automatic skip and one request after restart", async (t) => {
  const { act, states, events, restart, view } = await rig(t);
  states.mpc.status = "denied";
  const settings = { selected: all, automatic: true };
  await act("settings", { settings });
  await restart();
  assert.equal((await view()).auto, true);
  await act("skip");
  await assert.rejects(act("auto"));
  await restart();
  assert.equal((await act("auto")).stage, "Waiting for apps");
  await assert.rejects(act("new", { settings }));
  assert.equal((await act("inspect")).stage, "Waiting for apps");
  assert.equal(events.length, 2);
  states.mpc.status = "idle";
  const ready = await act("inspect");
  assert.equal(ready.stage, "Ready");
  await act("inspect");
  assert.equal(events.length, 5);
});
test("Crash after MPC save recovers verified counterparts without creating again", async (t) => {
  const { adapter, act, restart, view, events } = await rig(t);
  const create = adapter.create;
  adapter.create = async (p, r) => {
    await create(p, r);
    if (p === "mpc") throw Error("Lost response");
  };
  await act("new", { settings: { selected: all } });
  const s = await act("inspect");
  await assert.rejects(act("create", { review: s.review }), /Lost response/);
  await restart();
  assert.equal((await view()).stage, "Recovering");
  const ready = await act("retry");
  assert.equal(ready.stage, "Review links");
  assert.equal(ready.run.request, s.run.request);
  assert.equal(events.length, 6);
});
for (const p of all)
  test(
    "Edits from " + p + " propagate once to both destinations, preserve conflicts and reject stale tokens",
    async (t) => {
      const { act, states, events, start, view } = await rig(t);
      await start();
      states[p].values.tempo = 110;
      const s = await act("inspect");
      assert.equal(s.changes.length, 1);
      const applied = await act("resolve", { review: s.review, fields: ["tempo"] });
      assert.equal(applied.revision, 3);
      assert.deepEqual(applied.changes, []);
      assert.equal(events.filter((x) => x.startsWith("change")).length, 2);
      assert.ok(all.every((p) => states[p].values.tempo === 110));
      await act("edit", { review: applied.review, field: "tempo", value: 115 });
      states.mpc.values.tempo = 132;
      states.garageband.values.tempo = 156;
      const diff = await act("inspect");
      assert.equal(diff.changes[0].winner, 115);
      assert.equal(diff.changes[0].conflict, true);
      const result = await act("resolve", { review: diff.review, fields: ["tempo"] });
      const restored = await act("alternative", {
        review: result.review,
        revision: result.revision,
        field: "tempo",
        source: "mpc",
      });
      assert.equal(restored.values.tempo, 132);
      states.lmms.token = "wrong";
      await assert.rejects(act("inspect"));
      assert.equal((await view()).stage, "Recovering");
    },
  );

test("Owner-only HTTP entry, unknown calls and nested commands fail closed", async (t) => {
  const { host, events } = await rig(t);
  const server = await serveLocal(host.dispatcher);
  try {
    for (const [token, body, code] of [
      [server.mcpToken, null, 403],
      [server.mcpToken, { action: "new" }, 403],
      [server.ownerToken, null, 200],
      [server.ownerToken, { action: "settings", settings: { selected: ["mpc", "mpc"] } }, 400],
      [server.ownerToken, { action: "new", settings: {}, tool: "gb_launch" }, 400],
    ]) {
      const r = await fetch(server.url + "/v1/studio", {
        method: body ? "POST" : "GET",
        headers: { authorization: "Bearer " + token, "content-type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      assert.equal(r.status, code);
    }
    assert.equal(events.length, 0);
  } finally {
    await server.close();
  }
});
test("Legacy bindings retain clips, mix, renders and hashes. Reject future or malformed data", () => {
  const sha = digest("print");
  const fixture = {
    version: 1,
    pair: { garageband: { name: "song", path: "/song.band" }, lmms: { name: "song", project_token: "token" } },
    links: [
      {
        partId: "kit",
        gbTrack: 1,
        lmmsTrack: 0,
        clip: 0,
        player: "garageband",
        gbName: "Kit",
        lmmsName: "Kit",
        trackId: 44,
        clipId: 31,
        clipStart: 10,
        songHash: sha,
        lmmsHash: sha,
        renderHash: sha,
        printHash: sha,
        mix: { gbVolume: 21, gbPan: 6, lmmsVolume: 2, lmmsPan: 10 },
      },
    ],
  };
  const old = decodeBinding(fixture);
  assert.deepEqual(old.source.links, fixture.links);
  assert.equal(old.links[0].tracks.lmms.clip, "31");
  assert.equal(decodeBinding(fixture, true), null);
  assert.equal(decodeBinding(undefined), null);
  assert.throws(() => decodeBinding({ ...fixture, version: 3 }));
  assert.throws(() => decodeBinding({ ...fixture, pair: null }));
  assert.throws(() => link2.parse({ version: 2, links: [], peers: {} }));
  assert.equal(defaults.parse({}).automatic, false);
});
test("Cancel while a peer is delayed fences late responses and leaves apps untouched", async (t) => {
  const { act, adapter, events, view } = await rig(t);
  const original = adapter.inspect;
  let release, ready;
  const started = new Promise((r) => {
    ready = r;
  });
  adapter.inspect = async (p) => {
    await new Promise((r) => {
      release = r;
      ready();
    });
    return original(p);
  };
  const creating = act("new", { settings: { selected: all } });
  await started;
  await assert.rejects(act("new", { settings: { selected: all } }));
  const cancelled = act("cancel");
  release();
  await assert.rejects(creating);
  await cancelled;
  assert.deepEqual(events, []);
  assert.equal((await view()).stage, "Closed");
});
test("Edition and activation require product-scoped readback", async () => {
  const { mpcEdition, beatsActivation } = await import("../packages/akai-mcp/dist/snoop/software.js");
  const label = (value) => ({ role: "AXStaticText", value });
  const active = label("MPC 3 Beats — Activation status: Active");
  assert.equal(mpcEdition([active]), "beats");
  assert.equal(beatsActivation([active]), "active");
  assert.equal(beatsActivation([label("Other product: Activated")]), "unknown");
  assert.equal(beatsActivation([active, label("MPC 3 Beats: Expired")]), "unknown");
  assert.equal(mpcEdition([active, label("MPC 3 Desktop")]), "unknown");
});
test("MPC activation must be observed and expires on relaunch or an explicit negative status", async (t) => {
  const { Native } = await import("../packages/host/dist/studio/native.js");
  const root = await realpath(await mkdtemp(join(tmpdir(), "snoop-mpc-status-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  let facts = {
    installed: true,
    running: true,
    version: "3.7",
    bundleId: "com.akai.mpc",
    edition: "beats",
    activation: "unknown",
    instance: { pid: 24, launchedAt: 100 },
  };
  const peer = new Native(
    async (name) => {
      assert.equal(name, "mpc3_detect_edition");
      return { ...facts };
    },
    { akai: root },
    join(root, "socket"),
    join(root, "bridge"),
  );
  const check = () => peer.preflight("mpc", { id: "studio-test", settings: defaults.parse({}) });
  assert.equal((await peer.inspect("mpc")).status, "unknown");
  await assert.rejects(check(), /activation/);
  facts.activation = "active";
  await check();
  facts.activation = "unknown";
  await check();
  facts.activationConflict = true;
  await assert.rejects(check(), /activation/);
  facts.activationConflict = false;
  facts.activation = "active";
  await check();
  facts.activation = "unknown";
  facts.instance = { ...facts.instance, launchedAt: 110 };
  await assert.rejects(check(), /activation/);
  facts.activation = "active";
  await check();
  facts.activation = "inactive";
  assert.equal((await peer.inspect("mpc")).status, "denied");
  facts.activation = "unknown";
  await assert.rejects(check(), /activation/);
});
test("Physical MPK aliases identify music, control, DIN and virtual ports in both directions", () => {
  const endpoint = { device: "Akai", model: "MPK mini IV", deviceBacked: true, online: true, deviceId: -13 };
  const inputs = ["MIDI Port", "DAW Control", "DIN MIDI Port", "Plugin MIDI Port", "Snoop loop"].map((alias, i) => ({
    ...endpoint,
    name: "USB Endpoint",
    endpointName: alias,
    id: i + 1,
    entityId: 10 + i,
  }));
  const [music, control, din, plugin, out] = inventory(inputs, [
    { ...endpoint, name: "MPK mini IV MIDI Port", id: -5, entityId: 28 },
  ]);
  assert.deepEqual(
    [music.role, control.role, din.role, plugin.role, out.role],
    ["music", "daw", "din", "plugin", "music"],
  );
  assert.deepEqual([music.direction, music.id, out.direction, out.id, out.entityId], ["input", 1, "output", -5, 28]);
});
test("Stop releases owned voices on every switch, retains input and rejects feedback", () => {
  const config = { source: 7, device: 11, channels: [0], part: "keys", isolated: true, control: 9, nativeOff: true };
  const links = { links: [{ part: "keys", player: "garageband", tracks: { garageband: {}, lmms: {}, mpc: {} } }] };
  const ports = inventory(
    ["Keys", "Control", "DAW", "DIN", "Snoop virtual"].map((name, i) => ({
      name: "MPK mini IV " + name,
      deviceId: 11,
      id: [7, 9, 12, 13, 14][i],
      deviceBacked: true,
      online: true,
      device: "MPK mini IV",
    })),
  );
  assert.deepEqual(
    ports.map((x) => x.role),
    ["music", "control", "daw", "din"],
  );
  const raw = [],
    out = [],
    buttons = [],
    read = [];
  const router = new Router(() => ({
    inputs: () => ports.map((p) => p.name),
    openInput: (name, cb) => {
      read.push(cb);
      return { close() {} };
    },
    openVirtualOutput: (name) => ({ send: (d) => out.push([name, d]), close() {} }),
  }));
  for (const lock of all) {
    router.connect(
      routeInput.parse({ ...config, lock }),
      links,
      ports,
      (_, m) => raw.push(m),
      (a) => buttons.push(a),
    );
    const input = read.at(-2),
      button = read.at(-1);
    for (const event of [
      [144, 36, 100],
      [144, 61, 110],
      [208, 12],
      [160, 36, 22],
      [176, 74, 53],
      [176, 64, 127],
      [224, 20, 10],
      [128, 36, 0],
      [145, 60, 90],
    ])
      input(event);
    for (const b of [[250], [250], [240, 127, 0, 6, 6, 247], [252]]) button(b);
  }
  router.stop();
  read[0]([144, 60, 127]);
  for (const p of all) {
    const data = out.filter((a) => a[0] === "Snoop " + p).map((a) => a[1]);
    assert.deepEqual(data.slice(-4), [
      [176, 64, 0],
      [128, 61, 0],
      [224, 0, 64],
      [176, 123, 0],
    ]);
    assert.equal(data.length, 12);
  }
  assert.equal(raw.length, 24);
  assert.deepEqual(buttons, ["play", "stop", "play", "stop", "play", "stop"]);
  assert.throws(() => router.connect(config, links, ports.concat(ports)));
});
test("Quantization, nonoverlapping edits, ambiguous duplicates, held notes and deletion conflicts", () => {
  const a = { pitch: 60, velocity: 90, duration: 160, tick: 0 },
    b = { ...a, tick: 160 };
  assert.deepEqual(translate(translate([a, b], 480, 48), 48, 480), [a, b]);
  assert.throws(() => translate([{ ...a, duration: 1 }], 960, 48));
  assert.deepEqual(mergeNotes([], [a], [[b]]), [a, b]);
  assert.equal(mergeNotes([], [a, a], [[b]]), null);
  assert.equal(mergeNotes([a], [], [[{ ...a, velocity: 10 }]]), null);
  assert.equal(mergeNotes([], [{ ...a, duration: 500 }], [[b]]), null);
  assert.equal(mergeNotes([a, b], [{ ...a, duration: 200 }, b], [[a, b, { ...a, pitch: 65 }]]), null);
  const diff = changes({ tempo: 110 }, { tempo: 110 }, [
    { peer: "mpc", values: { tempo: 100 } },
    { peer: "lmms", values: { tempo: 120 } },
  ]);
  assert.equal(diff[0].winner, 110);
  assert.ok(diff[0].conflict);
});
test("Transport requires three drift intervals outside uncertainty, aborts Play and surfaces lost Stop", async () => {
  const apps = all.map((peer, i) => ({
    peer,
    clock: { at: i * 110, width: 25 },
    playing: false,
    solo: false,
    recording: false,
    cycle: false,
  }));
  const h = intervals(apps);
  assert(!sustained([h, h]));
  assert(sustained([h, h, h]));
  assert(!sustained([h.slice(0, 1), h, h]));
  const actions = [];
  await assert.rejects(
    conduct(
      apps,
      "play",
      1,
      async (p, a) => {
        actions.push(a + p.peer);
        if ((p.peer === "lmms" && a === "play") || (p.peer === "mpc" && a === "stop")) throw Error("Lost");
      },
      () => true,
    ),
    /native Stop immediately in mpc/,
  );
  assert(!actions.includes("plaympc"));
  assert.deepEqual(
    actions.slice(-3),
    all.map((x) => "stop" + x),
  );
});
test("Independent PCM lanes preserve frame offsets without drift or truncated buffers", () => {
  const pcm = Buffer.alloc(4000);
  pcm.writeInt16LE(16384, 4 * 310);
  const output = new Float32Array(48000 * 2);
  place(output, pcm, 237, 1);
  place(output, pcm, 28701, 1);
  assert.equal(output[547 * 2], 0.5);
  assert.equal(output[29011 * 2], 0.5);
  assert.throws(() => place(output, pcm, 48000, 1));
});

test("Failed fan-out holds the stale destination for review across a host restart", async (t) => {
  const { start, act, states, adapter, restart, events } = await rig(t);
  await start();
  states.garageband.values.tempo = 120;
  const change = await act("inspect");
  const send = adapter.change;
  adapter.change = async (p, path, v) => {
    if (p.peer === "mpc") throw Error("MPC disconnected");
    return send(p, path, v);
  };
  await assert.rejects(act("resolve", { review: change.review, fields: ["tempo"] }), /MPC disconnected/);
  assert.equal(states.lmms.values.tempo, 120);
  assert.equal(states.mpc.values.tempo, 96);
  adapter.change = send;
  await restart();
  const retry = await act("retry");
  const s = await act("attach", { links: retry.links, review: retry.review });
  assert.equal(s.changes[0].winner, 120);
  assert(s.changes[0].conflict);
  const final = await act("resolve", { review: s.review, fields: ["tempo"] });
  assert.deepEqual(final.changes, []);
  assert.equal(states.mpc.values.tempo, 120);
  assert.equal(events.filter((x) => x === "change lmms").length, 1);
});
test("Saved one-field rule is bounded and changed project identity freezes all writes", async (t) => {
  const { start, act, states } = await rig(t);
  let s = await start();
  s = await act("rule", { review: s.review, fields: ["keys/volume"], limit: 1 });
  states.lmms.values["1/volume"] = 0.4;
  s = await act("inspect");
  assert.equal(s.rule.left, 0);
  assert.equal(states.mpc.values["1/volume"], 0.4);
  states.lmms.values["1/volume"] = 0.7;
  s = await act("inspect");
  assert.equal(s.changes.length, 1);
  states.mpc.document.identity = digest("unrelated");
  await assert.rejects(act("resolve", { review: s.review, fields: ["keys/volume"] }));
  assert.equal(states.mpc.values["1/volume"], 0.4);
});
test("MIDI capture stores only explicitly armed events with interruptions and a recoverable prefix", async () => {
  const { Capture } = await import("../packages/host/dist/studio/capture.js");
  const data = new Map(),
    journal = { save: async (k, v) => data.set(k, structuredClone(v)), read: async (k) => data.get(k) };
  const c = new Capture(journal),
    r = { source: 1, part: "keys" };
  c.tap(r, [144, 60, 1]);
  assert.equal(data.size, 0);
  await c.arm("song", 2, r);
  for (let i = 0; i < 130; i++) c.tap(r, [144, 60, 127]);
  c.tap(r, undefined, "interrupted");
  c.tap({ ...r, part: "drums" }, [128, 60, 0]);
  await c.finish();
  const saved = await new Capture(journal).recover("song");
  assert.equal(saved.head.closed, false);
  assert.equal(saved.head.incomplete, "interrupted");
  assert.equal(saved.events.length, 133);
  assert.equal(saved.events[131].marker, "interrupted");
  assert.equal(saved.events[132].route.part, "drums");
  assert.equal(c.armed, false);
  data.get("take-" + saved.head.id + "-0").events[1].bytes[0] = 1;
  await assert.rejects(c.recover("song"), /missing|integrity/);
});
test("Snoop-only use, rollback, stale app responses, changed selection and blank playback", async (t) => {
  const { start, act, states, view } = await rig(t);
  const v = await start(["garageband"], "blank");
  await assert.rejects(act("transport", { review: v.review, command: "play", bar: 1, isolated: true }));
  await act("cancel");
  states.garageband.observed = 0;
  await assert.rejects(act("open", { song: v.run.id, selected: ["garageband"] }), /Stale/);
  assert.equal((await view()).stage, "Recovering");
  await act("cancel");
  const check = await act("open", { song: v.run.id, selected: [] });
  assert.equal(check.stage, "Review links");
  const ready = await act("attach", { links: [], review: check.review, replace: true });
  assert.equal(ready.apps.length, 0);
  await act("restore", { review: ready.review, revision: 1 });
  assert.equal((await view()).songs[0].revision, 4);
});

test("Real LMMS workspace writer provisions reserved blank, keys and drum MMPs before private live Open", async (t) => {
  const { existsSync } = await import("node:fs");
  if (!existsSync("/Applications/LMMS.app/Contents/MacOS/lmms"))
    return t.skip("Requires LMMS on macOS for MMP verification");
  const { Native } = await import("../packages/host/dist/studio/native.js");
  const { appPort } = await import("../packages/host/dist/apps.js");
  const { readFile } = await import("node:fs/promises");
  const dir = await realpath(await mkdtemp(join(tmpdir(), "snoop-mmp-")));
  const port = await appPort("lmms", { LMMS_WORKSPACE: dir, HOME: dir, PATH: process.env.PATH });
  t.after(async () => {
    await port.close();
    await rm(dir, { recursive: true, force: true });
  });
  const adapter = new Native(
    async (name, args) => {
      if (name === "lmms_live_inspect")
        return {
          name: "",
          project_token: "fixture",
          modified: false,
          playing: false,
          paused: false,
          tempo: 96,
          numerator: 4,
          denominator: 4,
          position: 0,
          ticks_per_bar: 192,
          tracks: [],
        };
      assert(["lmms_create_project", "lmms_add_instrument_track", "lmms_inspect_project"].includes(name));
      const tool = port.tools.find((x) => x.name === name);
      return tool.run(args);
    },
    { lmms: dir },
    join(dir, "test.sock"),
    dir,
  );
  adapter.inspect = async () => ({ peer: "lmms", status: "idle" });
  const opened = [];
  adapter.bridge = async (cmd, { file, project_token }) => {
    assert.equal(cmd, "studio_open");
    assert.equal(project_token, "fixture");
    opened.push(file);
  };
  for (const layout of ["blank", "keys", "beat"]) {
    const id = "studio-" + layout,
      settings = defaults.parse({ layout });
    const plan = { id, title: "Untitled", settings };
    await adapter.preflight("lmms", plan);
    await adapter.create("lmms", plan);
    const data = await readFile(join(dir, id + ".mmp"), "utf8");
    assert(data.includes("<lmms-project"));
    if (layout !== "blank") assert(data.includes(layout === "keys" ? "Keys" : "Drums"));
    await assert.rejects(adapter.preflight("lmms", plan), /already exists/);
  }
  assert.equal(opened.length, 3);
});
test("Digital cursor verifies asymmetric stereo impulses at three buffer sizes if built", async (t) => {
  const { existsSync } = await import("node:fs");
  const { execFileSync } = await import("node:child_process");
  const binary = "packages/ax/bin/studio-clock";
  if (process.platform !== "darwin" || !existsSync(binary)) return t.skip("Build the macOS audio helper first");
  assert.match(execFileSync(binary, ["--probe"], { encoding: "utf8" }), /zero skew/);
});

test("Library readback binds to one player, audition and locked alternative", async (t) => {
  const { start, act, adapter } = await rig(t);
  let path = "Keys/Old";
  adapter.monitor = async () => {};
  adapter.patch = async (_i, _t, next) => (path = next ?? path);
  adapter.audition = async () => 0.025;
  let s = await start();
  const run = async (operation, extra = {}) =>
    (s = await act("sound", { review: s.review, sound: { part: "keys", operation, confirm: true, ...extra } }));
  await run("prefer", { candidate: { app: "garageband", kind: "library", preset: "Keys/New" }, locked: true });
  assert.equal(s.instruments[0].record.verified, false);
  await run("load");
  assert.equal(s.instruments[0].record.observed.preset, path);
  await run("measure");
  assert.equal(s.instruments[0].record.result, "audible");
  await run("accept");
  assert.equal(s.instruments[0].record.result, "accepted");
  await assert.rejects(run("prefer", { candidate: { app: "mpc", kind: "native", preset: "Keys/New" } }), /Unlock/);
});
test("A mismatched drum map cannot substitute an MPC kit", async (t) => {
  const { start, act } = await rig(t);
  const s = await start(all, "beat");
  await assert.rejects(
    act("sound", {
      review: s.review,
      sound: {
        part: "drums",
        operation: "prefer",
        map: ["36 kick"],
        candidate: { app: "mpc", kind: "native", preset: "Kit", pads: ["36 snare"] },
      },
    }),
    /pad assignments/,
  );
});
test("Owner workflow verifies its dependency graph, pauses, resumes from receipts and expires a rule", async (t) => {
  const { start, act, view } = await rig(t);
  let v = await start(all, "beat");
  const flow = async (mode, x = {}) => (v = await act("workflow", { review: v.review, flow: { mode, ...x } }));
  const velocity = { op: "velocity", value: 80, part: "drums", id: "velocity", optional: false, after: [] };
  const draft = (steps) => flow("draft", { intent: "Even drums", manual: { steps } });
  await draft([
    { id: "wait", op: "wait", app: "mpc", optional: false, after: [] },
    { ...velocity, after: ["wait"] },
    { op: "tempo", id: "tempo", value: 120, optional: true, after: ["velocity"] },
  ]);
  const { approval } = v.workflow.active;
  await flow("remove", { id: "tempo", approval });
  assert.notEqual(v.workflow.active.approval, approval);
  await flow("approve", { approval: v.workflow.active.approval });
  assert.equal(v.workflow.active.status, "waiting for peer");
  await flow("continue", { approval: v.workflow.active.approval });
  assert.equal(v.workflow.active.status, "complete");
  assert.equal(v.workflow.active.receipts.length, 2);
  assert.equal(v.values["drums/notes"][0].velocity, 80);
  assert.equal((await view()).recovery.last.at(-1).point, "complete");
});
test("A saved velocity rule is limited to a named part and use count", async (t) => {
  const { start, act } = await rig(t);
  let v = await start(all, "beat");
  const run = async (flow) => (v = await act("workflow", { review: v.review, flow }));
  await run({ mode: "rule", rule: { name: "quiet drums", min: 40, max: 70, minutes: 2, uses: 1, part: "drums" } });
  await run({
    mode: "draft",
    intent: "velocity",
    manual: { steps: [{ op: "velocity", value: 50, part: "drums", id: "quiet", optional: false, after: [] }] },
  });
  assert.equal(v.workflow.rule.uses, 0);
  assert.equal(v.workflow.active.status, "complete");
});
test("Mastering cannot get a standing policy", async (t) => {
  const { host } = await rig(t);
  await assert.rejects(
    host.dispatcher.grant({ tool: "snoop_master", resources: ["song"], expiresAt: Date.now() + 60000, maxActions: 1 }),
    /resource-scoped/,
  );
});

const { wave, readRevision, tickToSeconds } = await import("@snoop/song");
const { available, verifyReturns } = await import("../packages/host/dist/studio/returns.js");
const { readStudio } = await import("../packages/host/dist/studio/repository.js");
const { unifiedPlan } = await import("../packages/host/dist/master.js");
const { writeFile } = await import("node:fs/promises");
test("return after volume edit", async (t) => {
  const { act, start, states, root } = await rig(t);
  let v = await start(["garageband", "lmms", "mpc"], "beat");
  const lib = join(root, "songs");
  const b = await readRevision(lib, v.run.id, v.revision);
  const bytes = wave(Buffer.alloc(4 * Math.ceil(48000 * tickToSeconds(b.song, b.song.lengthTicks)), 3));
  const list = () => available(lib, v.run.id);
  const { dir } = await list();
  for (const f of ["stem.wav", "ref.wav", "mix.wav"]) await writeFile(join(dir, f), bytes);
  v = await act("scanReturns", { review: v.review });
  v = await act("collectReturns", {
    review: v.review,
    selection: {
      rows: [{ state: "include", app: "lmms", part: "drums", file: "stem.wav", startFrames: 0, latency: 0 }],
      references: { lmms: "ref.wav" },
      mix: "mix.wav",
      inventory: (await list()).inventory,
      confirm: true,
    },
  });
  const before = await readRevision(lib, v.run.id, v.revision);
  const a = await readStudio(before);
  assert.ok(unifiedPlan(before, a).review);
  states.lmms.values["1/volume"] = 0.25;
  v = await act("inspect");
  v = await act("resolve", { review: v.review, fields: ["drums/volume"] });
  const after = await readRevision(lib, v.run.id, v.revision),
    l = await readStudio(after);
  assert.equal(l.base["drums/volume"], 0.25);
  assert.throws(() => unifiedPlan(after, l), "Old audio should require a fresh print");
  assert.throws(() => verifyReturns(after.song, l));
  const { collect } = await import("../packages/host/dist/studio/returns.js");
  const repeat = async () =>
    collect(lib, after, l, {
      rows: [{ state: "include", app: "lmms", part: "drums", file: "stem.wav", startFrames: 0, latency: 0 }],
      references: { lmms: "ref.wav" },
      mix: "mix.wav",
      inventory: (await list()).inventory,
      confirm: true,
    });
  await assert.rejects(repeat(), /invalidated/);
  const fresh = wave(Buffer.alloc(bytes.length - 44, 2));
  for (const name of ["stem.wav", "ref.wav", "mix.wav"]) await writeFile(join(dir, name), fresh);
  const accepted = await repeat();
  assert.ok(verifyReturns(accepted.song, accepted.links).rows.length);
});
test("reuse a saved rule", async (t) => {
  const { act, start, restart } = await rig(t);
  let v = await start(["garageband", "lmms", "mpc"], "beat");
  v = await act("workflow", {
    review: v.review,
    flow: { mode: "rule", rule: { name: "quiet drums", min: 40, max: 70, minutes: 2, uses: 5, part: "drums" } },
  });
  assert.ok(v.workflow.rule);
  await restart();
  v = await act("resume");
  v = await act("attach", { review: v.review, links: v.links });
  assert.ok(v.workflow.rule, "Unexpired rule should be available for review after an owner reconnects");
  await act("workflow", { review: v.review, flow: { mode: "revoke" } });
  await restart();
  v = await act("resume");
  v = await act("attach", { review: v.review, links: v.links });
  assert.equal(v.workflow.rule, undefined);
});
for (const testCase of ["held note switch", "expression on separate channel"])
  test(testCase, async () => {
    const { newSong, defaults } = await import("../packages/host/dist/studio/model.js");
    const { materialize } = await import("../packages/host/dist/studio/takes.js");
    const song = newSong(defaults.parse({ layout: "beat", bpm: 120 }), "example", "Fixture");
    song.parts.push(...newSong(defaults.parse({ layout: "keys", bpm: 120 }), "example", "Fixture").parts);
    const t = {
      head: { song: song.id, id: crypto.randomUUID(), closed: true, elapsed: 2e6 },
      events: [
        { route: { part: "drums" }, us: 0, bytes: [144, 60, 82] },
        { route: { part: "drums" }, us: 200000, bytes: [177, 1, 45] },
        { route: { part: "drums" }, us: 201000, bytes: [225, 2, 67] },
        { route: { part: "drums" }, us: 500000, marker: "switch route" },
        { route: { part: "keys" }, us: 600000, bytes: [144, 60, 90] },
        { route: { part: "keys" }, us: 1000000, bytes: [128, 60, 0] },
      ],
    };
    const m = materialize(song, t);
    if (testCase === "held note switch")
      assert.equal(
        m.song.parts.find((p) => p.name.startsWith("Take") && p.notes[0]?.velocity === 90).notes[0].duration,
        384,
      );
    else
      assert.ok(
        m.song.parts
          .slice(song.parts.length)
          .some(
            (p) =>
              p.channel === 1 &&
              p.expression.some((x) => x.controller === 1 && x.value === 45) &&
              p.expression.some((x) => x.type === "bend" && x.value === 386),
          ),
        "CC-only channel must survive publication",
      );
  });

for (const trigger of ["stop", "cancel", "explicit revoke", "restart"]) {
  test("future authorization after " + trigger, async (t) => {
    const { act, start, restart } = await rig(t);
    let v = await start(["garageband", "lmms", "mpc"], "beat");
    const flow = async (flow) => (v = await act("workflow", { review: v.review, flow }));
    await flow({ mode: "rule", rule: { name: "quiet drums", min: 40, max: 70, minutes: 2, uses: 2, part: "drums" } });
    if (trigger === "explicit revoke") {
      await flow({ mode: "revoke" });
      await restart();
    } else if (trigger === "restart") await restart();
    else v = await act(trigger);
    if (trigger !== "stop") {
      v = await act("resume");
      v = await act("attach", { review: v.review, links: v.links });
    }

    await flow({
      mode: "draft",
      intent: "quiet",
      manual: { steps: [{ id: "one", op: "velocity", part: "drums", value: 55, after: [], optional: false }] },
    });
    if (trigger === "restart") assert.equal(v.workflow.active.status, "complete");
    else assert.equal(v.workflow.active.status, "waiting for user");
  });
}
const { materialize } = await import("../packages/host/dist/studio/takes.js");
const { newSong } = await import("../packages/host/dist/studio/model.js");
const { midiToSong } = await import("@snoop/midi");
test("mixer rule persists after orderly disconnect and never exceeds limit", async (t) => {
  const { start, restart, act, states } = await rig(t);
  let v = await start();
  v = await act("rule", { review: v.review, fields: ["keys/volume"], limit: 1 });
  await restart();
  v = await act("resume");
  v = await act("attach", { review: v.review, links: v.links });
  states.lmms.values["1/volume"] = 0.4;
  v = await act("inspect");
  assert.equal(states.mpc.values["1/volume"], 0.4);
  assert.equal(v.rule.left, 0);
  states.lmms.values["1/volume"] = 0.7;
  v = await act("inspect");
  assert.equal(states.mpc.values["1/volume"], 0.4);
});
test("switch closes old note, bend, sustain and isolates destination", async () => {
  const song = newSong(defaults.parse({ layout: "keys", bpm: 120 }), "fixture", "Test");
  const events = [
    [0, [144, 50, 95]],
    [10000, [176, 64, 127]],
    [50000, [224, 64, 69]],
    [500000, null],
    [600000, [144, 50, 100]],
    [1000000, [128, 50, 0]],
  ].map(([us, bytes], i) => ({
    seq: i,
    route: { device: 1, source: 2, part: "keys", lock: i <= 3 ? "garageband" : "lmms" },
    us,
    ...(bytes ? { bytes } : { marker: "switch route" }),
  }));
  const m = materialize(song, {
    head: { id: crypto.randomUUID(), song: song.id, elapsed: 2000000, closed: true },
    events,
  });
  const x = m.song.parts.at(-1);
  assert.deepEqual(
    x.notes.map((n) => n.duration),
    [480, 384],
  );
  assert.deepEqual(
    x.expression.slice(-2).map((y) => [y.type, y.tick, y.value]),
    [
      ["cc", 480, 0],
      ["bend", 480, 0],
    ],
  );
  assert.deepEqual(JSON.parse(m.files[0].data).events, events);
});
test("controller only capture, no note, 16 channels, both MIDI files", async () => {
  const song = newSong(defaults.parse({ layout: "keys", bpm: 120 }), "fixture", "Test");
  const events = Array.from({ length: 16 }, (_, i) => [
    [176 + i, 64, 127],
    [224 + i, 0, 0],
    [176 + i, 64, 0],
    [224 + i, 127, 127],
  ])
    .flat()
    .map((bytes, seq) => ({ bytes, seq, us: seq * 1000, route: { device: 1, source: 2, part: "keys" } }));
  const x = materialize(song, {
    head: { id: crypto.randomUUID(), song: song.id, elapsed: 2000000, closed: true },
    events,
  });
  for (const file of x.files.slice(1)) {
    const parsed = midiToSong(file.data, { id: "test" });
    assert.equal(parsed.parts.length, 16);
    for (const p of parsed.parts) {
      assert.equal(p.expression.length, 4);
      assert.equal(p.expression[1].value, -8192);
      assert.equal(p.expression[3].value, 8191);
    }
  }
});
test("bounded mixer rule queues latest while playing, then applies once", async (t) => {
  const { start, act, states } = await rig(t);
  let v = await start();
  v = await act("rule", { review: v.review, fields: ["keys/volume"], limit: 1 });
  states.lmms.playing = true;
  states.lmms.values["1/volume"] = 0.4;
  v = await act("inspect");
  assert.equal(states.mpc.values["1/volume"], 0.5);
  states.lmms.values["1/volume"] = 0.35;
  states.lmms.playing = false;
  v = await act("inspect");
  assert.equal(states.mpc.values["1/volume"], 0.35);
  assert.equal(v.rule.left, 0);
});
test("An earlier revision opens by explicit copy with no native replacement", async (t) => {
  const { act, start, events } = await rig(t);
  let v = await start(["lmms"], "beat");
  const current = v.revision;
  assert.ok(current > 1);
  const id = v.run.id;
  v = await act("cancel");
  assert.ok(v.songs.find((x) => x.id === id).revisions.includes(1));
  v = await act("open", { song: id, selected: [], revision: current, copyFrom: 1 });
  assert.equal(v.stage, "Ready");
  assert.ok(v.revision > current);
  assert.equal(events.filter((x) => x.startsWith("create")).length, 1);
});
test("Creation reservations cannot be reused by a different request", async (t) => {
  const { root } = await rig(t);
  const { Library } = await import("../packages/host/dist/studio/repository.js");
  const lib = new Library(root, {});
  await lib.reserve("song", "one", { name: "one" });
  await lib.reserve("song", "one", { name: "one" });
  await assert.rejects(lib.reserve("song", "two", { name: "one" }), /reserved/);
  await assert.rejects(lib.reserve("song", "one", { name: "replaced" }), /reserved/);
});
test("Duplicate names require assignment and matching notes can suggest a renamed part", async () => {
  const { proposed, newSong } = await import("../packages/host/dist/studio/model.js");
  const song = newSong(defaults.parse({ layout: "beat" }), "fixture", "Fixture");
  const doc = {
    identity: "a".repeat(64),
    name: "session",
    tracks: [
      { id: "1", name: "Drums" },
      { id: "2", name: "Drums" },
    ],
  };
  assert.deepEqual(proposed(song, { lmms: doc }), []);
  doc.tracks[1].name = "Percussion";
  const found = proposed(song, { lmms: doc }, [
    { peer: "lmms", document: doc, values: { "2/notes": song.parts[0].notes } },
  ]);
  assert.equal(found[0].tracks.lmms.id, "2");
});

test("Sound discovery omits duplicate patches, prefers exact names, and cannot redirect explicit units", async (t) => {
  const { Native } = await import("../packages/host/dist/studio/native.js");
  const { start, act, adapter } = await rig(t);
  const n = new Native(async (tool) => {
    const items =
      tool === "gb_sound_palette"
        ? ["A Piano Pad", "Piano", "Piano Hall", "Piano Hall"].map((name) => ({
            name,
            path: "/Users/owner/private.patch",
          }))
        : [{ name: "Piano" }];
    return { items, total: items.length };
  });
  adapter.sounds = (q) => n.sounds(q);
  const v = await start();
  const found = await act("soundSearch", { review: v.review, part: "keys", query: "Piano" });
  assert.equal(found.catalogue.candidates.length, 3);
  assert.equal(found.catalogue.candidates[0].preset, "Piano");
  assert.ok(found.catalogue.incomplete);
  assert.ok(!JSON.stringify(found.catalogue).includes("/Users/"));
  const unit = found.catalogue.candidates.find((c) => c.kind === "unit");
  const s = await act("sound", { review: found.review, sound: { operation: "prefer", part: "keys", candidate: unit } });
  assert.equal(s.instruments[0].record.choice.kind, "unit");
  assert.equal(s.instruments[0].record.verified, false);
  assert.equal(s.catalogue, undefined);
});

test("A changed native edition invalidates saved automation and pending approval", async (t) => {
  const { start, act, states } = await rig(t);
  let v = await start(all, "beat");
  v = await act("rule", { review: v.review, fields: ["drums/volume"], limit: 2 });
  assert.ok(v.rule);
  const old=v.review;
  states.mpc.edition = "other";
  v = await act("inspect");
  assert.notEqual(old,v.review);
  assert.equal(v.rule, undefined);
});
