import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, writeFile, chmod, rm, symlink, mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { createHost, hostClient, serveLocal } from "@snoop/host";
import { demoSong, wave, verifyRevision } from "@snoop/song";
import { songToMidi } from "@snoop/midi";
import { Client, StdioClientTransport } from "../packages/lmms-mcp/snoop/test-client.mjs";

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), "snoop-host-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
function app(name, risk, run, extra = {}) {
  return {
    provider: "akai",
    toolset: "akai.core",
    name,
    risk,
    description: name,
    inputSchema: { type: "object" },
    validate: async (q) => q,
    run,
    ...extra,
  };
}
async function fixture(t, tools = [], opts = {}) {
  const dir = await folder(t);
  const options = {
    env: { SNOOP_STATE_DIR: dir, SNOOP_SONGS_DIR: dir },
    ports: [{ tools, async close() {} }],
    key: randomBytes(32),
    ...opts,
  };
  const host = await createHost(options);
  t.after(() => host.close());
  return { host, d: host.dispatcher, options, dir };
}
async function done(d, a) {
  for (let i = 0; i < 500 && a.state === "running"; i++) {
    await sleep(10);
    a = await d.status(a.id);
  }
  return a;
}
async function success(d, a) {
  const final = await done(d, a);
  assert.equal(final.state, "succeeded", JSON.stringify(final));
  return final.result;
}
async function create(d, song = demoSong()) {
  const plan = await success(d, await d.submit("snoop_plan", { song }));
  const q = { planId: plan.planId };
  const a = await d.submit("snoop_apply_to_copy", q);
  const copy = await success(d, a);
  assert.equal((await d.submit("snoop_apply_to_copy", q)).id, a.id);
  return { songId: song.id, revision: copy.revision };
}
test("Spiderman binds exact input, rechecks risk and only grants bounded write policies", async (t) => {
  let calls = 0;
  let now = Date.now();
  const { d } = await fixture(
    t,
    [
      app("akai_send", "write", async () => ++calls, { resourceKey: "port" }),
      app("gb_delete", "destructive", async () => ++calls),
      app("preview", "draft", async () => ++calls, { escalate: { when: "overwrite", risk: "destructive" } }),
    ],
    { now: () => now },
  );
  const [a, b] = await Promise.all([1, 2].map(() => d.submit("akai_send", { port: "P" })));
  assert.equal(a.id, b.id);
  assert.equal(a.state, "awaiting_approval");
  assert.equal(calls, 0);
  assert.deepEqual((await d.preview(a.id)).input.params, { port: "P" });
  await assert.rejects(d.approve(a.id, "a".repeat(64)), /digest/);
  assert.equal((await d.approve(a.id, a.inputDigest)).result, 1);
  await assert.rejects(d.approve(a.id, a.inputDigest));
  const policy = { tool: "akai_send", resources: ["P"], maxActions: 1, expiresAt: now + 1000 };
  await assert.rejects(d.grant({ ...policy, tool: "gb_delete" }));
  await assert.rejects(d.grant({ ...policy, resources: [] }));
  await assert.rejects(d.grant({ ...policy, expiresAt: now }));
  const grant = await d.grant(policy);
  assert.equal((await d.submit("akai_send", { port: "P2" })).state, "awaiting_approval");
  const hit = await d.submit("akai_send", { port: "P" });
  assert.equal(hit.policyId, grant.id);
  assert.equal(hit.result, 2);
  const exhausted = await d.submit("akai_send", { port: "P" });
  assert.equal((await d.cancel(exhausted.id)).state, "cancelled");
  await d.grant(policy);
  now += 1001;
  assert.equal((await d.submit("akai_send", { port: "P" })).state, "awaiting_approval");
  const elevated = await d.submit("preview", { overwrite: true });
  assert.equal(elevated.risk, "destructive");
  assert.equal(elevated.state, "awaiting_approval");
  assert.equal((await d.submit("gb_delete")).state, "awaiting_approval");
  assert.equal(calls, 2);
});
test("job tickets release the lease, support status past 120s and never replay uncertainty", async (t) => {
  let now = Date.now(),
    calls = 0;
  const gate = Promise.withResolvers();
  const { d } = await fixture(
    t,
    [
      app("render", "draft", () => gate.promise, { job: true }),
      app("peek", "read", async () => 42),
      app("click", "write", async () => {
        calls++;
        throw new Error("uncertain: UI timeout");
      }),
    ],
    { now: () => now },
  );
  const job = await d.submit("render", {}, "request-render");
  assert.equal(job.id, job.jobId);
  assert.equal(job.state, "running");
  now += 180000;
  assert.equal((await d.submit("peek")).result, 42);
  assert.equal((await d.submit("snoop_status", { id: job.id })).result.state, "running");
  assert.equal((await d.submit("render", {}, "request-render")).id, job.id);
  await assert.rejects(d.submit("render", { x: 1 }, "request-render"), /conflict/);
  gate.resolve({ frames: 10 });
  assert.equal((await success(d, job)).frames, 10);
  const action = await d.submit("click");
  const uncertain = await d.approve(action.id, action.inputDigest);
  assert.equal(uncertain.state, "unknown_outcome");
  assert.equal((await d.submit("click")).id, action.id);
  assert.equal(calls, 1);
});
test("persistence uses exclusive ownership, encrypted expiring content and restart reconciliation", async (t) => {
  let now = Date.now();
  const { dir, options, host, d } = await fixture(
    t,
    [app("read", "read", async (q) => q, { job: true }), app("write", "write", async () => true)],
    { now: () => now },
  );
  await assert.rejects(createHost(options), /already running/);
  const secret = "private-melody-test-17";
  const first = await d.submit("read", { name: secret }, secret);
  const second = await d.submit("read", { name: "incomplete" });
  const pending = await d.submit("write");
  await success(d, first);
  await success(d, second);
  await host.close();
  const file = join(dir, "host.sqlite");
  assert.equal((await stat(file)).mode & 0o077, 0);
  assert.equal((await readFile(file)).includes(secret), false);
  const db = new DatabaseSync(file);
  db.prepare(
    "UPDATE spiderman_records SET payload=json_set(payload,'$.state','running') WHERE kind='job' AND id=?",
  ).run(second.id);
  db.close();
  await assert.rejects(createHost({ ...options, key: randomBytes(32) }));
  const restored = await createHost(options);
  t.after(() => restored.close());
  const again = restored.dispatcher;
  assert.equal((await again.status(pending.id)).state, "cancelled");
  assert.equal((await again.status(second.id)).state, "unknown_outcome");
  assert.equal((await again.status(first.id)).result.name, secret);
  now += 86401000;
  assert.equal((await again.status(first.id)).resultUnavailable, true);
  await assert.rejects(again.preview(first.id));
});
test("plans compare and append, reject tampering, symlinks and uncommitted audio", async (t) => {
  const { d, dir } = await fixture(t);
  const song = demoSong(),
    ref = await create(d, song);
  assert.equal((await d.submit("snoop_inspect_song", ref)).result.song.id, song.id);
  const [one, two] = await Promise.all(
    ["1", "2"].map(
      async (title) => (await d.submit("snoop_plan", { song: { ...song, title }, baseRevision: 1 })).result,
    ),
  );
  const results = await Promise.all(
    [one, two].map(async (p) => done(d, await d.submit("snoop_apply_to_copy", { planId: p.planId }))),
  );
  assert.deepEqual(results.map((r) => r.state).sort(), ["failed", "succeeded"]);
  assert.deepEqual((await d.submit("snoop_list_songs")).result[0].revisions, [1, 2]);
  assert.equal(
    (
      await d.submit("snoop_plan", {
        song: {
          ...song,
          parts: [{ kind: "audio", name: "x", id: "x", file: "audio/x.wav", startTick: 0, sha256: "a".repeat(64) }],
        },
        baseRevision: 2,
      })
    ).state,
    "failed",
  );
  const path = join(dir, song.id, "rev-002", "song.json");
  await chmod(path, 0o600);
  await writeFile(path, JSON.stringify(song));
  const bad = await done(d, await d.submit("snoop_export", { ...ref, revision: 2, format: "midi" }));
  assert.match(bad.message, /integrity/);
  await symlink(dir, join(dir, "alias"));
  assert.equal((await d.submit("snoop_plan", { song: { ...song, id: "alias" } })).state, "failed");
  await assert.rejects(d.submit("snoop_inspect_song", { ...ref, songId: "../song" }));
});
test("approved capture retains both takes, protects a running recording and collects verified committed stems", async (t) => {
  let started = false,
    stopped = 0,
    opened;
  const start = Promise.withResolvers();
  const tools = [
    app("akai_start_recording", "write", async () => {
      started = true;
      start.resolve();
    }),
    app("akai_stop_recording", "write", async () => {
      stopped++;
      return { raw: "take.json", midi: "one.mid", quantized: "two.mid", port: "MPK", overflow: false };
    }),
    app("gb_open_midi_as_new_project", "write", async (q) => {
      opened = q.path;
      return { opened };
    }),
    app("gb_export_stems", "write", async (q) => {
      assert.equal(q.expected.name, "Expected");
      return {
        mix: "mix.wav",
        manifest: "manifest.json",
        restored: true,
        stems: [{ name: "Keys", track: 1, file: "keys.wav" }],
      };
    }),
  ];
  const { d, dir } = await fixture(t, tools);
  const ref = await create(d);
  const akai = join(dir, "akai"),
    gb = join(dir, "garageband");
  await mkdir(akai);
  await mkdir(gb);
  await writeFile(join(akai, "take.json"), "{}");
  for (const f of ["one.mid", "two.mid"]) await writeFile(join(akai, f), songToMidi(demoSong()));
  const proposal = await d.submit("snoop_capture_from_akai", { ...ref, durationSeconds: 0.25, port: "MPK" });
  assert.equal(started, false);
  const job = await d.approve(proposal.id, proposal.inputDigest);
  await start.promise;
  const stop = await d.submit("akai_stop_recording");
  assert.equal((await d.approve(stop.id, stop.inputDigest)).state, "failed");
  const captured = await success(d, job);
  assert.equal(stopped, 1);
  assert.equal(captured.manifest.files.filter((f) => f.path.startsWith("takes/")).length, 3);
  const pcm = Buffer.alloc(19200, 4);
  for (const f of ["mix.wav", "keys.wav"]) await writeFile(join(gb, f), wave(pcm, 4800));
  await writeFile(join(gb, "manifest.json"), "{}");
  const collect = await d.submit("snoop_collect_from_garageband", {
    ...ref,
    revision: 2,
    expected: { name: "Expected", path: null },
  });
  const next = await success(d, await d.approve(collect.id, collect.inputDigest));
  assert.equal(next.check.verified, true);
  assert.equal(next.manifest.parts.at(-1).state, "committed-audio");
  const send = await d.submit("snoop_send_to_garageband", { ...ref, revision: 3 });
  assert.equal(opened, undefined);
  const transfer = await success(d, await d.approve(send.id, send.inputDigest));
  assert.equal(transfer.sequence, opened);
  assert.deepEqual(transfer.omitted, ["gb-3-1"]);
  assert.equal((await verifyRevision(dir, ref.songId, 3)).ok, true);
});

