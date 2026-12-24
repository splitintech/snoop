// Qualification evidence is local to a supervised run. Do not record port names,
// project paths, arbitrary UI labels, MIDI values, or vendor account details.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { runningApps, snapshot } from "@snoop/ax";
import { setTimeout as wait } from "node:timers/promises";
import { identify } from "./phase9/devices.mjs";

export function performanceEvidence(events, padChannel = 10) {
  assert.ok(Number.isInteger(padChannel) && padChannel >= 1 && padChannel <= 16);
  const notes = events.filter(({ bytes: [s, , v] }) => s >> 4 === 9 && v > 0);
  const pads = notes.filter(({ bytes: [s] }) => (s & 15) + 1 === padChannel);
  const keys = notes.filter((n) => (n.bytes[0] & 15) + 1 !== padChannel);
  assert.ok(pads.length && keys.length, "Play keys and pads on distinct channels.");
  const released = (n) =>
    events.some(
      (e) =>
        e.seconds >= n.seconds &&
        e.bytes[1] === n.bytes[1] &&
        (e.bytes[0] === n.bytes[0] - 16 || (e.bytes[0] === n.bytes[0] && e.bytes[2] === 0)),
    );
  assert.ok(pads.some(released) && keys.some(released), "Missing note releases.");
  const velocities = new Set(keys.map((e) => e.bytes[2])).size;
  assert.ok(velocities > 1, "Play keys at different velocities.");
  const controls = events.filter(({ bytes: [s] }) => s >> 4 === 11);
  const down = controls.findIndex(({ bytes: [, c, v] }) => c === 64 && v >= 64);
  assert.ok(
    down >= 0 && controls.slice(down + 1).some(({ bytes: [, c, v] }) => c === 64 && v < 64),
    "Press and release sustain.",
  );
  assert.ok(
    controls.some(({ bytes: [, c, v] }) => c === 1 && v),
    "Move modulation.",
  );
  assert.ok(
    controls.some(({ bytes: [, c] }) => c !== 64 && c !== 1 && c < 120),
    "Move a MIDI CC knob.",
  );
  assert.ok(
    events.some(({ bytes: [s, l, h] }) => s >> 4 === 14 && (l !== 0 || h !== 64)),
    "Move pitch bend.",
  );
  return {
    pads: pads.length,
    keys: keys.length,
    velocities,
    sustain: true,
    modulation: true,
    control: true,
    pitchBend: true,
  };
}
export function verifyTransport(controls) {
  assert.ok(!controls.truncated);
  assert.deepEqual(
    controls.actions.map((a) => a.action),
    ["play", "stop", "record", "stop"],
    "Press Play, Stop, Record, Stop once each. Configure --bindings for custom CC or note buttons.",
  );
}
export function verifyExpression(raw, song) {
  const channels = new Map();
  for (const p of song.parts) {
    if (p.kind === "midi" && p.expression?.length)
      channels.set(p.channel, [...(channels.get(p.channel) ?? []), ...p.expression]);
  }
  const expected = new Map();
  for (const {
    seconds,
    bytes: [s, a, b],
  } of raw.events) {
    if (![11, 14].includes(s >> 4)) continue;
    const c = s & 15,
      tick = Math.round((seconds * song.ppq * raw.bpm) / 60);
    if (!expected.has(c)) expected.set(c, []);
    expected
      .get(c)
      .push(
        s >> 4 === 11
          ? { type: "cc", tick, controller: a, value: b }
          : { type: "bend", tick, value: a + (b << 7) - 8192 },
      );
  }
  const normalize = (streams) => {
    for (const stream of streams.values())
      stream.sort((a, b) => a.tick - b.tick || (a.controller ?? 128) - (b.controller ?? 128));
    return streams;
  };
  assert.deepEqual(normalize(channels), normalize(expected), "Lost MIDI expression during export.");
}

export function compatible(version, minimum) {
  for (const v of [version, minimum]) assert.match(v, /^\d{1,5}(?:\.\d{1,5}){0,4}$/);
  const a = version.split(".").map(Number),
    b = minimum.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const delta = (a[i] ?? 0) - (b[i] ?? 0);
    if (delta) return delta > 0;
  }
  return true;
}

export async function checkControllerVersions(term, appVersion) {
  const version = async (name) => {
    const value = (await term.question(name + " version (numbers and dots only)? ")).trim();
    assert.ok(compatible(value, "0") && !/^0(?:\.0)*$/.test(value));
    return value;
  };
  const firmware = await version("Installed controller firmware shown by the MPK");
  const minimumFirmware = await version("Required firmware according to this driver or control script");
  const minimumApp = await version("Minimum supported application");
  assert.ok(
    compatible(firmware, minimumFirmware) && compatible(appVersion, minimumApp),
    "Update the incompatible app or firmware before testing.",
  );
  return {
    appVersion,
    firmware,
    minimumApp,
    minimumFirmware,
    source: "operator supplied firmware and compatibility requirements",
  };
}

