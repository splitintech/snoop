import assert from "node:assert/strict";
import { test, after } from "node:test";
import { mkdtemp, mkdir, readFile, rm, writeFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";
import { writeMidi } from "midi-file";
import { coreMidi, openVirtualOutput, midiToSong } from "@snoop/midi";
import { decodeAudio, wave } from "@snoop/song";
import { TestClient } from "../packages/garageband-mcp/dist/snoop/test/client.js";
import { createAkaiRegistry } from "../packages/akai-mcp/dist/snoop/index.js";
import { schedule, playOptions } from "../packages/akai-mcp/dist/snoop/midi.js";

const contract = JSON.parse(await readFile(new URL("../packages/akai-mcp/snoop/toolsets.json", import.meta.url)));
const covered = new Set();
const prefix = "MPK Mini IV ";
const music = prefix + "MIDI Port";
const software = prefix + "Software Control Port";
const din = prefix + "Din Port";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function setup(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), "snoop-akai-test-"));
  const sent = [],
    watch = new Map();
  const clock = { now: 0 };
  const backend = {
    inputs: () => [music, prefix + "DAW Port", prefix + "Plugin Port", software],
    outputs: () => ["Synth 1", "Synth 2", din],
    openInput: (name, cb) => {
      watch.set(name, cb);
      return { close: () => watch.delete(name) };
    },
    openOutput: (name) => ({ send: (bytes) => sent.push({ name, bytes }), close: () => {} }),
  };
  const registry = createAkaiRegistry({
    backend,
    now: () => clock.now,
    ...options,
    env: { SNOOP_AKAI_DIR: root, ...options.env },
  });
  const client = await TestClient.connect(registry.createServer());
  t.after(async () => {
    registry.close();
    await client.close();
    await rm(root, { recursive: true, force: true });
  });
  const call = async (name, args = {}) => {
    const out = await client.call(name, args);
    covered.add(name);
    return out;
  };
  const fail = (name, args = {}) => client.fail(name, args);
  return { client, backend, call, fail, root, clock, sent, watch };
}
const example = {
  title: "Sketch",
  bpm: 100,
  parts: {
    Keys: [
      { note: "C4", start: 0, length: 1 },
      { note: "Eb4", start: 1, channel: 1 },
    ],
  },
};
test("server reports canonical toolsets and restricts all nonselected tools", async (t) => {
  const { client } = await setup(t);
  const listed = await client.listTools();
  assert.deepEqual(listed.map((t) => t.name).sort(), Object.keys(contract.tools).sort());
  for (const item of listed) assert.equal(item._meta["snoop/toolset"], contract.tools[item.name]);
  const limited = await setup(t, { env: { SNOOP_AKAI_TOOLSETS: "core, akai.files" } });
  assert.ok(
    (await limited.client.listTools()).every((t) => ["akai.core", "akai.files"].includes(t._meta["snoop/toolset"])),
  );
  await assert.rejects(limited.client.call("akai_send_note"), /not found/);
  assert.throws(() => createAkaiRegistry({ env: { SNOOP_AKAI_TOOLSETS: "unknown" } }), /Unknown/);
});
test("MPK routing, control listening and settings check only the intended input", async (t) => {
  const { backend, call, fail, watch } = await setup(t);
  assert.equal((await call("akai_midi_ports")).inputs.length, 4);
  assert.deepEqual((await call("akai_detect_mpk")).missing, []);
  const listen = call("akai_listen_controls", { ms: 100 });
  await wait(10);
  assert.deepEqual([...watch.keys()], [software]);
  watch.get(software)([0xb0, 21, 120]);
  assert.equal((await listen).events[0].action, "cc");
  const guide = call("akai_settings_guide", { listenMs: 100, padChannel: 10 });
  await wait(10);
  watch.get(music)([153, 36, 99]);
  assert.equal((await guide).padChannelSeen, true);
  assert.equal(watch.size, 0);
  backend.inputs = () => [music, music];
  assert.match(await fail("akai_start_recording"), /exactly one/);
  backend.inputs = () => ["MPK mini MK3"];
  backend.outputs = () => [];
  assert.equal((await call("akai_detect_mpk")).found, false);
  await fail("akai_listen_controls", { ms: 20 });
});
test("raw timing, all MIDI messages, held note closure and groove survive independently", async (t) => {
  const { watch, call, fail, clock } = await setup(t);
  await call("akai_start_recording", { bpm: 120 });
  await fail("akai_start_recording");
  clock.now = 100;
  watch.get(music)([144, 60, 110]);
  clock.now = 152;
  watch.get(music)([176, 1, 64]);
  clock.now = 220;
  watch.get(music)([153, 36, 100]);
  clock.now = 420;
  watch.get(music)([128, 60, 0]);
  clock.now = 500;
  const take = await call("akai_stop_recording", { grid: 120 });
  assert.equal(take.events, 4);
  assert.equal(take.notes, 2);
  const raw = JSON.parse(await readFile(take.raw));
  assert.deepEqual(raw.events[1], { seconds: 0.152, bytes: [176, 1, 64] });
  const original = midiToSong(await readFile(take.midi), { id: "raw" });
  const groove = midiToSong(await readFile(take.quantized), { id: "groove" });
  assert.equal(original.parts[0].notes[0].tick, 96);
  assert.equal(groove.parts[0].notes[0].tick, 120);
  assert.equal(original.parts[1].channel, 9);
  await fail("akai_stop_recording");
});
test("output sends program, controller, clock, transport, DIN and panic messages", async (t) => {
  const { call, fail, sent } = await setup(t);
  const port = "Synth 1";
  await fail("akai_send_note", { port: "Synth", note: 60 });
  await fail("akai_send_note", { port: din, note: 60 });
  await fail("akai_send_din", { note: 60 });
  await fail("akai_send_din", { port, confirmUSB: true, note: 60 });
  assert.equal(sent.length, 0);
  await call("akai_send_note", { port, channel: 2, note: "C4", lengthSeconds: 0.02 });
  await call("akai_send_control", { port, control: 1, value: 77 });
  await call("akai_send_program_change", { port, program: 19 });
  await call("akai_transport", { port, action: "continue" });
  await call("akai_send_din", { confirmUSB: true, note: 45, lengthSeconds: 0.02 });
  await wait(35);
  for (const bytes of [[145, 60, 100], [129, 60, 0], [176, 1, 77], [192, 19], [251]])
    assert.ok(sent.some((s) => String(s.bytes) === String(bytes)));
  assert.ok(sent.some((s) => s.name === din && s.bytes[1] === 45));
  const events = [{ note: 60, start: 0, length: 1 }];
  const timeline = schedule(playOptions.parse({ events, bpm: 100, loops: 2, sendClock: true }));
  assert.equal(timeline.messages.filter((e) => e.bytes[0] === 248).length, 48);
  assert.equal(timeline.seconds, 1.2);
  await call("akai_play_notes", { port, events, sendClock: true });
  await fail("akai_play_notes", { port, events });
  await call("akai_stop_playback");
  assert.ok(sent.some((s) => s.bytes[0] === 252));
  await call("akai_midi_panic", { port });
  assert.ok(sent.some((s) => s.bytes[0] === 191 && s.bytes[1] === 123));
});
test("DIN phrase playback requires hardware confirmation and can be stopped independently", async (t) => {
  const { call, fail, sent } = await setup(t);
  const phrase = {
    events: [
      { note: "A3", start: 0, length: 2, channel: 3 },
      { note: 59, start: 2 },
    ],
    bpm: 120,
  };
  await fail("akai_send_din", { phrase });
  await fail("akai_send_din", { confirmUSB: true, phrase, note: 0 });
  await fail("akai_send_din", { confirmUSB: true, port: "Synth 1", phrase });
  assert.equal(sent.length, 0);
  const result = await call("akai_send_din", { confirmUSB: true, phrase });
  assert.equal(result.port, din);
  assert.equal(result.messages, 4);
  await call("akai_stop_playback");
  assert.ok(sent.every((e) => e.name === din));
  assert.deepEqual(sent[0].bytes, [146, 57, 100]);
  assert.ok(sent.some((e) => e.bytes[0] === 130 && e.bytes[1] === 57));
  assert.ok(sent.some((e) => e.bytes[0] === 191 && e.bytes[1] === 123));
});
test("unplugged outputs are discarded, and panic reaches remaining outputs even after an error", async (t) => {
  const { backend, call, fail, sent } = await setup(t);
  const port = "Synth 1";
  let disconnected = false,
    opens = 0,
    closes = 0;
  backend.openOutput = (name) => {
    opens++;
    return {
      send(bytes) {
        if (name === port && disconnected) throw new Error("offline");
        sent.push({ name, bytes });
      },
      close() {
        closes++;
      },
    };
  };
  const send = (port) => call("akai_send_note", { port, note: 60, lengthSeconds: 30 });
  await send(port);
  await send("Synth 2");
  disconnected = true;
  assert.match(await fail("akai_midi_panic"), /Synth 1/);
  assert.equal(closes, 1);
  assert.ok(sent.some((e) => e.name === "Synth 2" && e.bytes[0] === 191 && e.bytes[1] === 123));
  disconnected = false;
  await send(port);
  assert.equal(opens, 3);
  backend.outputs = () => ["Synth 2"];
  assert.match((await call("akai_midi_ports")).lastError, /Disconnected/);
  assert.equal(closes, 2);
  await fail("akai_send_note", { port, note: 60 });
  backend.outputs = () => ["Synth 1", "Synth 2"];
  await send(port);
  assert.equal(opens, 4);
});
test("standard MIDI file I/O, native SXQ note lengths, and checks for linked/traversing paths", async (t) => {
  const { root, call, fail } = await setup(t);
  const { midi } = await call("akai_write_midi_file", example);
  const again = await call("akai_write_midi_file", example);
  assert.notEqual(midi, again.midi);
  const song = await call("akai_read_midi_file", { path: midi });
  assert.equal(song.tracks[0].events[1].note, 63);
  assert.equal(song.bpm, 100);
  await fail("akai_write_midi_file", { ...example, title: "../out" });
  await symlink(midi, join(root, "link.mid"));
  await fail("akai_read_midi_file", { path: "link.mid" });
  const data = writeMidi({
    header: { format: 1, numTracks: 1, ticksPerBeat: 480 },
    tracks: [
      [
        { type: "trackName", text: "Drums", deltaTime: 0 },
        { type: "sequencerSpecific", deltaTime: 120, data: [71, 97, 17, 2, 36, 88, 0, 0, 0, 64, 112, 1] },
        { type: "endOfTrack", deltaTime: 400 },
      ],
    ],
  });
  await writeFile(join(root, "Beat.sxq"), Buffer.from(data));
  const seq = await call("akai_read_mpc_sequence", { path: "Beat.sxq" });
  assert.deepEqual(seq.tracks[0].notes[0], { note: 36, start: 0.25, length: 0.5, velocity: 88 });
});
test("MPC gzip, XML, navigation, scan, compatibility and missing/outside data", async (t) => {
  const { call, root, fail } = await setup(t);
  const path = "Song.xpj";
  await writeFile(join(root, path), gzipSync(Buffer.from('MPC3\n{"tracks":[{"title":"Pulse"}]}')));
  const inspect = (mode, query) => call("akai_inspect_mpc_project", { path, mode, query });
  assert.equal((await inspect("path", "tracks.0.title")).value, "Pulse");
  assert.deepEqual((await inspect("find", "title")).paths, ["tracks.0.title"]);
  assert.equal((await inspect("info")).container, "gzip");
  await fail("akai_inspect_mpc_project", { path, mode: "path", query: "constructor" });
  assert.equal((await call("akai_check_mpc_project", { path })).compatible, false);
  await mkdir(join(root, "Song_[ProjectData]"));
  await writeFile(
    join(root, path),
    "<MPCVObject><Version><Application_Version>2.15.1</Application_Version></Version><FileList><File>../escape.wav</File></FileList></MPCVObject>",
  );
  const checks = await call("akai_check_mpc_project", { path });
  assert.ok(checks.checks.some((c) => c.name === "files" && c.status === "fail"));
  assert.ok(checks.checks.some((c) => c.name === "media references" && c.status === "fail"));
  assert.deepEqual((await call("akai_scan_mpc_folder", { folder: root })).files, [path]);
  await writeFile(join(root, path), '<!DOCTYPE bad [<!ENTITY fake "test">]><x/>');
  await fail("akai_inspect_mpc_project", { path });
});
test("MPC OS 2.15 drum and keygroup templates round trip layers, ranges, tune and loops", async (t) => {
  const { call, root, fail } = await setup(t);
  const sample = join(root, "Tone.wav");
  await writeFile(sample, wave(Buffer.alloc(4800 * 4)));
  const pads = [{ sample, note: 36, muteGroup: 4, tune: -2 }];
  const drum = await call("akai_build_drum_program", { pads, name: "Kit & Test" });
  assert.equal((await call("akai_summarize_program", { path: drum.path })).name, "Kit & Test");
  const { rows } = await call("akai_read_drum_pads", { path: drum.path });
  assert.deepEqual([rows[0].note, rows[0].muteGroup, rows[0].tune], [36, 4, -2]);
  assert.deepEqual(await readFile(rows[0].sample), await readFile(sample));
  await fail("akai_build_drum_program", { pads: [...pads, ...pads], name: "duplicate" });
  const group = await call("akai_build_keygroup_program", {
    name: "Keys",
    release: 0.5,
    zones: [
      { sample, root: 48, loopStart: 500 },
      { sample, root: "C4" },
    ],
  });
  const zones = await call("akai_read_keygroup_zones", { path: group.path });
  assert.deepEqual(
    zones.rows.map((r) => [r.root, r.low, r.high]),
    [
      [48, 0, 54],
      [60, 55, 127],
    ],
  );
  assert.equal(zones.rows[0].loopStart, 500);
  assert.equal(group.samples.length, 1);
  await fail("akai_build_keygroup_program", { name: "Bad", zones: [{ sample, root: 50, loopStart: 6000 }] });
});