test("HTTP binds IPv4 loopback, separates credentials and reviews the exact proposal", async (t) => {
  const { d } = await fixture(t, [app("fire", "write", async () => 123, { resourceKey: "port" })]);
  await assert.rejects(serveLocal(d, { ownerToken: "short" }));
  const api = await serveLocal(d);
  t.after(() => api.close());
  assert.match(api.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  await assert.rejects(hostClient(api.port, "x".repeat(44)), /provider_auth_expired/);
  const scoped = await hostClient(api.port, api.mcpToken);
  assert.ok(scoped.list().some((tool) => tool.name === "fire"));
  const receipt = await scoped.submit("fire", { port: "A" });
  const path = "/v1/actions/" + receipt.id;
  const req = (path, token, params, headers = {}, method = params ? "POST" : "GET") =>
    fetch(api.url + path, {
      method,
      body: params && JSON.stringify(params),
      headers: { authorization: "Bearer " + token, "content-type": "application/json", ...headers },
    });
  const owner = api.ownerToken;
  assert.equal((await req(path, "invalid")).status, 401);
  assert.equal((await req(path, owner, undefined, { origin: "https://example.net" })).status, 403);
  assert.equal((await req(path + "/approve", api.mcpToken, { inputDigest: receipt.inputDigest })).status, 403);
  assert.equal((await req(path + "/preview", api.mcpToken)).status, 403);
  assert.equal((await req("/v1/policies", api.mcpToken, {})).status, 403);
  assert.equal((await req("/v1/call", owner, { name: "fire", owner: "x" })).status, 400);
  assert.equal((await req("/v1/call", owner, {}, { "content-type": "text/plain" })).status, 415);
  const preview = await (await req(path + "/preview", owner)).json();
  assert.deepEqual(preview.input.params, { port: "A" });
  assert.equal((await req(path + "/approve", owner, { inputDigest: "f".repeat(64) })).status, 400);
  const approved = await (await req(path + "/approve", owner, { inputDigest: preview.inputDigest })).json();
  assert.equal(approved.result, 123);
  const grant = await (
    await req("/v1/policies", owner, { tool: "fire", resources: ["A"], maxActions: 1, expiresAt: Date.now() + 60000 })
  ).json();
  assert.equal((await scoped.submit("fire", { port: "A" })).policyId, grant.id);
  assert.equal((await req("/v1/policies/" + grant.id, owner, undefined, {}, "DELETE")).status, 200);
  assert.deepEqual(await (await req("/v1/policies", owner)).json(), []);
});
async function stdio(t, dir, extra = {}) {
  const client = new Client(undefined, { toolPrefix: "" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(import.meta.dirname, "../packages/snoop-mcp/dist/server.js")],
    env: {
      HOME: process.env.HOME,
      PATH: process.env.PATH,
      SNOOP_SONGS_DIR: dir,
      SNOOP_EPHEMERAL: "1",
      ...extra,
    },
  });
  const seen = [];
  const start = transport.start.bind(transport);
  transport.start = (message, close) =>
    start((msg) => {
      if (msg.method) seen.push(msg.method);
      message(msg);
    }, close);
  t.after(() => client.close());
  await client.connect(transport);
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return { ...JSON.parse(result.content[0].text), isError: !!result.isError };
  };
  return { client, call, seen };
}
test("unified stdio advertises core, sends list changes and enforces schemas and owner gates on both paths", async (t) => {
  const dir = await folder(t);
  const { client, call, seen } = await stdio(t, dir);
  const tools = async () => (await client.listTools()).tools;
  const core = await tools();
  assert.equal(client.capabilities.tools.listChanged, true);
  assert.equal(
    core.every((x) => /^(snoop|akai|gb|mpcbeats|lmms)_/.test(x.name)),
    true,
  );
  assert.equal(
    core.some((x) => /approve|policy|grant/.test(x.name)),
    false,
  );
  for (const name of ["snoop_plan", "snoop_master_review", "snoop_master"]) {
    assert.ok(core.some((x) => x.name === name), "Missing core operation " + name);
  }
  assert.ok(!core.some((x) => x.name === "akai_send_note"));
  assert.deepEqual((await call("snoop_capabilities")).result.providers, {
    song: 46,
    garageband: 97,
    akai: 64,
    lmms: 175,
  });
  assert.equal((await call("snoop_search_tools", { query: "gb_search_freesound" })).total, 0);
  assert.equal((await call("snoop_enable_toolset", { toolset: "gb.network" })).isError, true);
  for (const name of ["gb_search_freesound", "snoop_approve", "snoop_call_tool"]) {
    assert.equal((await call("snoop_call_tool", { name })).isError, true);
  }
  assert.equal((await call("akai_send_note")).isError, true);
  const args = { port: "Unattached port", note: 60 };
  const generic = await call("snoop_call_tool", { name: "akai_send_note", arguments: args });
  assert.equal(generic.state, "awaiting_approval", JSON.stringify(generic));
  assert.equal((await call("snoop_enable_toolset", { toolset: "akai.output" })).changed, true);
  assert.ok((await tools()).some((x) => x.name === "akai_send_note"));
  assert.equal((await call("snoop_enable_toolset", { toolset: "akai.output" })).changed, false);
  assert.deepEqual(
    seen.filter((x) => x === "notifications/tools/list_changed"),
    ["notifications/tools/list_changed"],
  );
  assert.equal((await call("akai_send_note", args)).id, generic.id);
  assert.equal((await call("akai_send_note", { ...args, note: 1000 })).isError, true);
  assert.equal(
    (await call("snoop_call_tool", { name: "akai_send_note", arguments: { ...args, note: 1000 } })).isError,
    true,
  );
  const overwrite = await call("snoop_call_tool", {
    name: "lmms_apply_edits",
    arguments: {
      project: "in.mmp",
      output: "out.mmp",
      overwrite: true,
      edits: [{ op: "set_song", args: { bpm: 123 } }],
    },
  });
  assert.equal(overwrite.risk, "destructive", JSON.stringify(overwrite));
  assert.equal(overwrite.state, "awaiting_approval");
  assert.equal((await call("gb_close_project")).risk, "destructive");
});
test("a stdio client can join an existing host with only a scoped bearer", async (t) => {
  const { dir, d } = await fixture(t, [app("akai_send", "write", async () => 333)]);
  const api = await serveLocal(d);
  t.after(() => api.close());
  const { call } = await stdio(t, dir, { SNOOP_MCP_TOKEN: api.mcpToken, SNOOP_PORT: String(api.port) });
  const pending = await call("akai_send");
  assert.equal(pending.state, "awaiting_approval");
  await d.approve(pending.id, pending.inputDigest);
  assert.equal((await call("snoop_status", { id: pending.id })).result.result, 333);
});

