import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { join, resolve, relative, isAbsolute } from "node:path";
import { decodeAudio, RATE, tickToSeconds, wave, Slug, revisionName, type Song } from "@snoop/song";
import { songToMidi } from "@snoop/midi";
import { z } from "zod";
import type { Args } from "./tools.js";

export const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
export type Call = (name: string, args: Args) => Promise<unknown>;
export type Roots = { songs: string; lmms: string; garageband: string; akai: string };
export async function contained(root: string, path: string) {
  const dir = await realpath(root);
  const file = await realpath(resolve(root, path));
  const rel = relative(dir, file);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("File outside workspace");
  return file;
}
export async function checkedBytes(root: string, path: string, sha?: string) {
  const file = await contained(root, path);
  const info = await lstat(file);
  if (!info.isFile() || info.size > 512 * 1024 * 1024) throw new Error("Not a regular file under 512 MiB");
  const data = await readFile(file);
  if (sha && hash(data) !== sha) throw new Error("Source hash mismatch");
  return data;
}
// Snoop imports plain, unprocessed, pre-padded sample tracks last. Check
// them against the original even when a mix and its solos lose the same
// samples. Allow one frame of interpolation and skip silence/zero crossings.
function missingAudio(input: Buffer, output: Buffer, stem: number) {
  const gaps = [];
  for (const side of [0, 1]) {
    let firstFrame = -1,
      lastFrame = -1,
      frames = 0;
    for (let i = 1; i + 1 < input.length / 4; i++) {
      const at = i * 4 + side * 2;
      const active = at >= output.length || output.readInt16LE(at) === 0;
      const lost =
        active &&
        Math.abs(input.readInt16LE(at)) >= 16 &&
        Math.abs(input.readInt16LE(at - 4)) >= 16 &&
        Math.abs(input.readInt16LE(at + 4)) >= 16;
      if (!lost) continue;
      // A same-polarity neighbourhood cannot produce a zero by interpolating
      // either adjacent frame. Count even a single lost frame, but skip genuine
      // crossings. Longer zero runs still fail even for alternating waveforms.
      const sample = input.readInt16LE(at);
      if (sample * input.readInt16LE(at - 4) < 0 || sample * input.readInt16LE(at + 4) < 0) {
        let left = i, right = i;
        while (i - left < 3 && left > 0 && (left * 4 + side * 2 - 4 >= output.length ||
          output.readInt16LE(left * 4 + side * 2 - 4) === 0)) left--;
        while (right - i < 3 && right + 1 < input.length / 4 && (right * 4 + side * 2 + 4 >= output.length ||
          output.readInt16LE(right * 4 + side * 2 + 4) === 0)) right++;
        if (right - left < 3) continue;
      }
      if (firstFrame < 0) firstFrame = i;
      lastFrame = i;
      frames++;
    }
    if (frames) gaps.push({ stem, channel: side ? "right" : "left", firstFrame, lastFrame, frames });
  }
  return gaps;
}
export async function checkStems(mix: string, stems: string[], sampleInputs: readonly string[] = []) {
  if (sampleInputs.length > stems.length) throw new Error("Missing imported sample stems");
  const gaps = [];
  const tolerance = 4;
  const first = await decodeAudio(mix);
  const sum = new Int32Array(first.frames * 2);
  const silentStems: number[] = [];
  let clippedStems = 0;
  for (const [index, file] of stems.entries()) {
    const audio = await decodeAudio(file);
    if (audio.frames !== first.frames)
      return {
        verified: false,
        aligned: false,
        frames: first.frames,
        residualDb: null,
        issue: "length",
        stem: index + 1,
        stemFrames: audio.frames,
      };
    const sourceIndex = index + sampleInputs.length - stems.length;
    if (sourceIndex >= 0) {
      const input = await decodeAudio(sampleInputs[sourceIndex]!);
      gaps.push(...missingAudio(input.pcm, audio.pcm, index + 1));
    }
    let audible = false;
    for (let i = 0; i < sum.length; i++) {
      const sample = audio.pcm.readInt16LE(i * 2);
      sum[i]! += sample;
      if (sample === 32767 || sample === -32768) clippedStems++;
      if (sample) audible = true;
    }
    if (!audible) silentStems.push(index + 1);
  }
  // Use both channels for the decision. Localize differences above rounding noise
  // separately, so a short dropout isn't hidden in a track-wide statistic.
  let signal = 0,
    error = 0,
    peak = 0,
    peakIndex = 0,
    clipped = 0;
  const mismatches = [0, 0];
  const runs = [0, 0],
    longestRun = [0, 0];
  let firstFrame: number | null = null,
    lastFrame: number | null = null;
  for (let i = 0; i < sum.length; i++) {
    const x = first.pcm.readInt16LE(i * 2);
    const delta = Math.abs(x - sum[i]!);
    signal += x * x;
    error += delta * delta;
    if (x === 32767 || x === -32768) clipped++;
    if (delta > peak) {
      peak = delta;
      peakIndex = i;
    }
    if (delta > tolerance) {
      mismatches[i % 2]!++;
      const side = i % 2;
      runs[side] = runs[side]! + 1;
      longestRun[side] = Math.max(longestRun[side]!, runs[side]!);
      firstFrame ??= Math.floor(i / 2);
      lastFrame = Math.floor(i / 2);
    } else runs[i % 2] = 0;
  }
  const residualDb = signal ? 10 * Math.log10(Math.max(error / signal, 1e-15)) : null;
  // A brief buffer dropout can be inaudible in the whole-song RMS metric.
  // Every sample beyond the per-channel rounding allowance matters.
  const localized = firstFrame !== null;
  const issue = !stems.length
    ? "empty"
    : !signal
      ? "silent-mix"
      : silentStems.length
        ? "silent-stem"
        : gaps.length
          ? "source-dropout"
          : clipped || clippedStems
            ? "clipped"
            : residualDb !== null && residualDb <= -60 && !localized
              ? null
              : "residual";
  const diagnostic = {
    silentStems,
    gaps,
    tolerance,
    clipped,
    clippedStems,
    peak,
    peakFrame: peak ? Math.floor(peakIndex / 2) : null,
    channel: peak ? (peakIndex % 2 ? "right" : "left") : null,
    firstFrame,
    lastFrame,
    mismatches,
    longestRun,
    localized,
  };
  return { verified: issue === null, aligned: true, frames: first.frames, residualDb, issue, diagnostic };
}
export const source = z.strictObject({ songId: Slug, revision: z.int().positive() });
export const selection = source.extend({ partIds: z.array(source.shape.songId).min(1).max(128).optional() });
type Selected = z.infer<typeof selection>;
export type Target = "midi" | "lmms" | "mpc" | "garageband" | "mix" | "stems";
const output = (path: string, data: Uint8Array | string) => writeFile(path, data, { flag: "wx" });
export async function transfer(
  roots: Roots,
  call: Call,
  revision: { song: Song; dir: string; manifest: { revision: number } },
  which: Selected,
  target: Target,
  verify: () => Promise<void>,
) {
  const song = revision.song;
  const ids = which.partIds ?? song.parts.map((p) => p.id);
  const parts = song.parts.filter((p) => ids.includes(p.id));
  if (!parts.length || parts.length !== ids.length) throw new Error("Select unique parts in this revision");
  const audio = parts.filter((p) => p.kind === "audio");
  const midiParts = parts.filter((p) => p.kind === "midi");
  const playable = midiParts.some((p) => p.notes.length);
  if (!playable && (!audio.length || !["mix", "stems", "lmms"].includes(target)))
    throw new Error("Select at least one playable MIDI part");
  if (target === "mpc" && (midiParts.length > 8 || audio.length > 2))
    throw new Error("MPC Beats supports up to 8 MIDI and 2 audio parts. Select partIds.");
  if ((target === "midi" || target === "garageband") && audio.length && which.partIds)
    throw new Error("MIDI transfer cannot include explicitly selected audio");
  const songDir = join(roots.songs, song.id);
  const transfers = join(songDir, "transfers");
  const root = join(transfers, revisionName(which.revision));
  for (const path of [transfers, root]) {
    await mkdir(path, { recursive: true });
    if ((await lstat(path)).isSymbolicLink()) throw new Error("Unsafe transfer directory");
    await contained(songDir, path);
  }
  const folder = await mkdtemp(join(root, target + "-"));
  const files: { path: string; sha256: string; bytes: number }[] = [];
  const recordedRoots = new Map<string, string>();
  async function record(path: string, base = folder) {
    const data = await checkedBytes(base, path);
    recordedRoots.set(path, base);
    files.push({ path, sha256: hash(data), bytes: data.length });
  }
  const sequence = join(folder, "sequence.mid");
  const bytes = songToMidi(song, ids);
  await output(sequence, bytes);
  await record(sequence);
  let result: unknown;
  const omitted: string[] = song.parts.filter((p) => !ids.includes(p.id)).map((p) => p.id);
  if (target === "midi" || target === "garageband") {
    omitted.push(...audio.map((p) => p.id));
    if (target === "garageband") result = await call("gb_open_midi_as_new_project", { path: sequence });
  } else if (target === "mpc") {
    const clips = audio.map((p) => ({
      path: join(revision.dir, p.file),
      startSeconds: tickToSeconds(song, p.startTick),
    }));
    const bundle = z
      .object({
        folder: z.string(),
        midi: z.string(),
        sha256: z.string(),
        audio: z.array(z.object({ file: z.string(), sha256: z.string(), startFrame: z.int() }).passthrough()),
      })
      .passthrough()
      .parse(await call("mpcbeats_export_bundle", { title: song.id, midi: sequence, audio: clips }));
    for (const file of [bundle.midi, ...bundle.audio.map((a) => a.file), "manifest.json"])
      await record(join(bundle.folder, file), roots.akai);
    if (bundle.sha256 !== hash(bytes) || bundle.audio.length !== clips.length)
      throw new Error("Bundle content mismatch");
    await checkedBytes(roots.akai, join(bundle.folder, bundle.midi), bundle.sha256);
    for (const [i, clip] of bundle.audio.entries()) {
      if (clip.startFrame !== Math.round(clips[i]!.startSeconds * RATE)) throw new Error("Bundle timing mismatch");
      await checkedBytes(roots.akai, join(bundle.folder, clip.file), clip.sha256);
    }
    result = bundle;
  } else {
    const prefix = "snoop-" + randomUUID();
    const workspace = roots.lmms;
    const local = (name: string) => join(workspace, name);
    await mkdir(workspace, { recursive: true });
    const input = prefix + ".mid";
    await output(local(input), bytes);
    let project = prefix + ".mmp";
    const meter = song.meters[0]!;
    const imported = playable
      ? await call("lmms_import_midi", { midi: input, output: project, timing: "seconds" })
      : await call("lmms_create_project", {
          output: project,
          bpm: song.tempos[0]!.bpm,
          timeSignature: meter.numerator + "/" + meter.denominator,
        });
    await checkedBytes(workspace, input, hash(bytes));
    const audioTracks = [];
    for (const [i, p] of audio.entries()) {
      const clip = await decodeAudio(await contained(revision.dir, p.file));
      const offset = Math.round(tickToSeconds(song, p.startTick) * RATE);
      const name = prefix + "-" + i + ".wav";
      await output(local(name), wave(clip.pcm, offset + clip.frames, offset));
      await record(local(name), workspace);
      const track = prefix + "-track-" + i + ".mmp",
        next = prefix + "-clip-" + i + ".mmp";
      const added = z
        .object({ index: z.number() })
        .parse(await call("lmms_add_sample_track", { project, output: track, name: p.name }));
      const clipInfo = await call("lmms_add_sample_clip", {
        project: track,
        output: next,
        track: added.index,
        file: name,
        bar: 0,
      });
      audioTracks.push({ id: p.id, source: local(name), startFrame: offset, clipInfo });
      project = next;
    }
    const readback = z
      .array(
        z.object({ name: z.string(), patterns: z.array(z.object({ notes: z.number() }).passthrough()) }).passthrough(),
      )
      .parse(await call("lmms_inspect_project", { project }));
    if (
      readback.length < audio.length ||
      audio.some((p, i) => readback[readback.length - audio.length + i]?.name !== p.name)
    )
      throw new Error("Audio track readback failed");
    const count = readback.flatMap((t) => t.patterns).reduce((total, p) => total + p.notes, 0);
    if (count !== midiParts.reduce((total, p) => total + p.notes.length, 0))
      throw new Error("LMMS note count changed during transfer");
    const copyRender = async (file: string, name: string) => {
      const path = join(folder, name);
      await output(path, await checkedBytes(workspace, file));
      await record(path);
      return path;
    };
    await record(local(project), workspace);
    const inputs = files.filter((f) => f.path.startsWith(workspace + "/"));
    const verifyInputs = async () => {
      await verify();
      for (const file of inputs) await checkedBytes(workspace, file.path, file.sha256);
      await checkedBytes(workspace, input, hash(bytes));
    };
    let render;
    if (target === "mix" && !audio.length) {
      const name = prefix + ".wav";
      await call("lmms_render_mix", { project, output: name });
      render = { mix: await copyRender(name, "mix.wav") };
      await verifyInputs();
    } else if (target === "stems" || target === "mix") {
      render = await reconstruct(
        audio.length > 0,
        verifyInputs,
        async (n) => {
          const suffix = n === 1 ? "" : "-attempt-" + n;
          const name = prefix + suffix + ".wav";
          await call("lmms_render_mix", { project, output: name });
          const mix = await copyRender(name, "mix" + suffix + ".wav");
          const stemDir = prefix + suffix + "-stems";
          const reply = z
            .object({ stems: z.array(z.object({ file: z.string().regex(/^[^/]+[.]wav$/i) })).min(1) })
            .parse(await call("lmms_render_stems", { project, outputDirectory: stemDir }));
          if (
            reply.stems.length !== readback.length ||
            new Set(reply.stems.map((s) => s.file)).size !== readback.length
          )
            throw new Error("Unexpected LMMS stem inventory");
          const stems = [];
          for (const [i, stem] of reply.stems.entries())
            stems.push(await copyRender(join(workspace, stemDir, stem.file), "stem-" + (i + 1) + suffix + ".wav"));
          return { mix, stems };
        },
        audioTracks.map((track) => track.source),
      );
    }
    result = { project: local(project), imported, readback, audioTracks, render };
  }
  // A job may have spent minutes rendering or retrying after the initial copy.
  // Recheck all retained files, including the first attempt, before publication.
  for (const item of files) {
    const base = recordedRoots.get(item.path)!;
    await checkedBytes(base, item.path, item.sha256);
  }
  await checkedBytes(folder, sequence, hash(bytes));
  await verify();
  const manifest = {
    songId: song.id,
    revision: which.revision,
    target,
    parts: parts.filter((p) => !omitted.includes(p.id)).map((p) => p.id),
    omitted,
    files,
    result,
  };
  const path = join(folder, "manifest.json");
  await output(path, JSON.stringify(manifest, null, 2) + "\n");
  if (
    (target === "stems" || (target === "mix" && audio.length)) &&
    !(result as { render: Attempt }).render.check.verified
  )
    throw new Error("Stem reconstruction failed. Inspect the retained attempts in " + path);
  return { ...manifest, sequence, manifest: path };
}

