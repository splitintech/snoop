import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { saveMidi } from "../src/files.js";
import { buildMidi, toNoteNumber } from "../src/midi.js";

test("converts pitch names", () => {
  assert.equal(toNoteNumber("C4"), 60);
  assert.equal(toNoteNumber("Bb2"), 46);
  assert.throws(() => toNoteNumber("H2"));
  assert.throws(() => toNoteNumber("A9"));
});

test("writes a format 1 file with exact bytes", () => {
  const midi = buildMidi({ tempo: 120, tracks: [{ name: "a", notes: [{ pitch: 60, start: 0, duration: 1 }] }] });
  const expected =
    "4d546864000000060001000201e0" +
    "4d54726b0000001300ff510307a12000ff58040402180800ff2f00" +
    "4d54726b0000001500ff03016100c00000903c5a8360803c0000ff2f00";
  assert.equal(midi.toString("hex"), expected);
});

test("puts drums on channel 10 and limits melodic tracks", () => {
  const notes = [{ pitch: 36, start: 0, duration: 1 }];
  const drums = buildMidi({ tempo: 120, tracks: [{ name: "d", drums: true, notes }] });
  assert.ok(drums.includes(Buffer.from([0x99, 36, 90])));
  const tracks = Array.from({ length: 16 }, (_, i) => ({ name: `${i}`, notes }));
  assert.throws(() => buildMidi({ tempo: 120, tracks }), /Too many/);
});

test("never overwrites and keeps files inside the directory", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gbmcp-"));
  try {
    const first = await saveMidi(dir, "../x", Buffer.from("1"));
    const second = await saveMidi(dir, "../x", Buffer.from("2"));
    assert.equal(first, join(dir, "_x.mid"));
    assert.equal(second, join(dir, "_x-2.mid"));
    assert.equal(await readFile(first, "utf8"), "1");
  } finally {
    await rm(dir, { recursive: true });
  }
});
