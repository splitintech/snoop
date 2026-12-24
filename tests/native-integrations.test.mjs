import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createAkaiRegistry } from "@snoop/akai-mcp";
import { midiToSong, songToMidi } from "@snoop/midi";
import { wave } from "@snoop/song";
import { mapControls, performanceParts } from "../packages/akai-mcp/dist/snoop/live.js";
import { assemble } from "../packages/akai-mcp/dist/snoop/midi.js";
import {
  controlResponse,
  controller,
  profileReadback,
  validateGestures,
  verifyDevice,
} from "../packages/akai-mcp/dist/snoop/controller.js";
import { instrumentTools, ranked } from "../packages/akai-mcp/dist/snoop/instruments.js";
import { eventsOf } from "../packages/garageband-mcp/dist/snoop/gb/midifile.js";
import { compileSequence } from "../packages/garageband-mcp/dist/snoop/gb/music.js";
import { performanceEvidence, verifyExpression, verifyTransport, compatible } from "../scripts/native-evidence.mjs";
import { projectMedia } from "../scripts/supervised.mjs";

const packet = (seconds, ...bytes) => ({ seconds, bytes });
const take = {
  port: "test",
  bpm: 120,
  durationSeconds: 2,
  events: [
    packet(0, 144, 60, 60),
    packet(0.1, 176, 64, 127),
    packet(0.2, 224, 1, 0),
    packet(0.21, 224, 127, 127),
    packet(0.3, 128, 60, 0),
    packet(0.4, 176, 1, 47),
    packet(0.5, 176, 70, 30),
    packet(0.6, 176, 64, 0),
    packet(0.7, 153, 36, 50),
    packet(0.8, 137, 36, 0),
    packet(0.9, 144, 60, 80),
    packet(1.0, 128, 60, 0),
  ],
};
test("MPK qualification requires expression and keeps CC and full bend precision from raw capture to GarageBand", () => {
  assert.equal(performanceEvidence(take.events).keys, 2);
  for (const i of [1, 4, 5, 6, 7, 8, 9, 10]) {
    const reduced = take.events.filter((_, j) => j !== i);
    if (i === 4) continue; // a later release for this key is still present
    assert.throws(() => performanceEvidence(reduced));
  }
  const { parts, length } = performanceParts(take, take.bpm);
  const song = midiToSong(songToMidi(assemble("test", take.bpm, parts, length)), { id: "test" });
  verifyExpression(take, song);
  const messages = compileSequence(eventsOf(song, song.parts[0]), 120);
  assert.deepEqual(
    messages.filter((m) => [176, 224].includes(m.bytes[0])).map((m) => m.bytes),
    take.events.filter((m) => [176, 224].includes(m.bytes[0])).map((m) => m.bytes),
  );
  song.parts[0].expression.pop();
  assert.throws(() => verifyExpression(take, song));
});
test("Software Control requires a Record gesture and recognizes only standard MMC packets", () => {
  const actions = mapControls(
    [
      packet(0, 250),
      packet(1, 252),
      packet(1.5, 240, 1, 2, 3, 4, 247),
      packet(2, 240, 127, 127, 6, 6, 247),
      packet(3, 240, 127, 127, 6, 1, 247),
    ],
    [],
  );
  verifyTransport({ actions, truncated: false });
  assert.throws(() => verifyTransport({ actions: actions.slice(0, 2), truncated: false }));
  assert.equal(
    mapControls([packet(1, 176, 10, 127)], [{ kind: "cc", channel: 1, number: 10, action: "record" }])[0].action,
    "record",
  );
  assert.throws(() => verifyTransport({ actions, truncated: true }));
});
const ports = ["midi", "daw", "plugin", "controls"].map((kind) => ({
  kind,
  inputs: ["MPK mini IV " + kind],
  outputs: [],
}));
const names = ports.flatMap((p) => p.inputs);
const endpoints = names.map((name, i) => ({
  id: i + 1,
  deviceId: 20,
  device: "MPK mini IV",
  deviceBacked: true,
  name,
  online: true,
}));
const node = (title, value, role = "AXSlider", path = [0]) => ({ title, value, path, role });
test("profile identity binds physical ports and rejects virtual duplicates and swapped devices", () => {
  assert.ok(verifyDevice(names, endpoints, ports));
  for (const partial of [
    { deviceBacked: false },
    { deviceId: 99 },
    { online: false },
    { id: 2 },
    { name: "different" },
  ])
    assert.throws(() => verifyDevice(names, [{ ...endpoints[0], ...partial }, ...endpoints.slice(1)], ports));
  assert.throws(() => verifyDevice(names, endpoints, [...ports, ports[0]]));
  assert.ok(compatible("10.4.12", "10.4.9"));
  assert.ok(!compatible("1.9", "2.1.0"));
  assert.throws(() => compatible("unknown", "1.0"));
});
test("gesture measurements reject duplicates and require an observable matching control", () => {
  const q = { control: "pads", padChannel: 10 };
  const gestures = [
    { port: "midi", bytes: [153, 36, 80] },
    { port: "midi", bytes: [137, 36, 0] },
  ];
  assert.equal(validateGestures(q, gestures), "midi");
  assert.throws(() => validateGestures(q, [...gestures, { port: "daw", bytes: [153, 36, 80] }]));
  assert.throws(() => validateGestures(q, gestures.slice(0, 1)));
  assert.throws(() => validateGestures({ ...q, control: "keys" }, gestures));
  assert.ok(controlResponse("play", [node("Play", false, "AXButton")], [node("Play", true, "AXButton")]));
  assert.ok(!controlResponse("stop", [node("Play", false, "AXButton")], [node("Play", true, "AXButton")]));
  assert.ok(!controlResponse("knob", [node("Time", 3)], [node("Time", 8)]));
  assert.ok(controlResponse("knob", [node("Q-Link 1", 0)], [node("Q-Link 1", 4)]));
  assert.ok(!controlResponse("knob", [node("Q-Link 1", 0)], [node("Q-Link 2", 4)]));
  for (const [daw, label] of Object.entries({
    garageband: "MIDI Controller",
    mpc3: "MIDI input",
    live: "Control Surface",
    logic: "Input Port",
    fl: "Controller type",
    cubase: "MIDI Remote",
  })) {
    const field = node(label, "MPK mini IV", "AXPopUpButton");
    const valid = profileReadback(daw, [field]);
    assert.equal(valid.matchingAssignments, 1);
    assert.ok(profileReadback(daw, [field, field]).conflict);
    assert.ok(!profileReadback(daw, [node(label, "Other", "AXPopUpButton")]).matchingAssignments);
  }
});

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), "snoop-native-fixture-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
test("automatic mapping is measured per application and expires when the app or device changes", async (t) => {
  const path = join(await workspace(t), "MPC.app");
  await mkdir(join(path, "Contents"), { recursive: true });
  await writeFile(
    join(path, "Contents", "Info.plist"),
    '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>3.5</string></dict></plist>',
  );
  let pid = 11;
  let control;
  const reads = new Map(),
    before = new Map(),
    after = new Map();
  const backend = {
    inputs: () => names,
    openInput: (port, fn) => {
      reads.set(port, fn);
      return { close: () => reads.delete(port) };
    },
  };
  const nodes = [
    node("Play", false, "AXButton", [1]),
    node("Track number", 1, "AXStaticText", [2]),
    node("Mute", false, "AXButton", [3]),
    node("Q-Link", 0, "AXSlider", [4]),
  ];
  const sys = {
    runningApps: async () => [{ pid, path, bundleId: "com.fixture.mpc", active: true }],
    trusted: async () => true,
    endpoints: async () => endpoints,
    status: async () => ({ bundleId: "com.fixture.mpc" }),
    measurePlayback: async (_, listen) => {
      await listen();
      return { pid, aboveThreshold: 1320 };
    },
    snapshot: async () => ({ nodes: structuredClone(nodes), truncated: false }),
    sleep: async () => {
      if (control === "keys" || control === "pads") {
        const status = control === "keys" ? 144 : 153;
        reads.get(names[0])([status, 60, 60]);
        reads.get(names[0])([status - 16, 60, 0]);
      } else {
        reads.get(names[1])([176, 10, 127]);
        const index = { play: 0, stop: 0, track: 1, mute: 2, knob: 3 }[control];
        const n = nodes[index];
        before.set(control, n.value);
        n.value = typeof n.value === "boolean" ? !n.value : n.value + 1;
        after.set(control, n.value);
      }
    },
  };
  const monitor = controller(
    sys,
    () => backend,
    () => ({ ports }),
  );
  assert.equal((await monitor.status("mpc3")).verified, false);
  for (control of ["keys", "pads", "play", "stop", "track", "mute", "knob"]) {
    const result = await monitor.observe({ control, padChannel: 10, daw: "mpc3" }, 3000);
    assert.equal(result.verified, control === "knob");
    assert.equal(reads.size, 0);
  }
  assert.equal((await monitor.status("garageband")).verified, false);
  assert.equal(before.get("mute"), false);
  assert.equal(after.get("mute"), true);
  pid++;
  assert.equal((await monitor.status("mpc3")).verified, false);
});

