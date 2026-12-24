#!/usr/bin/env node
// Exercise only a new LMMS process, private plugin directory, socket, project and workspace owned by this test.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { copyFile, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createConnection } from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Client, StdioClientTransport } from "../packages/lmms-mcp/snoop/test-client.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const app = process.env.LMMS_APP || "/Applications/LMMS.app";
const plugin = path.resolve(
  process.env.BRIDGE_BUILD || path.join(root, "bridges/lmms-bridge/build"),
  "libsnoopbridge.so",
);
const record = process.argv[2] === "--record" ? process.argv[3] : undefined;
if (process.platform !== "darwin" || process.arch !== "arm64" || !(await lstat(plugin).catch(() => null))?.isFile()) {
  console.error("Requires macOS arm64 and a local plugin. Run npm run build:bridge first.");
  process.exit(2);
}
const program = path.resolve(app, "Contents/MacOS/lmms");
const version = execFileSync("/usr/bin/strings", [program], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 })
  .split("\n")
  .find((line) => line === "1.3.0-alpha.2");
assert.ok(version, "Expected LMMS 1.3.0-alpha.2");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const dir = await mkdtemp("/private/tmp/snoop-live-");
const file = (...parts) => path.join(dir, ...parts);
let socket = file("live.sock");
const env = {
  PATH: process.env.PATH,
  TMPDIR: dir,
  HOME: dir,
  SNOOP_STATE_DIR: file("state"),
  SNOOP_SONGS_DIR: file("songs"),
  LMMS_PLUGIN_DIR: file("native"),
  LMMS_WORKSPACE: dir,
  SNOOP_LMMS_BRIDGE_SOCKET: socket,
  SNOOP_LMMS_TOOLSETS: "lmms.live",
};
let client = new Client(undefined, { toolPrefix: "" });
const passed = new Set();
let child,
  log = "";
