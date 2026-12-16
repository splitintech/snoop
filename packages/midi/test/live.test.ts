import assert from "node:assert/strict";
import { test } from "node:test";
import { demoSong } from "@snoop/song";
import {
  coreMidi,
  matchPort,
  MidiOut,
  openVirtualOutput,
  play,
  scheduleSong,
  startCapture,
  takeToNotes,
  type MidiBackend,
  type RawTake,
} from "../src/index.js";

function fakeOutput() {
  const sent: number[][] = [];
  let closed = false;
  return { sent, raw: { send: (b: number[]) => sent.push(b), close: () => void (closed = true) }, closed: () => closed };
}

test("ports match by exact name or one case-insensitive part", () => {
  const ports = ["MPK Mini IV MIDI Port", "MPK Mini IV DAW Port", "IAC Driver Bus 1"];
  assert.equal(matchPort("IAC Driver Bus 1", ports), "IAC Driver Bus 1");
  assert.equal(matchPort("mpk mini iv midi", ports), "MPK Mini IV MIDI Port");
  assert.throws(() => matchPort("mpk", ports), /several/);
  assert.throws(() => matchPort("launchpad", ports), /No MIDI port matches/);
});

test("panic silences sounding notes and resets every channel; close always panics", () => {
  const { sent, raw, closed } = fakeOutput();
  const out = new MidiOut(raw);
  out.noteOn(0, 60, 100);
  out.noteOn(9, 36, 110);
  out.noteOn(0, 64, 100);
  out.noteOff(0, 64);
  assert.equal(out.sounding, 2);
  sent.length = 0;
  out.close();
  assert.deepEqual(sent.slice(0, 2).sort(), [[0x80, 60, 0], [0x89, 36, 0]].sort());
  assert.equal(sent.length, 2 + 16 * 4);
  assert.deepEqual(sent.slice(2, 6), [[0xb0, 64, 0], [0xb0, 120, 0], [0xb0, 123, 0], [0xe0, 0, 64]]);
  assert.ok(closed());
  assert.throws(() => out.noteOn(0, 60, 1), /closed/);
});

test("pitch bend and value ranges are clamped", () => {
  const { sent, raw } = fakeOutput();
  const out = new MidiOut(raw);
  out.pitchBend(1, 0);
  out.pitchBend(1, 5);
  out.controlChange(2, 7, 300);
  assert.deepEqual(sent, [[0xe1, 0, 64], [0xe1, 127, 127], [0xb2, 7, 127]]);
  assert.throws(() => out.noteOn(16, 60, 100), RangeError);
});

test("a song schedules note-offs before note-ons at the same moment", () => {
  const messages = scheduleSong(demoSong(), ["bass"]);
  assert.equal(messages.length, 8 * 8 * 2);
  for (let i = 1; i < messages.length; i++) assert.ok(messages[i]!.seconds >= messages[i - 1]!.seconds);
  assert.deepEqual(messages[0]!.bytes, [0x91, 33, 96]);
});

test("playing sends every message in order and ends with a panic", async () => {
  const { sent, raw } = fakeOutput();
  let clock = 0;
  const result = await play(new MidiOut(raw), [
    { seconds: 0, bytes: [0x90, 60, 100] },
    { seconds: 0.5, bytes: [0x80, 60, 0] },
  ], { now: () => clock, wait: async (ms) => void (clock += ms) });
  assert.equal(result, "finished");
  assert.deepEqual(sent.slice(0, 2), [[0x90, 60, 100], [0x80, 60, 0]]);
  assert.equal(sent.length, 2 + 64);
  assert.ok(clock >= 499);
});