type RenderFiles = { mix: string; stems: string[] };
type Attempt = RenderFiles & { check: Awaited<ReturnType<typeof checkStems>> };
// A completed but inconsistent sample render can be repeated once. Never
// replay a timeout, exception, changed input, missing file or uncertain write.
export async function reconstruct(
  hasAudio: boolean,
  verify: () => Promise<void>,
  render: (n: number) => Promise<RenderFiles>,
  sampleInputs: readonly string[] = [],
) {
  const attempts: Attempt[] = [];
  for (let n = 1; n <= 2; n++) {
    await verify();
    const files = await render(n);
    await verify();
    const check = await checkStems(files.mix, files.stems, sampleInputs);
    attempts.push({ ...files, check });
    if (
      !hasAudio ||
      check.diagnostic?.clipped || check.diagnostic?.clippedStems ||
      (check.issue !== "residual" && check.issue !== "source-dropout") ||
      check.residualDb === null ||
      !Number.isFinite(check.residualDb)
    )
      break;
  }
  if (attempts.length === 2) {
    const comparison = await compareAttempts(attempts[0]!, attempts[1]!);
    await verify();
    return { ...attempts[1]!, attempts, comparison };
  }
  return { ...attempts[0]!, attempts };
}

export function exactFrameShift(a: Buffer, b: Buffer) {
  if (a.length !== b.length || a.length < 16 || a.length % 4 || a.equals(b)) return null;
  const silent = (s: Buffer) => s.readUInt32LE(0) === 0;
  const advanced = silent(a) && silent(b.subarray(-4)) && a.subarray(4).equals(b.subarray(0, -4));
  const delayed = silent(b) && silent(a.subarray(-4)) && b.subarray(4).equals(a.subarray(0, -4));
  return advanced === delayed ? null : advanced ? -1 : 1;
}