test("contract restricts credentials and covers every receipt state and owner route", async () => {
  const { paths, components } = JSON.parse(
    await readFile(new URL("../contracts/host-api.json", import.meta.url), "utf8"),
  );
  const client = [];
  for (const [path, methods] of Object.entries(paths))
    for (const [method, op] of Object.entries(methods)) {
      if (op.security?.some((s) => s.mcp)) client.push(method + " " + path);
    }
  assert.deepEqual(client.sort(), ["get /v1/tools", "post /v1/call"]);
  const { stateSchema } = await import("@splitin/spiderman-contracts");
  assert.deepEqual(components.schemas.Receipt.properties.state.enum, stateSchema.options);
  for (const action of ["preview", "approve", "cancel"]) assert.ok(paths["/v1/actions/{id}/" + action]);
});
test("worker environments never receive host credentials and network gates are host-only", async (t) => {
  const { providerEnv } = await import("../packages/host/dist/apps.js");
  const env = {
    SNOOP_LOCAL_TOKEN: "private",
    SNOOP_MCP_TOKEN: "client",
    AWS_SECRET_ACCESS_KEY: "unrelated",
    FREESOUND_API_KEY: "audio",
    R2_SECRET_ACCESS_KEY: "asset",
  };
  for (const provider of ["akai", "lmms", "garageband"]) assert.deepEqual(providerEnv(provider, env), {});
  const dir = await folder(t);
  const host = await createHost({
    ephemeral: true,
    env: {
      HOME: process.env.HOME,
      PATH: process.env.PATH,
      SNOOP_SONGS_DIR: dir,
      SNOOP_ENABLE_LMMS_NETWORK: "1",
      SNOOP_ENABLE_GB_NETWORK: "1",
      SNOOP_AKAI_TOOLSETS: "core",
    },
  });
  t.after(() => host.close());
  const d = host.dispatcher;
  const tools = new Map(d.list().map((t) => [t.name, t]));
  assert.ok(tools.has("gb_search_freesound"));
  for (const name of ["lmms_dj_effects", "lmms_rearrange_audio", "gb_prepare_stem", "gb_build_band_file"])
    assert.equal(tools.get(name).job, true, name);
  for (const name of ["gb_list_sounds", "gb_list_smart_controls"]) assert.equal(tools.get(name).risk, "write", name);
  assert.ok(!tools.has("lmms_render_vst3_stems"));
  assert.equal(tools.get("lmms_publish_to_r2").risk, "destructive");
  assert.ok(!tools.has("akai_send_din"));
  await assert.rejects(d.submit("akai_send_note", { port: "A", note: 60 }));
  assert.equal((await d.submit("gb_midi_controller_status", { openSettings: true })).state, "awaiting_approval");
  assert.equal((await d.submit("gb_dismiss_dialog", { discardChanges: true })).risk, "destructive");
  assert.equal((await d.submit("gb_all_notes_off")).state, "awaiting_approval");
});
test("owner can reject a transfer, review a fresh proposal and stop stale work before dispatch", async (t) => {
  let opens = 0;
  const { d } = await fixture(t, [
    app("gb_open_midi_as_new_project", "write", async () => {
      opens++;
    }),
  ]);
  const ref = await create(d);
  const first = await d.submit("snoop_send_to_garageband", ref);
  await d.cancel(first.id);
  const second = await d.submit("snoop_send_to_garageband", ref);
  assert.notEqual(first.id, second.id);
  const change = await success(
    d,
    await d.submit("snoop_plan", { song: { ...demoSong(), title: "Changed" }, baseRevision: 1 }),
  );
  await success(d, await d.submit("snoop_apply_to_copy", { planId: change.planId }));
  const stale = await done(d, await d.approve(second.id, second.inputDigest));
  assert.equal(stale.state, "failed");
  assert.match(stale.message, /Stale/);
  assert.equal(opens, 0);
});
test("stems must be aligned, audible and close enough to the mix", async (t) => {
  const { checkStems } = await import("../packages/host/dist/transfers.js");
  const root = await folder(t);
  const mix = join(root, "mix.wav"),
    silence = join(root, "silence.wav"),
    short = join(root, "short.wav");
  await writeFile(mix, wave(Buffer.alloc(19200, 4)));
  await writeFile(silence, wave(Buffer.alloc(19200)));
  await writeFile(short, wave(Buffer.alloc(9600, 4)));
  assert.equal((await checkStems(mix, [short])).aligned, false);
  assert.equal((await checkStems(mix, [silence])).verified, false);
  assert.equal((await checkStems(silence, [silence])).verified, false);
});

