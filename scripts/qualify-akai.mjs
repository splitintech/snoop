import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { midiToSong } from "@snoop/midi";
import { checkTake } from "./phase9/artifacts.mjs";
import { identify, checkReturn } from "./phase9/devices.mjs";
import { performanceEvidence, verifyExpression, verifyTransport } from "./native-evidence.mjs";
import { qualify } from "./qualification.mjs";

await qualify("akai", async ({ call, live, blocked, report }) => {
  const detected = await call("akai_detect_mpk");
  report(
    "MPK mini IV port counts",
    detected.ports.map((p) => [p.kind, p.inputs.length, p.outputs.length]),
  );
  const studio = await call("akai_studio_instruments");
  report("Audio Units", { collection: studio.registered, candidates: studio.candidates.length });
  if (detected.missing.length) return blocked("Missing MPK mini IV ports " + detected.missing.join(", "));
  if (!live) return blocked("Use --live with the keyboard ready to play eight bars at 120 BPM.");
  const port = (kind) => detected.ports.find((p) => p.kind === kind);
  if (port("midi").inputs.length !== 1 || port("controls").inputs.length !== 1 || port("din").outputs.length !== 1)
    return blocked("The controller ports are ambiguous or have the wrong direction.");
  const keys = port("midi").inputs[0],
    buttons = port("controls").inputs[0],
    target = port("din").outputs[0];
  const identity = await identify(keys);
  assert.equal((await identify(buttons)).deviceId, identity.deviceId, "Control input belongs to a different device");
  assert.equal(
    (await identify(target, "outputs")).deviceId,
    identity.deviceId,
    "DIN output belongs to a different device",
  );
  report("CoreMIDI", "Music, Software Control and DIN belong to one connected device");
  console.log(
    "Use varied key velocities and pads on a distinct channel in every bar. Press and release sustain, bend pitch, move modulation and another CC knob. 16 seconds at 120 BPM.",
  );
  await call("akai_start_recording", { port: keys, title: "Eight bars", bpm: 120 });
  await new Promise((r) => setTimeout(r, 16000));
  const take = await call("akai_stop_recording", { grid: 120 });
  const raw = JSON.parse(await readFile(take.raw));
  assert.equal(checkTake(raw, keys), 8);
  report("MIDI performance", performanceEvidence(raw.events, Number(process.env.SNOOP_MPK_PAD_CHANNEL ?? 10)));
  assert.deepEqual(await identify(keys), identity);
  assert.ok(!take.overflow && raw.events.length > 0 && take.notes > 0);
  const count = (song) => song.parts.reduce((n, p) => n + p.notes.length, 0);
  assert.notEqual(take.midi, take.quantized);
  const original = midiToSong(await readFile(take.midi), { id: "original" });
  const groove = midiToSong(await readFile(take.quantized), { id: "groove" });
  verifyExpression(raw, original);
  verifyExpression(raw, groove);
  assert.equal(count(original), take.notes);
  assert.equal(count(groove), take.notes);
  assert.ok(groove.parts.every((p) => p.notes.every((n) => n.tick % 120 === 0)));
  report("Original and quantized take", { notes: take.notes, seconds: take.seconds });
  console.log("Press Play, Stop, Record, Stop once each on the Software Control port.");
  const arg = process.argv.indexOf("--bindings");
  const bindings = arg < 0 ? [] : JSON.parse(process.argv[arg + 1]);
  const controls = await call("akai_listen_controls", { port: buttons, ms: 10000, bindings });
  assert.equal((await identify(buttons)).deviceId, identity.deviceId);
  verifyTransport(controls);
  report("Software Control events", controls.events.length);
  const i = process.argv.indexOf("--return-port");
  if (!process.argv.includes("--din-usb") || i < 0 || !process.argv[i + 1])
    return blocked(
      "DIN untested. Set DINsrc to USB and connect DIN Out to an isolated interface input. Use --din-usb --return-port with that input name.",
    );
  const returned = process.argv[i + 1];
  assert.ok((await call("akai_midi_ports")).inputs.includes(returned));
  assert.ok(!detected.ports.some((p) => p.inputs.includes(returned)), "Use a separate physical return input.");
  const returnId = await identify(returned, "inputs", false);
  assert.notEqual(returnId.deviceId, identity.deviceId, "Use a separate device for DIN return");
  assert.equal((await identify(target, "outputs")).deviceId, identity.deviceId);
  await call("akai_start_recording", { port: returned, bpm: 120, title: "DIN return" });
  try {
    await call("akai_send_din", { port: target, confirmUSB: true, note: 60, velocity: 32, lengthSeconds: 0.2 });
    await new Promise((r) => setTimeout(r, 500));
  } finally {
    await call("akai_midi_panic", { port: target });
  }
  await new Promise((r) => setTimeout(r, 150));
  const returnedTake = await call("akai_stop_recording");
  const loopback = JSON.parse(await readFile(returnedTake.raw));
  assert.equal(loopback.port, returned);
  assert.equal(loopback.overflow, false);
  assert.equal(loopback.disconnected, false);
  const { events } = loopback;
  assert.deepEqual(await identify(keys), identity);
  assert.equal((await identify(target, "outputs")).deviceId, identity.deviceId);
  assert.deepEqual(await identify(returned, "inputs", false), returnId);
  checkReturn(events);
  report("DIN loopback", "Note-on, note-off and all-notes-off received");
});