// Compare the mix and each isolated stem separately, without treating one mix
// as a reference for another. Keep bounded evidence, never PCM in the report.
// A native sample can begin a frame ahead, go silent inside a buffer,
// then resume at the original position. Check all stereo bytes on both
// sides of a single dropout. A partial match must never imply recovery.
export function sampleRestart(reference: Buffer, attempt: Buffer) {
  if (reference.length !== attempt.length || reference.length % 4 || reference.length < 64) return null;
  const frames = reference.length / 4;
  let start = 0;
  while (start + 1 < frames && attempt.readUInt32LE(start * 4) === reference.readUInt32LE((start + 1) * 4)) start++;
  // The first disagreement with the shifted reference must be a gap.
  if (!start || start + 4 >= frames || reference.readUInt32LE(0) !== 0) return null;
  let end = start;
  while (end < frames && attempt.readUInt32LE(end * 4) === 0) {
    if (reference.readUInt32LE(end * 4) === 0) return null;
    end++;
  }
  if (end - start < 4 || end >= frames || attempt.subarray(0, start * 4).equals(reference.subarray(0, start * 4)))
    return null;
  // The first nonzero frame sometimes repeats once before the two streams agree.
  const repeated = attempt.readUInt32LE(end * 4) !== reference.readUInt32LE(end * 4);
  if (repeated && (end + 1 >= frames || attempt.readUInt32LE(end * 4) !== attempt.readUInt32LE((end + 1) * 4)))
    return null;
  const resume = repeated ? end + 1 : end;
  if (!attempt.subarray(resume * 4).equals(reference.subarray(resume * 4))) return null;
  return {
    initialOffsetFrames: -1,
    firstSilentFrame: start,
    silentFrames: end - start,
    realignedFrame: resume,
    ...(repeated ? { repeatedFrame: end } : {}),
  };
}