test("changing an otherwise valid manifest after review stops dispatch", async (t) => {
  let opened = false;
  const { dir, d } = await fixture(t, [app("gb_open_midi_as_new_project", "write", async () => (opened = true))]);
  const ref = await create(d);
  const pending = await d.submit("snoop_send_to_garageband", ref);
  const preview = await d.preview(pending.id);
  assert.match(preview.input.sourceDigest, /^[a-f0-9]{64}$/);
  const file = join(dir, ref.songId, "rev-001", "manifest.json");
  const manifest = JSON.parse(await readFile(file, "utf8"));
  await chmod(file, 0o600);
  await writeFile(file, JSON.stringify({ ...manifest, note: "replaced" }));
  const receipt = await d.approve(pending.id, preview.inputDigest);
  assert.equal(receipt.state, "failed");
  assert.match(receipt.message, /source_manifest_changed/);
  assert.equal(opened, false);
});

test("a Software Control press creates a distinct reviewed transport proposal", async (t) => {
  const played = [];
  const { d } = await fixture(t, [
    app("akai_listen_controls", "write", async () => ({
      truncated: false,
      actions: [{ action: "play" }, { action: "stop" }],
    })),
    app("gb_transport", "write", async (q) => played.push(q.action), { provider: "garageband", toolset: "gb.core" }),
  ]);
  const listener = await d.submit("akai_listen_controls", { dispatch: true });
  assert.equal(listener.state, "awaiting_approval");
  const { proposal } = await success(d, await d.approve(listener.id, listener.inputDigest));
  assert.equal(proposal.operation, "gb_transport");
  assert.equal(proposal.state, "awaiting_approval");
  assert.deepEqual(played, []);
  await d.approve(proposal.id, proposal.inputDigest);
  assert.deepEqual(played, ["play"]);
});

