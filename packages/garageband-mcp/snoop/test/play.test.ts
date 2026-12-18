// Live MIDI, recording and MIDI files: visualfart's sequence compiler on @snoop/midi, played into a
// virtual port on a fake clock, and the timed messages sent to the helper for recording.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compileSequence, makeBeatClock, mergeLayers, parseNote } from "../gb/music.js";
import { connect, PROJECT } from "./harness.js";

const isPanic = (bytes: number[]) => (bytes[0]! & 0xf0) === 0xb0 && bytes[1] === 123;

test("notes are read as names, drum names or numbers", () => {
  assert.equal(parseNote("C4"), 60);
  assert.equal(parseNote("F#3"), 54);
  assert.equal(parseNote("bb2"), 46);
  assert.equal(parseNote("kick"), 36);
  assert.equal(parseNote(127), 127);
  assert.throws(() => parseNote("H2"), /Cannot read the note/);
  assert.throws(() => parseNote(128), /out of range/);
  assert.throws(() => parseNote("G#9"), /outside the MIDI range/);
});

test("a tempo ramp is integrated exactly", () => {
  const clock = makeBeatClock(120, [{ beat: 4, bpm: 120 }, { beat: 8, bpm: 60, ramp: true }]);
  assert.equal(clock(4), 2000);
  // 4 beats gliding from 120 to 60 BPM: (60000 / k) ln(60 / 120) with k = -15 BPM per beat.
  assert.ok(Math.abs(clock(8) - (2000 + (60_000 / -15) * Math.log(0.5))) < 1e-6);
  assert.ok(Math.abs(clock(9) - clock(8) - 1000) < 1e-6, "60 BPM after the ramp");
});

test("sequences compile to note, CC and bend messages in playing order", () => {
  const messages = compileSequence(
    [
      { notes: ["C4", "E4"], startBeat: 0, durationBeats: 1, velocity: 90 },
      { note: "C4", startBeat: 1, durationBeats: 1, channel: 2 },
      { cc: { controller: 74, value: 0, endValue: 127 }, startBeat: 0, durationBeats: 1 },
      { bend: { value: 1 }, startBeat: 2, durationBeats: 1 },
    ],
    120,
  );
  const notesAt = (status: number) => messages.filter((m) => m.bytes[0] === status).map((m) => [m.seconds, m.bytes[1]]);
  assert.deepEqual(notesAt(0x90), [
    [0, 60],
    [0, 64],
  ]);
  assert.deepEqual(notesAt(0x91), [[0.5, 60]]);
  assert.deepEqual(notesAt(0x80), [
    [0.495, 60],
    [0.495, 64],
  ]);
  const ramp = messages.filter((m) => m.bytes[0] === 0xb0);
  assert.equal(ramp.length, 26, "a 500 ms ramp in 20 ms steps");
  assert.deepEqual([ramp[0]!.bytes[2], ramp.at(-1)!.bytes[2]], [0, 127]);
  assert.deepEqual(messages.find((m) => m.bytes[0] === 0xe0)?.bytes, [0xe0, 0x7f, 0x7f]);
  for (let i = 1; i < messages.length; i++) assert.ok(messages[i]!.seconds >= messages[i - 1]!.seconds);
  assert.throws(() => compileSequence([{ startBeat: 0, durationBeats: 1 }], 120), /needs a note/);
});

test("layers are merged on their own channels", () => {
  const merged = mergeLayers([
    { name: "bass", channel: 2, events: [{ note: "E2", startBeat: 0, durationBeats: 1 }] },
    { events: [{ note: "kick", startBeat: 0, durationBeats: 1, channel: 10 }] },
  ]);
  assert.deepEqual(merged.map((e) => e.channel), [2, 10]);
});

test("gb_play_notes plays notes in turn on the virtual port and always ends with a panic", async () => {
  const { client, fake } = await connect({state:PROJECT});
  const result = await client.call<{ ending: string; notes: number; seconds: number }>("gb_play_notes", { notes: ["C4", "D4"], durationMs: 250, gapMs: 50 });
  assert.deepEqual(result, { ending: "finished", seconds: 0.55, notes: 2 });
  const notes = fake.sent.filter((m) => !isPanic(m.bytes) && [0x90, 0x80].includes(m.bytes[0]!));
  assert.deepEqual(notes.slice(0, 4).map((m) => m.bytes), [
    [0x90, 60, 100],
    [0x80, 60, 0],
    [0x90, 62, 100],
    [0x80, 62, 0],
  ]);
  assert.ok(notes[2]!.ms >= 300, "the second note waits for the first and the gap");
  assert.ok(fake.sent.some((m) => isPanic(m.bytes)), "all notes off is sent at the end");
  await client.close();
});

test("gb_play_chord, gb_send_cc and gb_pitch_bend send what they say", async () => {
  const { client, fake } = await connect({state:PROJECT});
  await client.call("gb_play_chord", { notes: ["C4", "E4", "G4"], channel: 3 });
  assert.deepEqual(fake.sent.slice(0, 3).map((m) => m.bytes), [
    [0x92, 60, 100],
    [0x92, 64, 100],
    [0x92, 67, 100],
  ]);
  fake.sent.length = 0;
  await client.call("gb_send_cc", { controller: 64, value: 127 });
  await client.call("gb_pitch_bend", { value: 0 });
  assert.deepEqual(fake.sent.map((m) => m.bytes), [
    [0xb0, 64, 127],
    [0xe0, 0, 64],
  ]);
  await client.close();
});