test("studio ranking, readback-bound recall and measured receipts remain scoped to one AU instance", async () => {
  const q = { window: "Studio Instrument Collection", preset: "Bass" };
  const rankedPresets = ranked(["Soft keys", "Jazz Bass 95 BPM Intro", "Jazz Bass 140 BPM"], "", {
    role: "Bass",
    genre: "Jazz",
    tempo: 96,
    arrangement: "Intro",
  });
  assert.deepEqual(rankedPresets[0].reasons, ["role", "genre", "arrangement", "tempo"]);
  const nodes = [
    node(q.window, undefined, "AXWindow", [1]),
    node("Preset", q.preset, "AXButton", [1, 0]),
    node("Attack", 5, "AXSlider", [1, 1]),
  ];
  const backend = { openVirtualOutput: () => ({ send: () => {}, close: () => {} }) };
  const sys = {
    trusted: async () => true,
    runningApps: async () => [{ bundleId: "com.apple.garageband10", pid: 7, active: true }],
    snapshot: async () => ({ nodes: structuredClone(nodes), truncated: false }),
    inspect: async () => ({ min: 0, max: 10, value: nodes[2].value, settable: ["AXValue"] }),
    setValue: async (_app, _target, v) => {
      nodes[2].value = v;
    },
    measurePlayback: async (app, play) => {
      await play();
      return { pid: 7, app, aboveThreshold: 1200, peak: 0.02 };
    },
    sleep: async () => {},
  };
  const tools = instrumentTools(sys, backend);
  const invoke = (name, args) => {
    const tool = tools.find((t) => t.name === name);
    return tool.run(tool.input.parse(args));
  };
  const load = (v) => invoke("sic_load_preset", { ...q, expected: q.preset, settings: [{ name: "Attack", value: v }] });
  assert.equal((await load(7)).restored, 1);
  assert.equal(nodes[2].value, 7);
  await assert.rejects(load(11));
  assert.equal(nodes[2].value, 7);
  assert.ok(!(await invoke("sic_verify_sound", q)).measured);
  await invoke("sic_audition", { ...q, isolated: true });
  assert.ok((await invoke("sic_verify_sound", q)).measured);
  nodes[2].value = 8;
  assert.ok(!(await invoke("sic_verify_sound", q)).measured);
  nodes[1].value = undefined;
  await assert.rejects(invoke("sic_audition", { ...q, isolated: true }));
  await invoke("sic_audition", { ...q, isolated: true, confirmOpaque: true });
  const manual = await invoke("sic_verify_sound", { ...q, confirmOpaque: true });
  assert.ok(manual.measured && !manual.selected && manual.ownerAssisted);
});