test("only a completed numeric mismatch permits one independent rerender, with both attempts retained", async (t) => {
  const { reconstruct } = await import("../packages/host/dist/transfers.js");
  const dir = await folder(t);
  const mix = join(dir, "mix.wav"),
    stem = join(dir, "stem.wav");
  const pcm = Buffer.alloc(48000 * 4, 4);
  await writeFile(mix, wave(pcm));
  pcm.writeInt16LE(0, pcm.length - 2);
  await writeFile(stem, wave(pcm));
  const verify = async () => {};
  const incorrect = async () => ({ mix, stems: [stem] });
  const recovered = await reconstruct(true, verify, (n) =>
    n === 1 ? incorrect() : Promise.resolve({ mix, stems: [mix] }),
  );
  assert.deepEqual(
    recovered.attempts.map((a) => a.check.verified),
    [false, true],
  );
  const rejected = await reconstruct(true, verify, incorrect);
  assert.equal(rejected.attempts.length, 2);
  assert.equal(rejected.check.verified, false);
  assert.equal((await reconstruct(false, verify, incorrect)).attempts.length, 1);
  let calls = 0;
  await assert.rejects(
    reconstruct(true, verify, async () => {
      calls++;
      throw new Error("timeout");
    }),
    /timeout/,
  );
  assert.equal(calls, 1);
  await assert.rejects(
    reconstruct(
      true,
      async () => {
        throw new Error("changed");
      },
      incorrect,
    ),
    /changed/,
  );
});

