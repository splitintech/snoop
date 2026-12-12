import assert from "node:assert/strict";
import { test } from "node:test";
import { buildBgm, parseChord } from "../src/bgm.js";

test("parses chord symbols", () => {
  assert.deepEqual(parseChord("Bbm7"), { root: 10, intervals: [0, 3, 7, 10], bass: 10 });
  assert.equal(parseChord("C/E").bass, 4);
  assert.throws(() => parseChord("Cfoo"), /Unknown chord/);
  assert.throws(() => parseChord("CtoString"), /Unknown chord/);
});

test("loops the progression to fill the bars and splits shared bars", () => {
  const song = buildBgm({ tempo: 90, bars: 3, progression: ["C", "Dm G"], bass: { style: "whole" }, drums: false });
  const bass = song.tracks.find((t) => t.name === "Bass")!;
  assert.deepEqual(bass.notes.map((n) => [n.pitch, n.start, n.duration]), [
    [48, 0, 4],
    [50, 4, 2],
    [43, 6, 2],
    [48, 8, 4],
  ]);
});

test("builds drums from a step grid and swings off-beat eighths", () => {
  const song = buildBgm({ tempo: 90, bars: 2, progression: ["C"], swing: 0.6, bass: false, drums: { hihat: "x.x. .... .... ...." } });
  const drums = song.tracks.at(-1)!;
  assert.deepEqual(drums.notes.map((n) => n.start), [0, 0.6, 4, 4.6]);
  assert.throws(() => buildBgm({ tempo: 90, bars: 1, progression: ["C"], drums: { kick: "x..." } }), /16 steps/);

  const ends = buildBgm({ tempo: 90, bars: 2, progression: ["C"], swing: 1 }).tracks.flatMap((t) =>
    t.notes.map((n) => n.start + n.duration),
  );
  assert.ok(Math.max(...ends) <= 8 + 1e-9);
});