test("MPC Beats discovery, lifecycle, local maps, AU instruments and measured AX roles", async (t) => {
  const maps = [];
  let running = false,
    trusted = false;
  const system = {
    status: async () => ({ installed: true, bundleId: "test.mpc", running }),
    maps,
    trusted: async () => trusted,
    launch: async () => {
      running = true;
    },
    quit: async () => {
      running = false;
    },
    windows: async () => [{}],
    menus: async () => [{}, {}],
    snapshot: async () => ({
      nodes: [{ role: "AXButton", actions: ["AXPress"] }, { role: "AXGroup" }],
      truncated: false,
    }),
    audioUnits: async () => [
      { kind: "instrument", manufacturer: "AIR Music Technology", name: "Studio Instrument Collection" },
    ],
  };
  const { call, root } = await setup(t, { system });
  assert.equal((await call("mpcbeats_status")).running, false);
  assert.ok((await call("mpcbeats_launch")).running);
  assert.equal((await call("mpcbeats_ax_probe")).measured, false);
  trusted = true;
  const probe = await call("mpcbeats_ax_probe");
  assert.equal(probe.roles.AXButton, 1);
  assert.equal(probe.actionable, 1);
  await writeFile(join(root, "custom.xmm"), "<map>MPK Mini IV</map>");
  maps.push(root);
  assert.ok((await call("mpcbeats_controller_map")).mpkMiniIV);
  assert.ok((await call("akai_studio_instruments")).registered);
  assert.equal((await call("mpcbeats_quit")).running, false);
});
test("MPC Beats bundles preserve originals, align stereo audio and refuse a silent ninth-track drop", async (t) => {
  const { call, root, fail } = await setup(t);
  const source = wave(Buffer.alloc(192000, 12));
  const path = join(root, "stem.wav");
  await writeFile(path, source);
  const { midi } = await call("akai_write_midi_file", example);
  const args = { title: "Import", midi, audio: [{ path }, { path, startSeconds: 0.25 }] };
  await fail("mpcbeats_export_bundle", { ...args, audio: [{ path }, { path }, { path }] });
  const result = await call("mpcbeats_export_bundle", args);
  const bundle = JSON.parse(await readFile(join(result.folder, "manifest.json")));
  assert.equal(bundle.audio[1].startFrame, 12000);
  assert.deepEqual(await readFile(join(result.folder, bundle.midi)), await readFile(midi));
  for (const track of bundle.audio) {
    const audio = await decodeAudio(join(result.folder, track.file));
    assert.equal(audio.frames, bundle.frames);
    assert.ok(audio.pcm.subarray(0, track.startFrame * 4).every((b) => !b));
    assert.equal(audio.pcm[track.startFrame * 4], 12);
  }
  assert.deepEqual(await readFile(path), source);
  const parts = Object.fromEntries(
    Array.from({ length: 9 }, (_, i) => ["T" + i, [{ note: 44 + i, start: 0, channel: i + 1 }]]),
  );
  const nine = await call("akai_write_midi_file", { title: "Nine", parts });
  assert.match(await fail("mpcbeats_export_bundle", { ...args, midi: nine.midi }), /1–8/);
  const fewer = await call("mpcbeats_export_bundle", {
    title: "Eight",
    midi: nine.midi,
    partIds: Object.keys(parts)
      .slice(0, 8)
      .map((k) => k.toLowerCase()),
  });
  assert.equal(fewer.parts.length, 8);
});
test("Droplets adapters use the pinned loopback endpoint, negotiated sessions and JSON or SSE", async (t) => {
  const calls = [];
  const fetch = async (url, opts) => {
    assert.equal(url, "http://127.0.0.1:9999/mcp");
    assert.equal(opts.redirect, "error");
    if (opts.method === "DELETE") return new Response(null, { status: 204 });
    const packet = JSON.parse(opts.body);
    if (packet.method === "initialize")
      return Response.json(
        { id: 1, result: { protocolVersion: "2025-11-25" } },
        { headers: { "mcp-session-id": "local-only" } },
      );
    assert.equal(opts.headers["Mcp-Session-Id"], "local-only");
    if (!packet.id) return new Response(null, { status: 202 });
    assert.equal(packet.method, "tools/call");
    calls.push(packet.params);
    const data = JSON.stringify({ id: 2, result: { structuredContent: { name: packet.params.name } } });
    return new Response("event: message\ndata: " + data + "\n\n", { headers: { "content-type": "text/event-stream" } });
  };
  const { call, fail } = await setup(t, { fetch });
  const args = {
    set_instance_name: { instance: "a", name: "b" },
    queue_fugue: { fugues: [{ tag: "one" }] },
    get_fugue: { id: 1 },
    cancel_fugue: { id: 2 },
    cancel_fugues_by_tag: { tag: "one" },
    import_fugue: { base64_mid: "TVRoZAAAAAYAAQABAeA=" },
  };
  for (const name of Object.keys(contract.tools).filter((n) => n.startsWith("akai_droplets_"))) {
    const key = name.slice("akai_droplets_".length);
    assert.equal((await call(name, args[key])).name, key);
  }
  assert.equal(calls.length, 12);
  await fail("akai_droplets_queue_fugue", { fugues: [] });
});
test(
  "CoreMIDI virtual source reaches the Akai MCP capture handler",
  { skip: process.platform !== "darwin" || process.env.SNOOP_SKIP_LIVE_MIDI === "1" },
  async (t) => {
    const name = "Snoop Capture " + process.pid;
    const midi = coreMidi();
    const source = openVirtualOutput(name, midi);
    t.after(() => source.close());
    const { call } = await setup(t, { backend: midi, now: () => performance.now() });
    let port;
    for (let i = 0; i < 40 && !port; i++) {
      port = midi.inputs().find((n) => n.includes(name));
      if (!port) await wait(50);
    }
    assert.ok(port);
    await call("akai_start_recording", { port, bpm: 120 });
    await wait(100);
    source.noteOn(9, 36, 98);
    await wait(70);
    source.noteOff(9, 36);
    await wait(150);
    const take = await call("akai_stop_recording");
    assert.equal(take.notes, 1);
    const data = JSON.parse(await readFile(take.raw));
    assert.deepEqual(
      data.events.map((e) => e.bytes),
      [
        [153, 36, 98],
        [137, 36, 0],
      ],
    );
  },
);
after(() => {
  if (
    !process.argv.some((a) => a.startsWith("--test-name-pattern")) &&
    !process.execArgv.some((a) => a.startsWith("--test-name-pattern"))
  ) {
    assert.deepEqual(
      [...covered].sort(),
      Object.keys(contract.tools).sort(),
      "every listed tool needs a successful call",
    );
  }
});