test("stopping mid-way sends nothing more and silences the held note", async () => {
  const { sent, raw } = fakeOutput();
  const controller = new AbortController();
  let clock = 0;
  const result = await play(new MidiOut(raw), [
    { seconds: 0, bytes: [0x90, 60, 100] },
    { seconds: 1, bytes: [0x80, 60, 0] },
    { seconds: 2, bytes: [0x90, 62, 100] },
  ], {
    signal: controller.signal,
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
      if (clock > 300) controller.abort();
    },
  });
  assert.equal(result, "stopped");
  assert.deepEqual(sent[0], [0x90, 60, 100]);
  assert.deepEqual(sent[1], [0x80, 60, 0], "the held note is released by the panic");
  assert.ok(!sent.some((b) => b[0] === 0x90 && b[1] === 62));
});

test("a raw take becomes notes with their played timing", () => {
  const take: RawTake = {
    port: "MPK Mini IV MIDI Port",
    startedAt: new Date(0).toISOString(),
    durationSeconds: 3,
    events: [
      { seconds: 0.5, bytes: [0x90, 60, 100] },
      { seconds: 0.75, bytes: [0xb0, 1, 64] },
      { seconds: 1.0, bytes: [0x90, 60, 0] },
      { seconds: 1.5, bytes: [0x91, 64, 80] },
      { seconds: 2.0, bytes: [0x90, 67, 90] },
    ],
  };
  const timing = { ppq: 480, tempos: [{ tick: 0, bpm: 120 }] };
  const { notes, channels, firstNoteSeconds } = takeToNotes(take, timing);
  assert.equal(firstNoteSeconds, 0.5);
  assert.deepEqual(notes, [
    { tick: 480, duration: 480, pitch: 60, velocity: 100 },
    { tick: 1440, duration: 1440, pitch: 64, velocity: 80 },
    { tick: 1920, duration: 960, pitch: 67, velocity: 90 },
  ]);
  assert.deepEqual(channels, [0, 1, 0]);
  assert.equal(takeToNotes(take, timing, { offsetSeconds: 0.5 }).notes[0]!.tick, 0);
  assert.equal(takeToNotes(take, timing, { channel: 1 }).notes.length, 1);
});

test("capture records messages with times from a backend input", () => {
  let deliver: ((b: number[]) => void) | undefined;
  let closed = false;
  const backend = {
    inputs: () => ["MPK Mini IV MIDI Port"],
    openInput: (_name: string, onMessage: (b: number[]) => void) => {
      deliver = onMessage;
      return { close: () => void (closed = true) };
    },
  } as unknown as MidiBackend;
  let clock = 1000;
  const capture = startCapture("mpk mini iv midi", backend, () => clock);
  clock = 1250;
  deliver!([0x90, 60, 100]);
  clock = 1500;
  const take = capture.stop();
  assert.ok(closed);
  assert.equal(take.port, "MPK Mini IV MIDI Port");
  assert.deepEqual(take.events, [{ seconds: 0.25, bytes: [0x90, 60, 100] }]);
  assert.equal(take.durationSeconds, 0.5);
  assert.equal(capture.stop(), take, "stopping twice returns the same take");
});

test("CoreMIDI loopback through a virtual port", { skip: process.platform !== "darwin" || process.env.SNOOP_SKIP_LIVE_MIDI === "1" }, async () => {
  const name = `Snoop Test ${process.pid}`;
  const out = openVirtualOutput(name);
  try {
    let port: string | undefined;
    for (let i = 0; i < 40 && !port; i++) {
      port = coreMidi().inputs().find((p) => p.includes(name));
      if (!port) await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(port, "the virtual source appears as an input");
    const capture = startCapture(port);
    await new Promise((r) => setTimeout(r, 100));
    out.noteOn(0, 60, 100);
    out.noteOff(0, 60);
    for (let i = 0; i < 40 && capture.count < 2; i++) await new Promise((r) => setTimeout(r, 25));
    const take = capture.stop();
    assert.deepEqual(take.events.map((e) => e.bytes), [[0x90, 60, 100], [0x80, 60, 0]]);
  } finally {
    out.close();
  }
});