// A reset can also occur after a bit-identical prefix. The observed second
// signature has silence on both channels, one duplicated frame, then an
// exact one-frame lag to the end. This is diagnostic only. Never repair PCM.
export function delayedRestart(reference: Buffer, attempt: Buffer) {
  if (reference.length !== attempt.length || reference.length % 4 || reference.length < 64) return null;
  const frames = reference.length / 4;
  let start = 0;
  while (start < frames && reference.readUInt32LE(start * 4) === attempt.readUInt32LE(start * 4)) start++;
  if (!start || start + 6 >= frames) return null;
  let end = start;
  while (end < frames && attempt.readUInt32LE(end * 4) === 0) {
    if (reference.readUInt32LE(end * 4) === 0) return null;
    end++;
  }
  if (end - start < 4 || end + 2 >= frames || reference.readUInt32LE(end * 4) !== attempt.readUInt32LE(end * 4))
    return null;
  if (!attempt.subarray((end + 1) * 4).equals(reference.subarray(end * 4, -4))) return null;
  if (attempt.subarray((end + 1) * 4).equals(reference.subarray((end + 1) * 4))) return null;
  return {
    initialOffsetFrames: 0,
    firstSilentFrame: start,
    silentFrames: end - start,
    repeatedFrame: end,
    finalOffsetFrames: 1,
  };
}