test("A refused CoreMIDI client remains distinguishable from an empty USB device inventory", async () => {
  const {detect} = await import("../packages/akai-mcp/dist/snoop/live.js");
  const unavailable = detect({inputs() { throw Error("Failed to initialise RtMidi"); }});
  assert.equal(unavailable.service, "unavailable");
  assert.equal(unavailable.musicReady, false);
  assert.ok(unavailable.ports.every(port => !port.inputs.length && !port.outputs.length));
  assert.equal(detect({inputs: () => [], outputs: () => []}).service, "available");
  assert.throws(() => detect({inputs() { throw Error("bad driver installation"); }}), /bad driver installation/);
});
test("MPK reserved inputs cannot be recorded, and bound buttons fire once per press", async (t) => {
  const { backend, call, fail, watch, clock } = await setup(t);
  backend.inputs = () => [software, din, prefix + "DAW Port", prefix + "Plugin Port"];
  assert.equal((await call("akai_detect_mpk")).musicReady, false);
  assert.deepEqual((await call("akai_midi_ports")).musicalInputs, []);
  for (const port of backend.inputs()) assert.match(await fail("akai_start_recording", { port }), /reserved/);
  const bindings = [
    { kind: "cc", channel: 1, number: 20, action: "play" },
    { kind: "note", channel: 2, number: 36, action: "rewind" },
  ];
  await fail("akai_listen_controls", { bindings, dispatch: true });
  await fail("akai_listen_controls", { bindings: [bindings[0], bindings[0]] });
  const pending = call("akai_listen_controls", { bindings, ms: 150 });
  await wait(15);
  for (const bytes of [
    [176, 20, 127],
    [176, 20, 64],
    [176, 20, 0],
    [176, 20, 127],
    [144, 36, 100],
    [145, 36, 100],
    [145, 36, 0],
    [252],
  ]) {
    watch.get(software)(bytes);
    clock.now += 100;
  }
  assert.deepEqual(
    (await pending).actions.map((e) => e.action),
    ["play", "play", "rewind", "stop"],
  );
});
test("hosted single-shot transport closes the input on the first mapped press", async (t) => {
  const { call, watch } = await setup(t, { hosted: true });
  const request = call("akai_listen_controls", { dispatch: true, ms: 500 });
  await wait(20);
  watch.get(software)([250]);
  assert.equal((await request).actions[0].action, "play");
  assert.equal(watch.size, 0);
});

