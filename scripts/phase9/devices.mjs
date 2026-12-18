import { callHelper } from "@snoop/ax";
import { coreMidi } from "@snoop/midi";
import assert from "node:assert/strict";

// RtMidi and the helper enumerate the same CoreMIDI endpoints. Reject any
// ambiguous or changing inventory instead of guessing a similarly named port.
export function matchEndpoint(port, names, endpoints, requireMPK = true) {
  assert.equal(names.length, endpoints.length, "CoreMIDI inventory changed");
  assert.equal(names.filter((n) => n === port).length, 1, "Expected one exact MIDI port");
  const item = endpoints[names.indexOf(port)];
  assert.ok(item.deviceBacked && item.id && item.deviceId && item.online, "A connected device-backed port is required");
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const display = norm(item.name),
    requested = norm(port);
  assert.ok(
    display &&
      (display === requested || norm(item.device) + display === requested || norm(item.device) + requested === display),
    "MIDI endpoint identity changed",
  );
  if (requireMPK) assert.match(norm(item.device), /mpkmini(iv|4)(?![0-9])/, "Expected an MPK mini IV device");
  return { id: item.id, deviceId: item.deviceId };
}

export async function identify(port, direction = "inputs", requireMPK = true) {
  assert.ok(["inputs", "outputs"].includes(direction));
  const midi = coreMidi();
  const before = midi[direction]();
  const list = await callHelper({ command: "midiEndpoints" }, { env: {} });
  assert.deepEqual(before, midi[direction](), "MIDI ports changed during identification");
  return matchEndpoint(port, before, list[direction], requireMPK);
}

export function checkReturn(events) {
  const start = events.findIndex((e) => e.bytes[0] === 144 && e.bytes[1] === 60 && e.bytes[2] === 32);
  assert.ok(start >= 0, "DIN return needs the test note and velocity");
  const end = events.findIndex(
    (e, i) => i > start && e.bytes[1] === 60 && (e.bytes[0] === 128 || (e.bytes[0] === 144 && e.bytes[2] === 0)),
  );
  assert.ok(end > start && events[end].seconds > events[start].seconds, "DIN return needs a later note release");
  for (let channel = 0; channel < 16; channel++) {
    for (const cc of [64, 120, 123]) {
      assert.ok(
        events.some((e, i) => i > end && e.bytes[0] === 176 + channel && e.bytes[1] === cc && e.bytes[2] === 0),
        "Missing DIN panic on channel " + (channel + 1),
      );
    }
  }
}