export async function compareAttempts(a: RenderFiles, b: RenderFiles) {
  const files = [a.mix, ...a.stems],
    next = [b.mix, ...b.stems];
  if (files.length !== next.length) throw new Error("Stem inventory changed between renders");
  const differences = [];
  for (const [i, file] of files.entries()) {
    const before = await decodeAudio(file),
      after = await decodeAudio(next[i]!);
    const label = i === 0 ? "mix" : "stem-" + i;
    if (before.frames !== after.frames) throw new Error("Frame count changed between renders for " + label);
    let peak = 0,
      firstFrame = -1,
      lastFrame = -1;
    const mismatches = [0, 0];
    for (let offset = 0; offset < before.pcm.length; offset += 2) {
      const delta = Math.abs(before.pcm.readInt16LE(offset) - after.pcm.readInt16LE(offset));
      if (delta <= 4) continue;
      const pos = Math.floor(offset / 4);
      if (firstFrame < 0) firstFrame = pos;
      lastFrame = pos;
      peak = Math.max(peak, delta);
      mismatches[(offset / 2) % 2]!++;
    }
    if (peak) {
      // Report a shift only when every channel of the entire overlap is bit-exact.
      // Never shift the actual export, discard samples or waive reconstruction checks.
      const shift = exactFrameShift(before.pcm, after.pcm);
      const restart = shift
        ? null
        : (sampleRestart(before.pcm, after.pcm) ??
          sampleRestart(after.pcm, before.pcm) ??
          delayedRestart(before.pcm, after.pcm) ??
          delayedRestart(after.pcm, before.pcm));
      differences.push({
        label,
        peak,
        firstFrame,
        lastFrame,
        mismatches,
        ...(shift ? { offsetFrames: shift } : {}),
        ...(restart
          ? {
              restart: {
                ...restart,
                affected: after.pcm.readUInt32LE(restart.firstSilentFrame * 4) === 0 ? "second" : "first",
              },
            }
          : {}),
      });
    }
  }
  return differences;
}