function sessionFixture() {
  const state = {
    title: "Untitled",
    files: [],
    midi: "Keys",
    sound: true,
    playing: false,
    pid: 20,
    stops: 0,
    mode: "idle",
    path: "",
    mapping: "Off",
    foreground: true,
  };
  const n = (role, title, path, more = {}) => ({ role, title, path, childCount: 0, enabled: true, ...more });
  const system = {
    trusted: async () => true,
    status: async () => ({ installed: true, running: true, bundleId: "test.mpc" }),
    runningApps: async () => [{ pid: state.pid, bundleId: "test.mpc", active: state.foreground }],
    windows: async () => [{ main: true, minimized: false, title: state.title }],
    menus: async () => [
      {
        title: "File",
        enabled: true,
        items: [
          { title: "Import…", enabled: true },
          { title: "Open…", enabled: true },
        ],
      },
    ],
    clickMenu: async () => {
      state.mode = "sheet";
    },
    sleep: async () => {},
    snapshot: async () => {
      const nodes = [
        n("AXPopUpButton", "MIDI Learn", [0], { value: state.mapping }),
        n("AXButton", "Play", [1], { value: state.playing }),
        n("AXButton", "Stop", [2]),
      ];
      if (state.mode === "menu") nodes.push(n("AXMenu", "", [3]), n("AXMenuItem", "MPK Mini IV", [3, 1]));
      if (["sheet", "path", "selected", "replace"].includes(state.mode)) {
        nodes.push(n("AXSheet", "Open", [4]), n("AXButton", "Cancel", [4, 1]), n("AXButton", "Open", [4, 2]));
        if (state.mode === "path")
          nodes.push(n("AXTextField", "Go to Folder", [4, 3], { focused: true, value: state.path }));
        if (state.mode === "selected") nodes.push(n("AXRow", state.path.split("/").at(-1), [4, 4], { selected: true }));
        if (state.mode === "replace") nodes.push(n("AXButton", "Replace", [4, 5]));
      }
      nodes.push(n("AXTable","Arrangement",[7]));
      for (const [i,s] of state.files.entries()) {
        nodes.push(n("AXRow",s==="sequence.mid"?state.midi:s,[7,i]));
        if(state.start !== false) nodes.push(n("AXCell","Clip Start",[7,i,0],{value:state.start ?? "1:01:000"}));
      }
      return { nodes, truncated: false };
    },
    pressKey: async (k, mods, options) => {
      assert.equal(options.app, "test.mpc");
      if (k === "g") state.mode = "path";
      if (k === "return") state.mode = "selected";
    },
    typeText: async (path, options) => {
      assert.equal(state.mode, "path");
      assert.equal(options.app, "test.mpc");
      state.path = path;
    },
    press: async (app, { path, expect }) => {
      assert.equal(app, "test.mpc");
      assert.ok(expect.title);
      switch (path.join(".")) {
        case "0":
          state.mode = "menu";
          break;
        case "3.1":
          state.mapping = "MPK Mini IV";
          state.mode = "idle";
          break;
        case "4.2": {
          assert.equal(state.mode, "selected");
          const f = state.path.split("/").at(-1);
          if (f.endsWith(".xpj")) state.title = f;
          else state.files.push(f);
          state.mode = "idle";
          break;
        }
        case "1":
          state.playing = true;
          break;
        case "2":
          state.playing = false;
          state.stops++;
          break;
        default:
          throw Error("unexpected target");
      }
    },
    measurePlayback: async (app, action) => {
      await action();
      if (!state.sound) throw Error("No sound");
      return { app, pid: state.pid, peak: 0.05, baselinePeak: 0, aboveThreshold: 10000, samples: 50000 };
    },
  };
  return { state, system };
}

