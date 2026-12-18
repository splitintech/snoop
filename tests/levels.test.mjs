import assert from "node:assert/strict";
import { test } from "node:test";
import { RATE, stereoLevels } from "@snoop/song";
import { loudness } from "../packages/lmms-mcp/audio.mjs";

test("stereo LUFS agrees with the LMMS analyser for short, silent and gated material", () => {
  for (const frames of [9600, 19200, 48000, 280000]) {
    const channels = [new Float64Array(frames), new Float64Array(frames)];
    const pcm = Buffer.alloc(frames * 4);
    for (let ch = 0; ch < 2; ch++) {
      for (let i = Math.floor(frames / 3); i < frames; i++) {
        const phase = (2 * Math.PI * (ch ? 440 : 1000) * i) / RATE;
        const sample = Math.round((ch ? 10000 : 16000) * Math.sin(phase));
        pcm.writeInt16LE(sample, i * 4 + ch * 2);
        channels[ch][i] = sample / 32768;
      }
    }
    const reference = loudness({ sampleRate: RATE, channels, frames });
    const result = stereoLevels(pcm);
    assert.equal(result.integratedLufs, reference.integratedLufs);
    assert.equal(result.gated, reference.gated);
    assert.ok(result.estimatedTruePeakDb >= -6.23);
  }
  const silent = stereoLevels(Buffer.alloc(RATE * 4));
  assert.equal(silent.integratedLufs, null);
  assert.equal(silent.estimatedTruePeakDb, null);
  assert.throws(() => stereoLevels(Buffer.alloc(3)), /stereo/);
});