test("one silent stem cannot pass behind a matching mix, and is never retried", async (t) => {
  const { reconstruct } = await import("../packages/host/dist/transfers.js");
  const root = await folder(t),
    mix = join(root, "mix.wav"),
    stem = join(root, "audible.wav"),
    zero = join(root, "silent.wav");
  for (const path of [mix, stem]) await writeFile(path, wave(Buffer.alloc(48000 * 4, 4)));
  await writeFile(zero, wave(Buffer.alloc(48000 * 4)));
  const result = await reconstruct(
    true,
    async () => {},
    async () => ({ mix, stems: [stem, zero] }),
  );
  assert.equal(result.attempts.length, 1);
  assert.equal(result.check.verified, false);
  assert.equal(result.check.issue, "silent-stem");
  assert.deepEqual(result.check.diagnostic.silentStems, [2]);
});

test("audio diagnostics localize a 129-frame dropout in either stereo channel", async (t) => {
  const { checkStems } = await import("../packages/host/dist/transfers.js");
  const root = await folder(t),
    mix = join(root, "mix.wav"),
    stem = join(root, "stem.wav");
  const offset = 271860;
  const original = Buffer.alloc(768000 * 4, 4);
  await writeFile(mix, wave(original));
  for (const channel of [0, 1]) {
    const damaged = Buffer.from(original);
    for (let frame = offset; frame < offset + 129; frame++) damaged.writeInt16LE(426, frame * 4 + 2 * channel);
    await writeFile(stem, wave(damaged));
    const result = await checkStems(mix, [stem]);
    assert.equal(result.issue, "residual");
    assert.equal(result.verified, false);
    assert.equal(result.diagnostic.peak, 602);
    assert.equal(result.diagnostic.channel, channel ? "right" : "left");
    assert.equal(result.diagnostic.firstFrame, offset);
    assert.equal(result.diagnostic.lastFrame, offset + 128);
    assert.deepEqual(result.diagnostic.mismatches, channel ? [0, 129] : [129, 0]);
  }
});