test("XPJ qualification matches both referenced media streams, rejecting unrelated files and external links", async (t) => {
  const root = await workspace(t),
    file = join(root, "Qualification.xpj");
  const dir = "Qualification_[ProjectData]";
  await mkdir(join(root, dir));
  const registry = createAkaiRegistry({ env: { SNOOP_AKAI_DIR: root } });
  t.after(() => registry.close());
  const call = (name, q) => {
    const h = registry.tools.find((t) => t.name === name);
    return h.run(h.input.parse(q));
  };
  const names = ["A.wav", "B.wav"];
  const waves = names.map((_, i) => wave(Buffer.alloc((i + 1) * 4096)));
  for (const [i, name] of names.entries()) {
    await writeFile(join(root, dir, name), waves[i]);
    await writeFile(join(root, name), waves[i]);
  }
  const bundle = { folder: root, audio: names.map((file) => ({ file })) };
  const save = async (files) =>
    writeFile(file, JSON.stringify({ FileList: { File: files.map((n) => dir + "/" + n) } }));
  await save(names);
  assert.equal((await projectMedia(call, file, bundle)).length, 2);
  await save(["A.wav"]);
  await assert.rejects(projectMedia(call, file, bundle));
  await symlink(join(root, "B.wav"), join(root, dir, "B-linked.wav"));
  await save(["A.wav", "B-linked.wav"]);
  await assert.rejects(projectMedia(call, file, bundle));
});
