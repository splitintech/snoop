// Passive USB-only supervision. No MIDI destinations, DAW commands, DIN output or TCC prompts.
import assert from "node:assert/strict";
import { createAkaiRegistry } from "@snoop/akai-mcp";
import { coreMidi, midiToSong } from "@snoop/midi";
import { identify } from "./phase9/devices.mjs";
import { performanceEvidence, verifyExpression, verifyTransport } from "./native-evidence.mjs";
import { checkTake } from "./phase9/artifacts.mjs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
const root = await mkdtemp(join(tmpdir(), "snoop-usb-"));
const backend = coreMidi(),
  registry = createAkaiRegistry({ backend, env: { SNOOP_AKAI_DIR: root } });
const call = async (name, q = {}) => {
  const t = registry.tools.find((t) => t.name === name);
  return t.run(t.input.parse(q));
};
async function main() {
  const device = await call("akai_detect_mpk");
  const ids = [];
  const port = (k) => device.ports.find((p) => p.kind === k);
  for (const p of device.ports)
    for (const dir of p.kind === "din" ? ["outputs"] : ["inputs", "outputs"]) {
      assert.equal(p[dir].length, 1, "Missing or ambiguous MPK " + p.kind + " " + dir);
      ids.push(await identify(p[dir][0], dir));
    }
  assert.equal(new Set(ids.map((i) => i.deviceId)).size, 1);
  console.log("Verified nine USB endpoints on one physical MPK mini IV. DIN cable untested.");
  if (!process.argv.includes("--live")) return;
  const keys = port("midi").inputs[0],
    control = port("controls").inputs[0];
  console.log(
    "ARMED. Press a key to cue the take. Use keys with varied velocities, pads on a distinct channel, press/release sustain, pitch bend, modulation and another CC knob.",
  );
  const arg = process.argv.indexOf("--bindings");
  const bindings = arg < 0 ? [] : JSON.parse(process.argv[arg + 1]);
  const monitors = [],
    countsByInput = {};
  const timer = new AbortController();
  let ready;
  try {
    const armed = new Promise((resolve) => {
      for (const p of device.ports) {
        if (!p.inputs.length) continue;
        const count = (countsByInput[p.kind] = { notes: 0, controls: 0, transport: 0 });
        monitors.push(
          backend.openInput(
            p.inputs[0],
            (bytes) => {
              if ((bytes[0] & 240) === 144 && bytes[2]) {
                count.notes++;
                if (p.kind === "midi") resolve(true);
              }
              if ((bytes[0] & 240) === 176) count.controls++;
              if ([250, 251, 252].includes(bytes[0])) count.transport++;
            },
            { timing: true },
          ),
        );
      }
    });
    ready = await Promise.race([armed, wait(300000, false, { signal: timer.signal })]);
  } finally {
    timer.abort();
    for (const m of monitors) m.close();
    console.log("Cue activity by USB input", JSON.stringify(countsByInput));
  }
  if (!ready) {
    console.log(
      "No note received during the five-minute window on the music port. Capture and transport remain unverified.",
    );
    process.exitCode = 2;
    return;
  }
  await call("akai_start_recording", { port: keys, bpm: 120, title: "USB check" });
  console.log("CAPTURING 16 seconds at 120 BPM");
  const watch = call("akai_listen_controls", { port: control, ms: 30000, bindings }).then(
    (r) => ({ r }),
    (e) => ({ e }),
  );
  await wait(16000);
  console.log("TRANSPORT. Press Play, Stop, Record, Stop once each.");
  const take = await call("akai_stop_recording", { grid: 120 });
  const raw = JSON.parse(await readFile(take.raw, "utf8"));
  assert.deepEqual(await identify(keys), ids[0]);
  const status = raw.events.map((e) => e.bytes[0] & 240);
  const bars = new Set(
    raw.events
      .filter((e) => (e.bytes[0] & 240) === 144 && e.bytes[2] && e.seconds < 16)
      .map((e) => Math.floor(e.seconds / 2)),
  ).size;
  const counts = {
    seconds: take.seconds,
    notes: take.notes,
    bars,
    cc: status.filter((b) => b === 176).length,
    bends: status.filter((b) => b === 224).length,
    sustain: raw.events.filter((e) => (e.bytes[0] & 240) === 176 && e.bytes[1] === 64).length,
    velocities: new Set(raw.events.filter((e) => (e.bytes[0] & 240) === 144 && e.bytes[2]).map((e) => e.bytes[2])).size,
  };
  console.log(JSON.stringify(counts));
  const { r: controls, e } = await watch;
  if (e) throw e;
  const actions = controls.actions.map((a) => a.action);
  console.log(
    "Control input",
    JSON.stringify({
      actions,
      total: controls.events.length,
      types: [...new Set(controls.events.map((e) => e.action))],
    }),
  );
  assert.equal((await identify(control)).deviceId, ids[0].deviceId);
  assert.equal(checkTake(raw, keys), 8);
  console.log(
    "Expressive performance",
    performanceEvidence(raw.events, Number(process.env.SNOOP_MPK_PAD_CHANNEL ?? 10)),
  );
  for (const path of [take.midi, take.quantized]) {
    const song = midiToSong(await readFile(path), { id: "check" });
    assert.equal(song.parts.flatMap((p) => p.notes).length, take.notes);
    verifyExpression(raw, song);
    if (path === take.quantized) assert.ok(song.parts.every((p) => p.notes.every((n) => n.tick % 120 === 0)));
  }
  assert.notEqual(take.midi, take.quantized);
  console.log("Verified raw and quantized takes.");
  verifyTransport(controls);
  console.log("Verified USB transport.");
}
try {
  await main();
} finally {
  registry.close();
  await rm(root, { recursive: true, force: true });
}