test("a short stereo dropout cannot hide behind an otherwise loud project and retries identify the differing file",async t=>{
  const {reconstruct}=await import("../packages/host/dist/transfers.js");
  const dir=await folder(t), mix=join(dir,"mix.wav"), stem=join(dir,"bad.wav"), good=join(dir,"good.wav");
  const pcm=Buffer.alloc(48000*4,100);
  await writeFile(mix,wave(pcm)); await writeFile(good,wave(pcm));
  for(let frame=4200;frame<4329;frame++) pcm.writeInt16LE(pcm.readInt16LE(frame*4)-50,frame*4);
  await writeFile(stem,wave(pcm));
  const r=await reconstruct(true,async()=>{},async (n)=>({mix, stems:[n===1?stem:good]}));
  const failed=r.attempts[0].check;
  assert.ok(failed.residualDb < -60);
  assert.equal(failed.verified,false);
  assert.deepEqual(failed.diagnostic.longestRun,[129,0]);
  assert.equal(r.check.verified,true);
  assert.deepEqual(r.comparison,[{label:"stem-1",peak:50,firstFrame:4200,lastFrame:4328,mismatches:[129,0]}]);
});

test("each above-rounding sample matters even below -60 dB", async (t) => {
  const { checkStems } = await import("../packages/host/dist/transfers.js");
  const dir = await folder(t);
  const mix = join(dir,"mix.wav"), stem = join(dir,"stem.wav");
  const pcm = Buffer.alloc(768000*4);
  for (let i=0; i<pcm.length; i+=2) pcm.writeInt16LE(12000,i);
  await writeFile(mix,wave(pcm));
  for (const side of [0,1]) for (const n of [1,16,47,48,129]) {
    const changed = Buffer.from(pcm);
    for (let i=0;i<n;i++) changed.writeInt16LE(12100,(41984+i)*4+side*2);
    await writeFile(stem,wave(changed));
    const result = await checkStems(mix,[stem]);
    assert.ok(result.residualDb < -60);
    assert.equal(result.issue,"residual");
    assert.equal(result.diagnostic.longestRun[side], n);
    assert.equal(result.diagnostic.firstFrame,41984);
  }
  pcm.writeInt16LE(12004,8);
  await writeFile(stem,wave(pcm));
  assert.equal((await checkStems(mix,[stem])).verified,true);
});

