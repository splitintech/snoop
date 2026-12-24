import assert from "node:assert/strict";
import { test } from "node:test";
import { demoSong, isSafeRelativePath, parseSong, SongSchema } from "../src/index.js";

test("the demo song is valid and fills in defaults", () => {
  const song = demoSong();
  assert.equal(song.parts.length, 3);
  assert.equal(song.lengthTicks, 8 * 1920);
  const minimal = parseSong({ ...song, ppq: undefined, keys: undefined });
  assert.equal(minimal.ppq, 480);
  assert.deepEqual(minimal.keys, []);
});

test("tempo and meter maps must start at tick 0 and increase", () => {
  const song = demoSong();
  const bad = SongSchema.safeParse({ ...song, tempos: [{ tick: 10, bpm: 120 }] });
  assert.equal(bad.success, false);
  const unordered = SongSchema.safeParse({ ...song, meters: [{ tick: 0, numerator: 4, denominator: 4 }, { tick: 0, numerator: 3, denominator: 4 }] });
  assert.equal(unordered.success, false);
});

test("part ids are unique and notes stay inside the song", () => {
  const song = demoSong();
  const twice = SongSchema.safeParse({ ...song, parts: [song.parts[0], song.parts[0]] });
  assert.match(String(twice.error), /used twice/);
  const late = SongSchema.safeParse({ ...song, lengthTicks: 100 });
  assert.match(String(late.error), /ends after lengthTicks/);
});

test("MIDI values and audio paths are checked", () => {
  const song = demoSong();
  const loud = structuredClone(song);
  (loud.parts[0] as { notes: { velocity: number }[] }).notes[0]!.velocity = 128;
  assert.equal(SongSchema.safeParse(loud).success, false);
  const audio = { id: "vox", name: "Vox", kind: "audio", file: "../outside.wav", sha256: "0".repeat(64), startTick: 0 };
  assert.equal(SongSchema.safeParse({ ...song, parts: [audio] }).success, false);
  for (const ok of ["audio/bass.wav", "parts/drums.mid", "exports/My Song.wav"]) assert.ok(isSafeRelativePath(ok), ok);
  for (const bad of ["", "/abs.wav", "../x", "a/../b", "a//b", ".hidden", "a\\b", "audio/.x"]) assert.ok(!isSafeRelativePath(bad), bad);
});
