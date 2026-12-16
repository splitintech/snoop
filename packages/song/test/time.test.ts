import assert from "node:assert/strict";
import { test } from "node:test";
import { barBeatToTick, secondsToTicks, tickToSeconds } from "../src/index.js";

const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test("ticks and seconds convert through a tempo map", () => {
  const song = { ppq: 480, tempos: [{ tick: 0, bpm: 124 }] };
  close(tickToSeconds(song, 1920), (4 * 60) / 124);
  close(secondsToTicks(song, (4 * 60) / 124), 1920);

  const changing = { ppq: 480, tempos: [{ tick: 0, bpm: 120 }, { tick: 1920, bpm: 60 }] };
  close(tickToSeconds(changing, 1920), 2);
  close(tickToSeconds(changing, 2400), 3);
  close(secondsToTicks(changing, 3), 2400);
  close(secondsToTicks(changing, 1), 960);
  assert.equal(secondsToTicks(changing, -1), 0);
});

test("bars and beats count from 1 and follow meter changes", () => {
  const song = { ppq: 480, meters: [{ tick: 0, numerator: 4, denominator: 4 as const }, { tick: 3840, numerator: 3, denominator: 4 as const }] };
  assert.equal(barBeatToTick(song, 1), 0);
  assert.equal(barBeatToTick(song, 2, 3), 1920 + 960);
  assert.equal(barBeatToTick(song, 3), 3840);
  assert.equal(barBeatToTick(song, 4), 3840 + 1440);
  assert.equal(barBeatToTick(song, 1, 2.5), 720);
  assert.throws(() => barBeatToTick(song, 0));
  assert.throws(() => barBeatToTick(song, 3, 5));
});
