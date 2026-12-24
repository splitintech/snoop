// svedki/gb-mcp gb-analyze.ts at 72acd9ed1059 and extao15 core.py at f3d12e8b2488 (MIT).
import { audioInfo, decodeAudio, RATE, stereoLevels, gainWave24, tickToSeconds, parseSong } from "@snoop/song";
import * as z from "zod/v4";
import { inputFile } from "../config.js";
import type { Context } from "../context.js";
import { saveNew } from "../gb/files.js";
import { defineTool } from "../registry.js";
const db = (n: number) => Math.round(2000 * Math.log10(Math.max(n, 1e-6))) / 100;
export function measure(pcm: Buffer, map: boolean) {
  let peak = 0,
    power = 0,
    clipped = 0,
    sum = 0,
    l2 = 0,
    r2 = 0,
    lr = 0;
  const levels: number[] = [],
    onset: number[] = [];
  const frames = pcm.length / 4,
    hop = RATE / 100;
  const pitchClasses = Array<number>(12).fill(0);
  const melody: { seconds: number; midi: number }[] = [];
  for (let i = 0; i < frames; i += hop) {
    let block = 0;
    const end = Math.min(i + hop, frames);
    for (let j = i; j < end; j++) {
      const l = pcm.readInt16LE(j * 4) / 32768,
        r = pcm.readInt16LE(j * 4 + 2) / 32768;
      const p = Math.max(Math.abs(l), Math.abs(r));
      peak = Math.max(peak, p);
      if (p >= 32767 / 32768) clipped++;
      block += (l * l + r * r) / 2;
      sum += (l + r) / 2;
      l2 += l * l;
      r2 += r * r;
      lr += l * r;
    }
    power += block;
    const level = Math.sqrt(block / (end - i));
    onset.push(Math.max(0, level - (levels.at(-1) ?? 0)));
    levels.push(level);
  }
  let best = 0,
    bpm: number | null = null;
  const energy = onset.reduce((n, v) => n + v * v, 0);
  if (energy > 0 && levels.length >= 200)
    for (let lag = 30; lag <= 100; lag++) {
      let score = 0;
      for (let i = lag; i < onset.length; i++) score += onset[i]! * onset[i - lag]!;
      score /= energy;
      if (score > Math.max(best, 0.12)) {
        best = score;
        bpm = Math.round(6000 / lag);
      }
    }
  // Bounded Goertzel analysis, sampling at most 300 windows across the entire file.
  if (map)
    for (let frame = 0; frame + 4800 <= frames; frame += Math.max(4800, Math.ceil(frames / 300))) {
      let dominant = 0,
        midi = 0;
      for (let note = 36; note <= 84; note++) {
        const c = 2 * Math.cos((2 * Math.PI * 440 * 2 ** ((note - 69) / 12)) / 6000);
        let a = 0,
          b = 0;
        for (let offset = 0; offset < 4800; offset += 8) {
          const at = (frame + offset) * 4;
          const sample = (pcm.readInt16LE(at) + pcm.readInt16LE(at + 2)) / 65536;
          const next = sample + c * a - b;
          b = a;
          a = next;
        }
        const magnitude = Math.sqrt(Math.max(0, a * a + b * b - c * a * b)) / 300;
        pitchClasses[note % 12]! += magnitude;
        if (magnitude > dominant) {
          dominant = magnitude;
          midi = note;
        }
      }
      if (dominant > 0.01) melody.push({ seconds: frame / RATE, midi });
    }
  const stride = Math.max(1, Math.ceil(levels.length / 120));
  const envelope = [];
  for (let i = 0; i < levels.length; i += stride)
    envelope.push({ seconds: i / 100, peakRmsDb: db(Math.max(...levels.slice(i, i + stride))) });
  const rms = Math.sqrt(power / frames);
  return {
    ...stereoLevels(pcm),
    frames,
    seconds: frames / RATE,
    peakDb: db(peak),
    rmsDb: db(rms),
    crestDb: db(peak) - db(rms),
    clippedFrames: clipped,
    dc: sum / frames,
    correlation: l2 * r2 ? lr / Math.sqrt(l2 * r2) : null,
    silentSeconds: levels.filter((l) => l < 0.001).length / 100,
    estimatedBpm: bpm,
    envelope,
    ...(map ? { pitchClasses, melody } : {}),
  };
}

