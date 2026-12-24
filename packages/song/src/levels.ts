// Adapted from SarutobiSasuke8/lmms-mcp audio.mjs and k-weight.mjs at d79c64647371 (MIT).
// Stream both filters over Snoop's 48 kHz stereo PCM. Keep only the 100 ms energies.
import { RATE } from "./audio.js";

function filter(b0: number, b1: number, b2: number, a1: number, a2: number) {
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  return (x: number) => {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
}
const db = (energy: number) => -0.691 + 10 * Math.log10(energy);
const average = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
const hundredth = (n: number) => Math.round(n * 100) / 100;
const taps = 12;
const kernels = [0.25, 0.5, 0.75].map((phase) =>
  Float64Array.from({ length: taps * 2 }, (_, i) => {
    const x = i - taps + 1 - phase;
    return (Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos((Math.PI * x) / taps));
  }),
);

/** Integrated loudness with absolute and relative gating, and estimated 4x intersample peak. */
export function stereoLevels(pcm: Buffer) {
  if (!pcm.length || pcm.length % 4) throw new Error("Expected nonempty stereo PCM.");
  const samples =
    pcm.byteOffset % 2 === 0
      ? new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2)
      : new Int16Array(Uint8Array.from(pcm).buffer);
  const frames = samples.length / 2,
    hop = RATE / 10;
  const energy = new Float64Array(Math.ceil(frames / hop));
  let peak = 0;
  for (let ch = 0; ch < 2; ch++) {
    // Coefficients from k-weight.mjs evaluated at RATE.
    const shelf = filter(
      1.5351248595869702,
      -2.6916961894063807,
      1.19839281085285,
      -1.6906592931824103,
      0.7324807742158501,
    );
    const highpass = filter(1, -2, 1, -1.9900474548339797, 0.9900722503662099);
    for (let block = 0; block < energy.length; block++) {
      let sum = 0;
      const end = Math.min(frames, (block + 1) * hop) * 2;
      for (let i = block * hop * 2 + ch; i < end; i += 2) {
        const x = samples[i]!;
        peak = Math.max(peak, Math.abs(x));
        const y = highpass(shelf(x / 32768));
        sum += y * y;
      }
      energy[block]! += sum;
    }
  }
  const gated = frames >= hop * 4;
  const blocks: number[] = [];
  for (let i = 0; i + 4 <= Math.floor(frames / hop); i++) {
    blocks.push((energy[i]! + energy[i + 1]! + energy[i + 2]! + energy[i + 3]!) / (4 * hop));
  }
  const audible = blocks.filter((e) => db(e) > -70);
  const relative = audible.length ? db(average(audible)) - 10 : -70;
  const integrated = !gated
    ? energy.reduce((a, b) => a + b, 0) / frames
    : audible.length
      ? average(audible.filter((e) => db(e) > relative))
      : 0;
  const floor = peak * 0.7;
  if (peak)
    for (let i = 0; i < samples.length - 2; i++) {
      if (Math.abs(samples[i]!) < floor && Math.abs(samples[i + 2]!) < floor) continue;
      for (const kernel of kernels) {
        let y = 0;
        for (let j = 0; j < kernel.length; j++) {
          const idx = i + (j - taps + 1) * 2;
          if (idx >= 0 && idx < samples.length) y += samples[idx]! * kernel[j]!;
        }
        peak = Math.max(peak, Math.abs(y));
      }
    }
  return {
    integratedLufs: integrated > 0 ? hundredth(db(integrated)) : null,
    gated,
    estimatedTruePeakDb: peak ? hundredth(20 * Math.log10(peak / 32768)) : null,
  };
}