test("matching mix and solo cannot mask a gap in an imported sample", async t=>{
  const { checkStems, reconstruct } = await import("../packages/host/dist/transfers.js");
  const dir = await folder(t);
  const input=join(dir,"input.wav"), damaged=join(dir,"lost.wav");
  const original = Buffer.alloc(48000*4);
  for (let i=1000;i<44000;i++) original.writeInt16LE(220,i*4+2);
  await writeFile(input,wave(original));
  original.fill(0,41984*4,42000*4);
  await writeFile(damaged,wave(original));
  assert.equal((await checkStems(damaged,[damaged])).verified,true);
  const result = await reconstruct(true,async()=>{},async n=>{
    const mix=n===1?damaged:input;
    return {mix,stems:[mix]};
  },[input]);
  assert.equal(result.attempts[0].check.issue,"source-dropout");
  assert.deepEqual(result.attempts[0].check.diagnostic.gaps, [
    {stem:1,channel:"right",firstFrame:41984,lastFrame:41999,frames:16}
  ]);
  assert.equal(result.check.verified,true);
  await assert.rejects(checkStems(input,[input],[input,input]),/Missing imported/);
});

test("a shared one-frame gap, a clipped lane and five-unit peaks never qualify as an additive mix", async t => {
  const { checkStems } = await import("../packages/host/dist/transfers.js");
  const dir = await folder(t);
  async function signal(name, value, at = -1, changed = 0) {
    const pcm = Buffer.alloc(48000 * 4);
    for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(value, i);
    if (at >= 0) pcm.writeInt16LE(changed, at * 4);
    const file = join(dir, name + ".wav");
    await writeFile(file, wave(pcm));
    return file;
  }
  const solo = await signal("solo", 500);
  const lost = await signal("lost", 500, 256);
  const gap = await checkStems(lost, [lost], [solo]);
  assert.equal(gap.issue, "source-dropout");
  assert.deepEqual(gap.diagnostic.gaps, [{stem:1, channel:"left", firstFrame:256, lastFrame:256, frames:1}]);
  const mix = await signal("mix", 2500, 512, 2505);
  assert.equal((await checkStems(mix, Array(5).fill(solo))).issue, "residual");
  const clipped = await signal("clipped", 500, 256, 32767);
  const cancel = await signal("cancel", 0, 256, -32267);
  assert.equal((await checkStems(solo, [clipped, cancel])).issue, "clipped");
  assert.equal((await checkStems(clipped, [clipped])).issue, "clipped");
});