test("MPC session selects the exact mapping and verifies stopped playback even on meter failure", async (t) => {
  const { state, system } = sessionFixture(),
    { call, fail } = await setup(t, { system });
  const windowTitle = state.title;
  const args = { windowTitle, expected: "Off", mapping: "MPK Mini IV" };
  state.foreground = false;
  assert.match(await fail("mpcbeats_activate_mapping", args), /front/);
  state.foreground = true;
  assert.match(await fail("mpcbeats_activate_mapping", { ...args, expected: "Other" }), /changed/);
  assert.ok((await call("mpcbeats_activate_mapping", args)).verified);
  assert.equal(state.mapping, args.mapping);
  assert.ok((await call("mpcbeats_verify_playback", { windowTitle })).stopped);
  state.sound = false;
  assert.match(await fail("mpcbeats_verify_playback", { windowTitle }), /Uncertain.*No sound/);
  assert.equal(state.stops, 2);
  assert.equal(state.playing, false);
  state.playing = true;
  await fail("mpcbeats_verify_playback", { windowTitle });
  assert.equal(state.stops, 2);
});

test("native MPC import verifies the panel, sequence and stem rows, file hashes and project title", async (t) => {
  const { createHash } = await import("node:crypto");
  const { system, state } = sessionFixture(),
    { call, fail, root } = await setup(t, { system });
  const { midi } = await call("akai_write_midi_file", example);
  const audio = join(root, "clip.wav");
  await writeFile(audio, wave(Buffer.alloc(48000 * 4, 22)));
  const bundle = await call("mpcbeats_export_bundle", { title: "Demo", midi, audio: [{ path: audio }] });
  const args = {
    folder: bundle.folder,
    manifestSha256: bundle.manifestSha256,
    windowTitle: state.title,
    confirmFreshProject: true,
    midiTracks: ["Keys"],
    verifyPlacement:true,
  };
  await fail("mpcbeats_import_bundle", { ...args, manifestSha256: "0".repeat(64) });
  assert.deepEqual(state.files, []);
  const r = await call("mpcbeats_import_bundle", args);
  assert.deepEqual(state.files, ["sequence.mid", "audio-1.wav"]);
  assert.equal(r.placementVerified,true);
  assert.deepEqual(r.placement,[{name:"Keys",start:"1:01:000"},{name:"audio-1",start:"1:01:000"}]);
  const probe = { expectedTracks:["Keys","audio-1"] };
  assert.deepEqual((await call("mpcbeats_ax_probe",probe)).placement,r.placement);
  state.start = "1:02:000";
  assert.match(await fail("mpcbeats_ax_probe",probe),/bar one/);
  state.start = false;
  assert.match(await fail("mpcbeats_ax_probe",probe),/clip start/);
  state.start = "1:01:000";
  state.files.push("audio-1.wav");
  assert.match(await fail("mpcbeats_ax_probe",probe),/arrangement row/);
  state.files = [];
  state.start = false;
  assert.match(await fail("mpcbeats_import_bundle",args),/Uncertain.*clip start/);
  assert.deepEqual(state.files, ["sequence.mid", "audio-1.wav"]);
  assert.ok(r.originalsVerified);
  assert.match(await fail("mpcbeats_import_bundle", args), /empty project/);
  state.files = [];
  const original = system.clickMenu;
  system.clickMenu = async () => {
    state.mode = "replace";
  };
  assert.match(await fail("mpcbeats_import_bundle", args), /replace dialog/);
  assert.deepEqual(state.files, []);
  state.mode = "idle";
  system.clickMenu = original;
  await writeFile(join(bundle.folder, "audio-1.wav"), "changed");
  assert.match(await fail("mpcbeats_import_bundle", args), /hash mismatch/);
  const file = join(root, "Studio.xpj"),
    bytes = Buffer.from("<Project/>");
  await writeFile(file, bytes);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const opened = await call("mpcbeats_open_project", {
    windowTitle: state.title,
    openedTitle: "Studio.xpj",
    file,
    sha256,
  });
  assert.ok(opened.originalVerified);
  assert.equal(state.title, "Studio.xpj");
});
test("new Akai MCP tools integrate vendor setup, automatic mapping, controller profiles and a scoped AU",async t=>{
 const gb="com.apple.garageband10",center="com.electron.inmusic-software-center";
 const title="Studio Instrument Collection";
 let preset="Piano",opened=0;
 const sent=[];
 const {call,backend}=await setup(t,{system:{
 status:async()=>({installed:true,running:true,version:"3.5",bundleId:"fixture.mpc"}),
 openCenter:async()=>{opened++},
 readCenter:async()=>({installed:true,downloaded:false,running:true,conflict:false,path:"/private/secret.app",version:"1.41.0"}),
 audioUnits:async()=>[{name:title,kind:"instrument"}],
 runningApps:async()=>[{pid:21,bundleId:gb,active:true},{pid:22,bundleId:center,active:true}],
 trusted:async()=>true,
 sleep:async()=>{},
 snapshot:async app=>({nodes:app===gb?[
 {role:"AXWindow",path:[0],title},
 {role:"AXList",path:[0,1],title:"Presets"},
 {role:"AXRow",path:[0,1,0],actions:["AXPress"],title:"Warm pad"},
 {role:"AXButton",path:[0,2],title:"Preset",value:preset},
 {role:"AXSlider",path:[0,3],title:"Attack",value:5}
 ]:[{role:"AXStaticText",title:"MPC 3 Beats"},{role:"AXTextField",value:"private account"}],truncated:false}),
 press:async(id,target)=>{assert.equal(id,gb);assert.deepEqual(target.path,[0,1,0]);preset="Warm pad"},
 measurePlayback:async(id,play)=>{await play();return {pid:21,aboveThreshold:10}}
 }});
 backend.openVirtualOutput=()=>({send:b=>sent.push(b),close:()=>{}});
 assert.equal((await call("inmusic_status")).path,undefined);
 assert.ok((await call("inmusic_inventory")).instruments.length);
 assert.ok((await call("inmusic_setup_plan")).steps.length);
 assert.ok((await call("inmusic_verify_setup")).pending.length);
 await call("inmusic_open");assert.equal(opened,1);
 assert.deepEqual((await call("inmusic_visible_products")).products,["MPC 3 Beats"]);
 assert.ok((await call("mpc3_status")).mpc3);
 assert.equal((await call("mpc3_detect_edition")).edition,"beats");
 assert.equal((await call("mpc3_verify_mapping")).verified,false);
 for(const daw of ["garageband","mpc3","live","logic","fl","cubase"])assert.equal((await call("akai_daw_profile",{daw})).dispatch,false);
 assert.equal((await call("sic_status")).registered,true);
 assert.equal((await call("sic_search_presets",{query:"warm"})).presets[0].name,"Warm pad");
 const q={window:title,preset:"Warm pad"};
 assert.equal((await call("sic_load_preset",{...q,expected:"Piano"})).loaded,"Warm pad");
 assert.equal((await call("sic_parameters")).parameters[0].value,5);
 assert.equal((await call("sic_verify_sound",q)).selected,true);
 assert.equal((await call("sic_audition",{...q,isolated:true})).measured,true);
 assert.deepEqual(sent.slice(0,2),[[144,60,36],[128,60,0]]);
});
