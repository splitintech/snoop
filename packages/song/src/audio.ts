// Shared local audio I/O for GarageBand analysis, stems and MPC Beats interchange.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
const run = promisify(execFile);
export const RATE = 48000;
const maxFrames = RATE * 60 * 20;
export function wave(data: Buffer, frames = data.length / 4, start = 0) {
  const out = waveBuffer(frames, start, 16);
  data.copy(out, 44 + start * 4);
  return out;
}

/** Scale the decoded PCM into a new 24-bit WAV, retaining fractional gain steps. */
export function gainWave24(pcm: Buffer, gainDb: number) {
  if (!Number.isFinite(gainDb)) throw new Error("Invalid gain.");
  const out = waveBuffer(pcm.length / 4, 0, 24);
  const scale = 256 * 10 ** (gainDb / 20);
  for (let i = 0, offset = 44; i < pcm.length; i += 2, offset += 3) {
    const v = Math.round(pcm.readInt16LE(i) * scale);
    out.writeIntLE(Math.max(-8388608, Math.min(8388607, v)), offset, 3);
  }
  return out;
}

function waveBuffer(frames: number, start: number, bits: 16 | 24) {
  if (
    !Number.isInteger(frames) ||
    frames < 1 ||
    frames > maxFrames ||
    !Number.isInteger(start) ||
    start < 0 ||
    start >= frames
  )
    throw new Error("Expected 1 frame to 20 minutes of stereo audio.");
  const align = bits / 4;
  const out = Buffer.alloc(44 + frames * align);
  out.write("RIFF");
  out.writeUInt32LE(out.length - 8, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(2, 22);
  out.writeUInt32LE(RATE, 24);
  out.writeUInt32LE(RATE * align, 28);
  out.writeUInt16LE(align, 32);
  out.writeUInt16LE(bits, 34);
  out.write("data", 36);
  out.writeUInt32LE(frames * align, 40);
  return out;
}
function chunks(buffer: Buffer) {
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") return;
  let channels = 0,
    rate = 0,
    bits = 0,
    pcm = false;
  for (let at = 12; at + 8 <= buffer.length; ) {
    const name = buffer.toString("ascii", at, at + 4);
    const size = buffer.readUInt32LE(at + 4);
    at += 8;
    if (at + size > buffer.length) throw new Error("Truncated WAV chunk.");
    if (name === "fmt " && size >= 16) {
      const format = buffer.readUInt16LE(at);
      pcm = format === 1 || (format === 65534 && size >= 40 && buffer.readUInt16LE(at + 24) === 1);
      channels = buffer.readUInt16LE(at + 2);
      rate = buffer.readUInt32LE(at + 4);
      bits = buffer.readUInt16LE(at + 14);
    }
    if (name === "data" && channels && rate && bits && size) {
      const frames = (size * 8) / channels / bits;
      if (pcm && !Number.isInteger(frames)) throw new Error("Incomplete WAV frame.");
      return { rate, channels, bits, frames, pcm, samples: buffer.subarray(at, at + size) };
    }
    at += size + (size % 2);
  }
}
export async function audioInfo(path: string) {
  const file = await stat(path);
  if (!file.isFile() || file.size > 512 * 1024 * 1024 || !file.size)
    throw new Error("Expected a local audio file under 512 MiB.");
  const { stdout } = await run("/usr/bin/afinfo", [path], { timeout: 15000, maxBuffer: 1024 * 1024 });
  const fmt = /Data format:\s*(\d+)\s*ch,\s*([\d.]+)\s*Hz,?\s*([^\n]*)/i.exec(stdout);
  const seconds = Number(/estimated duration:\s*([\d.]+)/i.exec(stdout)?.[1]);
  if (!fmt || !Number.isFinite(seconds) || seconds <= 0)
    throw new Error("Could not determine audio duration and format.");
  return {
    path,
    bytes: file.size,
    channels: Number(fmt[1]),
    sampleRate: Number(fmt[2]),
    format: fmt[3]?.trim(),
    seconds,
  };
}
/** Return signed interleaved stereo PCM at 48 kHz. Never convert in place. */
export async function decodeAudio(path: string) {
  const info = await audioInfo(path);
  if (info.seconds > maxFrames / RATE) throw new Error("Audio over 20 minutes.");
  const dir = await mkdtemp(join(tmpdir(), "snoop-pcm-"));
  try {
    const target = join(dir, "audio.wav");
    let wav =
      info.sampleRate === RATE && info.channels === 2 && /\.wav$/i.test(path)
        ? chunks(await readFile(path))
        : undefined;
    if (!wav?.pcm || wav.bits !== 16 || wav.channels !== 2 || wav.rate !== RATE) {
      await run("/usr/bin/afconvert", ["-f", "WAVE", "-d", "LEI16@48000", "-c", "2", path, target], {
        timeout: 120000,
      });
      if ((await stat(target)).size > maxFrames * 4 + 1048576) throw new Error("Converted audio too large.");
      wav = chunks(await readFile(target));
    }
    if (!wav?.pcm || wav.channels !== 2 || wav.rate !== RATE || wav.bits !== 16 || wav.frames > maxFrames)
      throw new Error("Audio conversion did not produce stereo PCM.");
    return { info, pcm: wav.samples, frames: wav.frames };
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}