export async function measureProfile(call, term, daw, report, { extended = false } = {}) {
  const profile = await call("akai_daw_profile", { daw });
  assert.ok(profile.readyForTest, "Run one application, grant Accessibility and connect one controller.");
  let settings = profile.settings;
  if (extended) {
    assert.equal(
      await term.question(
        "Open " + profile.name + " controller settings and expose the mapped control surface. Type CHECK. ",
      ),
      "CHECK",
    );
    settings = (await call("akai_daw_profile", { daw })).settings;
    assert.ok(
      settings?.observed && settings.matchingAssignments > 0 && !settings.conflict,
      "Cannot prove an unambiguous MPK assignment from this DAW's controller settings.",
    );
  }
  const versions = await checkControllerVersions(term, profile.application.version);
  const software = await term.question(
    "Installed driver or controller script version (numbers and dots, or BUILTIN)? ",
  );
  assert.ok(software === "BUILTIN" || compatible(software, "0"));
  if (daw === "garageband") assert.notEqual(software, "BUILTIN", "Confirm the installed control script version.");
  assert.equal(
    await term.question(
      "Confirm a disposable session, isolated output, no other MIDI input, red DAW preset and " +
        profile.setup +
        " Type READY. ",
    ),
    "READY",
  );
  const padChannel = Number(process.env.SNOOP_MPK_PAD_CHANNEL ?? 10);
  const controls = extended ? [...profile.test, "plugin", "controls"] : profile.test;
  let last;
  for (const control of controls) {
    const action =
      {
        keys: "play and release one key",
        pads: "strike and release one pad",
        track: "select another track",
        mute: "toggle mute",
        knob: "move one Q-Link or Smart Control",
        plugin: "switch to Plugin and turn one knob",
        controls: "use one Software Control button",
      }[control] ?? control;
    assert.equal(
      await term.question(
        "Type ARM and bring " + profile.name + " to front in five seconds. After the cue, " + action + " once. ",
      ),
      "ARM",
    );
    await wait(5000);
    console.log("Measure in 2 seconds. Perform one gesture in the next 7 seconds.");
    last = await call("akai_listen_controls", { measurement: { daw, control, padChannel }, ms: 7000 });
    assert.ok(last.passed.includes(control));
  }
  assert.ok(last.verified && controls.every((c) => last.passed.includes(c)) && last.version === versions.appVersion);
  const matrix = { daw, ...versions, software, settings, measurements: last.passed, verified: last.verified };
  if (extended) {
    const pins = await call("akai_detect_mpk");
    const key = pins.ports.find((p) => p.kind === "midi").inputs[0];
    const original = await identify(key);
    assert.equal(await term.question("Stop playback and release all keys. With the MPK unplugged, type OUT. "), "OUT");
    assert.equal((await call("akai_detect_mpk")).found, false);
    assert.ok(!(await call("akai_daw_profile", { daw })).observations.verified);
    assert.equal(await term.question("Reconnect the same device. Type IN. "), "IN");
    assert.deepEqual(await identify(key), original);
    assert.ok((await call("akai_daw_profile", { daw })).readyForTest);
    matrix.reconnected = true;
    matrix.switching = await playbackSwitch(term);
  }
  report("Controller compatibility", matrix);
  return matrix;
}

const playState = async (proc) => {
  const { nodes, truncated } = await snapshot(proc.bundleId, { maxNodes: 9000, maxDepth: 30 });
  assert.ok(!truncated);
  const controls = nodes.filter(
    (n) =>
      /^(AXCheckBox|AXButton)$/.test(n.role) &&
      [n.title, n.description, n.identifier].some((x) => /^play$/i.test(x ?? "")),
  );
  assert.equal(controls.length, 1, "Expose one readable Play button.");
  const v = String(controls[0].value ?? controls[0].selected);
  assert.match(v, /^(true|1|on|playing|false|0|off|stopped)$/i);
  return /^(true|1|on|playing)$/i.test(v);
};
async function playbackSwitch(term) {
  assert.equal(
    await term.question(
      "Start playback in one disposable DAW, leave a second stopped. Type SWITCH, focus the playing DAW within five seconds and switch to the stopped DAW at the cue. ",
    ),
    "SWITCH",
  );
  await wait(5000);
  const apps = (await runningApps()).filter(
    (a) =>
      /^(GarageBand|MPC(?: 3)?(?: Beats)?|Logic Pro|Live|Ableton Live.*|FL Studio.*|Cubase.*)$/i.test(a.name) &&
      a.bundleId,
  );
  const playing = apps.filter((a) => a.active),
    idle = apps.filter((a) => !a.active);
  assert.ok(playing.length === 1 && idle.length === 1, "Keep exactly two supported DAWs open.");
  const a = playing[0],
    b = idle[0];
  assert.ok((await playState(a)) && !(await playState(b)));
  console.log("Switch now. Leave both transports unchanged.");
  await wait(5000);
  const next = await runningApps();
  assert.ok(next.some((p) => p.pid === b.pid && p.active) && next.some((p) => p.pid === a.pid && !p.active));
  assert.ok((await playState(a)) && !(await playState(b)), "Unexpected cross-application transport change.");
  assert.equal(await term.question("Stop playback in both apps and type STOP. "), "STOP");
  assert.ok(!(await playState(a)) && !(await playState(b)));
  return { checked: true, pair: [a.bundleId, b.bundleId] };
}

export async function withAkai(root, fn) {
  const { createAkaiRegistry } = await import(
    process.env.SNOOP_VERIFIED_RUNTIME
      ? pathToFileURL(join(process.env.SNOOP_VERIFIED_RUNTIME, "node_modules/@snoop/akai-mcp/dist/snoop/index.js")).href
      : "@snoop/akai-mcp"
  );
  const registry = createAkaiRegistry({ env: { SNOOP_AKAI_DIR: root } });
  try {
    return await fn(async (name, input = {}) => {
      const t = registry.tools.find((t) => t.name === name);
      assert.ok(t);
      return t.run(t.input.parse(input));
    });
  } finally {
    registry.close();
  }
}

export const digest = (data) => createHash("sha256").update(data).digest("hex");