test("gb_play_sequence plays events or layers, not both, and refuses very long ones", async () => {
  const { client } = await connect({state:PROJECT});
  const played = await client.call<{ notes: number; beats: number }>("gb_play_sequence", {
    tempo: 90,
    layers: [{ events: [{ note: "kick", startBeat: 0, durationBeats: 1 }] }, { channel: 2, events: [{ note: "E2", startBeat: 1, durationBeats: 2 }] }],
  });
  assert.deepEqual([played.notes, played.beats], [2, 3]);
  const event = { note: "C4", startBeat: 0, durationBeats: 1 };
  assert.match(await client.fail("gb_play_sequence", { events: [event], layers: [{ events: [event] }] }), /either events or layers/);
  assert.match(await client.fail("gb_play_sequence", { tempo: 60, events: [{ ...event, startBeat: 700 }] }), /limit is 600 s/);
  await client.close();
});

test("gb_all_notes_off silences the port", async () => {
  const { client, fake } = await connect({state:PROJECT});
  await client.call("gb_send_cc", { controller: 1, value: 64 });
  fake.sent.length = 0;
  assert.deepEqual(await client.call("gb_all_notes_off"), { stopped: false, silenced: true });
  assert.equal(fake.sent.filter((m) => isPanic(m.bytes)).length, 16, "every channel");
  await client.close();
});

test("gb_midi_info reads a file's tempo, parts and events, which gb_play_midi_file then plays", async () => {
  const { client } = await connect({state:PROJECT});
  const { midi } = await client.call<{ midi: string }>("gb_create_midi", {
    title: "Info",
    tempo: 100,
    tracks: [
      { name: "Keys", program: 4, notes: [{ pitch: "C4", start: 0, duration: 1 }, { pitch: "E4", start: 1, duration: 1 }] },
      { name: "Drums", drums: true, notes: [{ pitch: 36, start: 0, duration: 0.5 }] },
    ],
  });
  const info = await client.call<{ tempo: number; parts: { part: number; name: string; notes: number; drums?: boolean }[]; lengthBeats: number }>("gb_midi_info", {
    path: midi,
  });
  assert.equal(info.tempo, 100);
  assert.deepEqual(info.parts.map((p) => [p.part, p.name, p.notes]), [
    [1, "Keys", 2],
    [2, "Drums", 1],
  ]);
  assert.equal(info.lengthBeats, 2);
  const keys = await client.call<{ events: { total: number; items: { note: number; startBeat: number; durationBeats: number }[] } }>("gb_midi_info", {
    path: midi,
    part: 1,
    limit: 1,
    offset: 1,
  });
  assert.equal(keys.events.total, 2);
  assert.deepEqual(keys.events.items.map((e) => [e.note, e.startBeat, e.durationBeats]), [[64, 1, 1]]);
  assert.match(await client.fail("gb_midi_info", { path: midi, part: 3 }), /no part 3/);
  assert.equal((await client.call<{ notes: number }>("gb_play_midi_file", { path: midi })).notes, 3);
  assert.equal((await client.call<{ notes: number }>("gb_play_midi_file", { path: midi, part: 2 })).notes, 1);
  await client.close();
});

test("gb_record_notes_to_new_track sends timed messages at the project tempo to the helper", async () => {
  const { client, fake } = await connect({ state: PROJECT });
  const result = await client.call<{ added: number; seconds: number }>("gb_record_notes_to_new_track", {
    events: [
      { note: "C4", startBeat: 0, durationBeats: 1 },
      { cc: { controller: 1, value: 100 }, startBeat: 2, durationBeats: 1 },
    ],
    sound: ["Keyboards", "Classic Electric Piano"],
  });
  assert.equal(result.added, 3);
  const call = fake.helperCalls.at(-1)!;
  assert.equal(call.action, "snoop.addTrack");
  assert.equal(call.payload.kind, "software");
  assert.deepEqual(call.payload.path, ["Keyboards", "Classic Electric Piano"]);
  assert.deepEqual(call.payload.timed, [
    { seconds: 0, bytes: [0x90, 60, 100] },
    { seconds: 0.495, bytes: [0x80, 60, 0] },
    { seconds: 1, bytes: [0xb0, 1, 100] },
  ]);
  assert.ok((call.timeoutMs ?? 0) >= 120_000, "the helper gets time for the whole take");
  await client.close();
});

test("gb_record_notes_to_new_track records one part of a MIDI file and warns when its tempo is not the project's", async () => {
  const { client, fake } = await connect({ state: PROJECT });
  const { midi } = await client.call<{ midi: string }>("gb_create_midi", { title: "Part", tempo: 90, tracks: [{ name: "Lead", notes: [{ pitch: "A4", start: 0, duration: 1 }] }] });
  const result = await client.call<{ warning?: string }>("gb_record_notes_to_new_track", { file: midi, part: 1 });
  assert.match(result.warning ?? "", /90 BPM and the project at 120 BPM/);
  assert.equal((fake.helperCalls.at(-1)!.payload.timed as unknown[]).length, 2);
  assert.match(await client.fail("gb_record_notes_to_new_track", { file: midi }), /Give the part/);
  await client.close();
});

test("gb_record_notes_to_new_track checks its input and the project before recording", async () => {
  const event = { note: "C4", startBeat: 0, durationBeats: 1 };
  const { client, fake } = await connect({ state: PROJECT });
  assert.match(await client.fail("gb_record_notes_to_new_track", {}), /either events or a MIDI file/);
  assert.match(await client.fail("gb_record_notes_to_new_track", { events: [{ ...event, startBeat: 400 }] }), /limit is 180 s/);
  fake.state.documents = [];
  assert.match(await client.fail("gb_record_notes_to_new_track", { events: [event] }), /No project is open/);
  assert.ok(!fake.helperCalls.some((c) => c.action === "snoop.addTrack"), "nothing was recorded");
  await client.close();
});