async function call(name, args, refusal) {
  const tool = "lmms_live_" + name;
  const response = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 10000 });
  const text = response.content[0].text;
  if (refusal) {
    assert.equal(response.isError, true, tool + " should refuse invalid arguments");
    assert.match(text, refusal);
    return;
  }
  if (response.isError) throw new Error(tool + " failed. " + text);
  const result = JSON.parse(text);
  assert.equal(result.ok, true);
  passed.add(tool);
  return result;
}
function raw(line) {
  return new Promise((resolve, reject) => {
    const conn = createConnection(socket);
    let data = "";
    conn.setTimeout(3000, () => conn.destroy(new Error("No native response")));
    conn.on("error", reject);
    conn.once("connect", () => conn.write(line));
    conn.on("data", (chunk) => {
      data += chunk;
    });
    conn.on("end", () => resolve(data));
  });
}
function tone() {
  const data = Buffer.alloc(44 + 8820);
  data.write("RIFF");
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(44100, 24);
  data.writeUInt32LE(88200, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(data.length - 44, 40);
  for (let i = 0; i < 4410; i++)
    data.writeInt16LE(Math.round(2000 * Math.sin((i * 2 * Math.PI * 440) / 44100)), 44 + i * 2);
  return data;
}
async function start() {
  child = spawn(program, ["-c", file("config.xml"), file("live.mmp")], {
    env,
    cwd: dir,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (part) => {
    log = (log + part).slice(-4096);
  });
  child.stderr.on("data", (part) => {
    log = (log + part).slice(-4096);
  });
  await once(child, "spawn");
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [path.join(root, "packages/lmms-mcp/server.mjs")],
      env,
    }),
  );
  let info;
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline && child.exitCode === null && !child.signalCode) {
    await sleep(150);
    if (!(await lstat(socket).catch(() => null))?.isSocket()) continue;
    const reply = await client.callTool({ name: "lmms_live_inspect", arguments: { view: "project" } });
    if (!reply.isError) {
      info = JSON.parse(reply.content[0].text);
      if (info.name === "live.mmp") break;
    } else if (Date.now() + 150 >= deadline) console.error(reply.content[0].text);
  }
  assert.equal(info?.name, "live.mmp", "LMMS failed to open the test project");
  assert.equal((await lstat(socket)).mode & 0o777, 0o600);
  assert.equal(info.tempo, 128);
  assert.match(info.audio_device, /^Dummy/);
  assert.match(info.midi_device, /^Dummy/);
  assert.equal(info.qt_version, "5.15.19");
  return info;
}
async function stop() {
  await client.close();
  if (child?.pid && child.exitCode === null && !child.signalCode) {
    const done = once(child, "exit");
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
    await done;
    clearTimeout(timer);
  }
}
try {
  await mkdir(env.LMMS_PLUGIN_DIR);
  await copyFile(plugin, file("native/libsnoopbridge.so"));
  const config =
    '<lmms version="1.3.0-alpha.2" configversion="3"><app configured="1" openlastproject="0" language="en"/>' +
    '<audioengine audiodev="Dummy (no sound output)" mididev="Dummy (no MIDI support)"/>' +
    '<ui enableautosave="0"/><paths workingdir="' +
    dir +
    '/"/></lmms>';
  await writeFile(file("config.xml"), config);
  // Keep the native oscillator, one MIDI clip and the mixer. Exclude external samples and plugins.
  const fixture = await readFile(path.join(root, "packages/lmms-mcp/snoop/test/fixtures/upgraded-1.3.mmp"), "utf8");
  const project =
    fixture.slice(0, fixture.indexOf("</track>") + 8) + "</trackcontainer>" + fixture.slice(fixture.indexOf("<mixer "));
  await writeFile(file("live.mmp"), project);
  await writeFile(file("tone.wav"), tone());
  const preset =
    '<lmms-project version="31" creatorversion="1.3.0-alpha.2" type="instrumenttracksettings"><head/>' +
    '<instrumenttracksettings type="0" name="New preset"><instrumenttrack vol="55" pan="0">' +
    '<instrument name="tripleoscillator"><tripleoscillator vol0="44"/></instrument>' +
    "</instrumenttrack></instrumenttracksettings></lmms-project>";
  await writeFile(file("synth.xpf"), preset);
  let info = await start();
  // Interrupt an incomplete request, retain the project and verify a
  // new connection. A partial write must never reach the model.
  const dropped = createConnection(socket);
  await once(dropped, "connect");
  dropped.end('{"cmd":"update_track","args":');
  dropped.resume();
  await once(dropped, "close");
  assert.equal((await call("inspect", { view: "project" })).project_token, info.project_token);
  // A foreign protocol envelope is rejected without executing its command.
  const incompatible = await raw(JSON.stringify({ version: 99, cmd: "inspect", args: { view: "project" } }) + "\n");
  assert.equal(JSON.parse(incompatible).ok, false);
  const oldToken = info.project_token;
  await stop();
  await assert.rejects(raw("{}\n"), /ECONNREFUSED|ENOENT/);
  socket = file("resumed.sock");
  env.SNOOP_LMMS_BRIDGE_SOCKET = socket;
  client = new Client(undefined, { toolPrefix: "" });
  info = await start();
  assert.notEqual(info.project_token, oldToken);
  await call("update_track", { project_token: oldToken, track_index: 0, name: "stale" }, /stale/i);
  for (const request of ["bad json\n", '{"cmd":"save","args":{}}\n', "x".repeat(65536)]) {
    assert.equal(JSON.parse(await raw(request)).ok, false);
  }
  const token = { project_token: info.project_token };
  const badLoad = {
    cmd: "load_instrument_file",
    args: { ...token, track_index: 0, preserve_name: true, path: file("config.xml") },
  };
  assert.equal(JSON.parse(await raw(JSON.stringify(badLoad) + "\n")).ok, false);
  const badTrack = { cmd: "update_track", args: { ...token, track_index: 0, muted: "false" } };
  assert.equal(JSON.parse(await raw(JSON.stringify(badTrack) + "\n")).ok, false);
  const track = { ...token, track_index: 0 };
  const clip = { ...track, clip_index: 0 };
  const view = () => call("inspect", { view: "arrangement" });
  const notes = async () => (await call("inspect", { view: "notes", track_index: 0, pattern_index: 0 })).notes;
  assert.equal((await view()).tracks[0].name, "Lead");
  assert.equal((await notes())[0].key, 72);
  await call("update_track", { ...track, project_token: "expired", name: "wrong" }, /stale/i);
  await call("update_track", { ...track, name: "wrong", fx_channel: 999 }, /channel/i);
  assert.equal((await view()).tracks[0].name, "Lead");
  await call("transport", { action: "play", project_token: "expired" }, /stale/i);
  for (const action of ["seek", "play", "pause", "play", "stop"]) {
    const state = await call(
      "transport",
      action === "seek" ? { ...token, action, position: 48 } : { ...token, action },
    );
    if (action === "seek") assert.equal(state.position, 48);
    else {
      assert.equal(state.playing, action === "play");
      assert.equal(state.paused, action === "pause");
    }
  }
  await call("update_track", {
    ...track,
    name: "Test lead",
    volume: 77,
    panning: -12,
    muted: true,
    solo: false,
    fx_channel: 0,
  });
  const edited = (await view()).tracks[0];
  assert.equal(edited.name, "Test lead");
  assert.equal(edited.volume, 77);
  assert.equal(edited.panning, -12);
  assert.ok(edited.muted);
  await call("update_clip", { ...clip, name: "Verse", new_pos_ticks: 192, length_ticks: 384 });
  assert.equal((await view()).tracks[0].clips[0].start, 192);
  const replacement = [{ key: 64, pos: 5, length: 23, volume: 81 }];
  const expected_clip = (await call("inspect", { view: "notes", track_index: 0, pattern_index: 0 })).clip_hash;
  assert.match(expected_clip, /^[a-f0-9]{64}$/);
  await call("replace_notes", { ...track, pattern_index: 0, notes: replacement, expected_clip });
  await call("replace_notes", { ...track, pattern_index: 0, notes: [], expected_clip }, /stale clip/i);
  assert.deepEqual(
    (await notes()).map(({ key, pos, length, volume }) => ({ key, pos, length, volume })),
    replacement,
  );
  await call("replace_notes", { ...track, pattern_index: 0, notes: [] });
  assert.deepEqual(await notes(), []);
  await call("replace_notes", { ...track, pattern_index: 0, notes: replacement });
  const fx = { ...token, target_type: "track", target_index: 0, effect_index: 0 };
  await call("update_effect", { ...fx, wet: 0.5, enabled: false });
  const effect = (await view()).tracks[0].effects[0];
  assert.equal(effect.wet, 0.5);
  assert.equal(effect.enabled, false);
  await call("update_effect", { ...fx, target_type: "mixer", target_index: 3, wet: 0.25 });
  assert.equal((await view()).mixer[3].effects[0].wet, 0.25);
  for (const target_type of ["track", "instrument", "mixer", "effect"]) {
    const selector =
      target_type === "effect"
        ? { ...fx, target_type, effect_target_type: "track" }
        : { ...token, target_type, target_index: 0 };
    assert.ok((await call("parameters", selector)).parameters.length, target_type);
  }
  const tempo = async () =>
    (await call("parameters", { ...token, target_type: "song" })).parameters.find((p) => p.name === "Tempo");
  const change = { model_id: (await tempo()).model_id, value: 114 };
  await call("set_parameters", { ...token, values: [change, { model_id: 4294967295, value: 0 }] }, /model/i);
  assert.equal((await tempo()).value, 128);
  await call("set_parameters", { ...token, values: [change] });
  assert.equal((await tempo()).value, 114);
  // Exercise host policy separately from the standalone stdio server.
  const { createHost } = await import("@snoop/host");
  const host = await createHost({ ephemeral: true, env });
  try {
    const d = host.dispatcher;
    const check = await d.submit("lmms_live_inspect", { view: "project" });
    assert.equal(check.state, "succeeded", check.error);
    assert.equal(check.result.project_token, token.project_token);
    const pending = await d.submit("lmms_live_update_track", { ...track, name: "Host change" });
    assert.equal(pending.state, "awaiting_approval");
    assert.equal((await view()).tracks[0].name, "Test lead");
    const done = await d.approve(pending.id, pending.inputDigest);
    assert.equal(done.state, "succeeded", done.error);
    assert.equal((await view()).tracks[0].name, "Host change");
  } finally {
    await host.close();
  }
  // Exercise the real LMMS worker, token, clip hash and tick conversion.
  // The GarageBand half is deliberately a fixture, with no Apple Events.
  const { appPort } = await import("../packages/host/dist/apps.js");
  const { createRevision, demoSong, verifyRevision } = await import("@snoop/song");
  const gbFixture = {
    gb_status: { documents: [{ name: "Fixture", path: file("fixture.band") }] },
    gb_transport: { playing: false, recording: false, cycle: false, bar: 1, beat: 1 },
    gb_get_project_settings: { tempo: 114, timeSignature: "4/4" },
    gb_get_mix: { tracks: [{ track: 1, name: "Fixture", muted: false, soloed: false, volume: 173, pan: 64 }] },
  };
  const gb = {
    tools: Object.entries(gbFixture).map(([name, value]) => ({
      name,
      provider: "garageband",
      toolset: "gb.core",
      risk: "read",
      description: name,
      inputSchema: { type: "object" },
      validate: async (q) => q,
      run: async () => value,
    })),
    async close() {},
  };
  const sessionHost = await createHost({ ephemeral: true, env, ports: [gb, await appPort("lmms", env)] });
  try {
    const d = sessionHost.dispatcher;
    const song = demoSong();
    song.tempos[0].bpm = 114;
    song.parts = [{ ...song.parts[0], notes: [] }];
    await createRevision({ songsDir: env.SNOOP_SONGS_DIR, song, parent: null, expectedLatest: null });
    const ref = { songId: song.id, revision: 1 };
    const request = async (tool, args) => {
      let a = await d.submit("snoop_session_" + tool, { ...ref, ...args });
      if (tool !== "inspect") {
        assert.equal(a.state, "awaiting_approval");
        a = await d.approve(a.id, a.inputDigest);
      }
      assert.equal(a.state, "succeeded", a.message ?? JSON.stringify(a.error));
      if (a.result.revision) ref.revision = a.result.revision;
      return a.result;
    };
    const inspect = () => request("inspect", { live: true });
    const { snapshot, inventory } = await inspect();
    const partId = song.parts[0].id;
    await request("bind", {
      pair: snapshot.pair,
      inventory,
      tracks: [{ partId, gbTrack: 1, lmmsTrack: 0, clip: 0, player: "garageband" }],
    });
    const diff = (await inspect()).changes[0];
    assert.equal(diff.state, "different", diff.message);
    await request("notes", { partId, direction: "pull", review: diff.review });
    assert.equal((await inspect()).changes[0].state, "matched");
    assert.ok((await verifyRevision(env.SNOOP_SONGS_DIR, song.id, 3)).ok);
  } finally {
    await sessionHost.close();
  }
  const create = async (type, options = {}) => (await call("create_track", { ...token, type, ...options })).track_index;
  const lane = await create("automation");
  const automation = { ...token, track_index: lane };
  const points = [
    { pos: 0, value: 70 },
    { pos: 96, value: 95 },
  ];
  const added = await call("add_automation", {
    ...automation,
    name: "Gain",
    pos_ticks: 0,
    length_ticks: 192,
    points,
    progression: "linear",
    target_track_index: 0,
    target_parameter: "volume",
  });
  automation.clip_index = added.clip_index;
  const read = async () => (await call("read_automation", automation)).automation;
  assert.equal((await read()).targets.length, 1);
  await call(
    "edit_automation",
    {
      ...automation,
      points: [
        { pos: 96, value: 20 },
        { pos: 96, value: 21 },
      ],
    },
    /duplicate/i,
  );
  assert.deepEqual(
    (await read()).points.map((p) => p.value),
    [70, 95],
  );
  await call("edit_automation", {
    ...automation,
    points: [{ pos: 48, value: 80 }],
    mode: "upsert",
    progression: "cubic",
  });
  assert.deepEqual(
    (await read()).points.map((p) => p.value),
    [70, 80, 95],
  );
  await call("edit_automation", { ...automation, points, mode: "replace", progression: "discrete" });
  assert.deepEqual(
    (await read()).points.map((p) => p.value),
    [70, 95],
  );
  const synth = await create("instrument", { instrument: "tripleoscillator", name: "Sampler" });
  await call("load_instrument_file", { ...token, track_index: synth, file: "tone.wav" });
  const loaded = (await view()).tracks[synth];
  assert.equal(loaded.name, "Sampler");
  assert.equal(loaded.instrument, "audiofileprocessor");
  await call("load_instrument_file", { ...token, track_index: synth, file: "synth.xpf" });
  const restored = (await view()).tracks[synth];
  assert.equal(restored.instrument, "tripleoscillator");
  assert.equal(restored.name, "Sampler");
  await call("create_track", { ...token, type: "instrument", instrument: "not-a-native-instrument" }, /native/);
  const sample = await create("sample");
  await call("update_track", { ...token, track_index: sample, volume: 30, panning: 5 });
  assert.equal((await view()).tracks[sample].volume, 30);
  await create("bb");
  const bb = await create("instrument", { container: "bb", name: "Pattern lane" });
  assert.equal((await view()).bb_tracks[bb].name, "Pattern lane");
  assert.equal(await readFile(file("live.mmp"), "utf8"), project);
  assert.equal(passed.size, 13);
  const result = {
    node: process.version,
    hostApprovalVerified: true,
    socketMode: "0600",
    reconnect: {
      partialRequestRejected: true,
      disconnected: true,
      newToken: true,
      staleTokenRejected: true,
      incompatibleEnvelopeRejected: true,
    },
    refused: [
      "invalid JSON",
      "unknown command",
      "oversized request",
      "expired token",
      "invalid routing",
      "invalid model batch",
      "unknown instrument",
      "invalid file type",
      "invalid boolean",
      "duplicate automation position",
    ],
    lmms: version,
    qt: info.qt_version,
    pluginSha256: sha256(await readFile(file("native/libsnoopbridge.so"))),
    projectSha256: sha256(project),
    platform: process.platform,
    arch: process.arch,
    audio: info.audio_device,
    midi: info.midi_device,
    projectUnchanged: true,
    sessionPull: { lmms: "native", garageband: "fixture", verified: true },
    tools: [...passed].sort(),
  };
  if (record) await writeFile(record, JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
  console.log("Passed all " + passed.size + " LMMS live tools. Saved project unchanged.");
} catch (error) {
  console.error(
    log
      .split("\n")
      .filter((line) => !line.toLowerCase().includes("carla"))
      .join("\n"),
  );
  console.error("Passed before failure", [...passed], child?.signalCode, child?.exitCode);
  throw error;
} finally {
  await stop();
  await rm(dir, { recursive: true, force: true });
}