export function analysisTools(ctx: Context) {
  const path = z.string().min(1).max(4096);
  const file = (p: string) => inputFile(ctx.root, p);
  return [
    defineTool({
      name: "gb_audio_info",
      description: "Inspect a local audio file for duration, format, sample rate and channels.",
      input: z.object({ path }),
      risk: "read",
      handler: async (q) => audioInfo(file(q.path)),
    }),
    defineTool({
      name: "gb_analyze_audio",
      description:
        "Measure integrated LUFS, estimated true peak, RMS, clipping, stereo correlation and timing. Optional pitch map, song comparison and 24-bit WAV copy. Master applies constant gain, limited by the peak ceiling. Set dryRun to preview.",
      input: z.object({
        path,
        map: z.boolean().default(false),
        song: z.record(z.string(), z.unknown()).optional(),
        master: z
          .object({
            title: z.string().min(1).max(100),
            peakDb: z.number().min(-24).max(0).default(-1),
            lufs: z.number().min(-30).max(-5).optional(),
            dryRun: z.boolean().default(false),
          })
          .optional(),
      }),
      risk: "read",
      escalate: { when: "master", risk: "draft" },
      handler: async (q) => {
        const { info, pcm } = await decodeAudio(file(q.path));
        const metrics = measure(pcm, q.map);
        const song = q.song ? parseSong(q.song) : undefined;
        const durationError = song ? metrics.seconds - tickToSeconds(song, song.lengthTicks) : undefined;
        const comparison = song
          ? {
              durationError,
              tempoError:
                metrics.estimatedBpm != null && song.tempos.length === 1
                  ? metrics.estimatedBpm - song.tempos[0]!.bpm
                  : null,
              expectedSeconds: tickToSeconds(song, song.lengthTicks),
              shortBySeconds: Math.max(0, -durationError!),
            }
          : undefined;
        const result = { info, ...metrics, durationError, comparison };
        if (!q.master) return result;
        if (metrics.estimatedTruePeakDb === null) throw new Error("Cannot master silence.");
        const { lufs, peakDb, dryRun, title } = q.master;
        if (lufs !== undefined && metrics.integratedLufs === null)
          throw new Error("Signal is below the loudness gate.");
        const ceiling = peakDb - metrics.estimatedTruePeakDb;
        const requested = lufs === undefined ? ceiling : lufs - metrics.integratedLufs!;
        const gainDb = Math.min(ceiling, requested);
        const plan = { lufs, peakDb, gainDb, peakLimited: requested > ceiling, dryRun };
        if (dryRun) return { ...result, plan };
        const mastered = await saveNew(ctx.root, title, ".wav", gainWave24(pcm, gainDb));
        const copy = await decodeAudio(mastered);
        if (copy.frames !== metrics.frames) throw new Error("Master length mismatch. Inspect " + mastered);
        const readback = stereoLevels(copy.pcm);
        if (readback.estimatedTruePeakDb !== null && readback.estimatedTruePeakDb > peakDb + 0.05)
          throw new Error("Master exceeds the peak ceiling. Inspect " + mastered);
        return { ...result, plan, mastered, readback };
      },
    }),
    defineTool({
      name: "gb_compare_audio",
      description: "Compare two to eight takes against the first using the same level and timing measurements.",
      input: z.object({ paths: z.array(path).min(2).max(8) }),
      risk: "read",
      handler: async (q) => {
        const takes = [];
        for (const p of q.paths) {
          const { pcm } = await decodeAudio(file(p));
          const { seconds, peakDb, rmsDb, clippedFrames, estimatedBpm, integratedLufs, estimatedTruePeakDb } = measure(
            pcm,
            false,
          );
          takes.push({
            path: p,
            seconds,
            peakDb,
            rmsDb,
            clippedFrames,
            estimatedBpm,
            integratedLufs,
            estimatedTruePeakDb,
          });
        }
        const first = takes[0]!;
        return {
          takes,
          deltas: takes.slice(1).map((t) => ({
            seconds: t.seconds - first.seconds,
            peakDb: t.peakDb - first.peakDb,
            rmsDb: t.rmsDb - first.rmsDb,
            integratedLufs:
              t.integratedLufs === null || first.integratedLufs === null
                ? null
                : t.integratedLufs - first.integratedLufs,
            estimatedTruePeakDb:
              t.estimatedTruePeakDb === null || first.estimatedTruePeakDb === null
                ? null
                : t.estimatedTruePeakDb - first.estimatedTruePeakDb,
          })),
        };
      },
    }),
  ];
}
