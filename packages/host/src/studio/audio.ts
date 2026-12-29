import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface, type Interface } from "node:readline";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { decodeAudio, RATE, tickToSeconds, type Song } from "@snoop/song";
import { checkedBytes } from "../transfers.js";
import type { Base } from "./repository.js";

export const frame = (song: Song, tick: number) => Math.round(tickToSeconds(song, tick) * RATE);
export function place(output: Float32Array, pcm: Buffer, offset: number, gain: number) {
  if (!Number.isSafeInteger(offset) || offset < 0 || pcm.length % 4 || offset + pcm.length / 4 > output.length / 2)
    throw Error("Audio outside the reviewed timeline");
  for (let i = 0; i < pcm.length / 2; i++) output[offset * 2 + i]! += (gain * pcm.readInt16LE(i * 2)) / 32768;
}
// Precompute everything outside the audio callback. A dry sine preview is an explicit
// internal voice, never represented as the sound of a native instrument.
export async function render(base: Base, parts: string[], voices: boolean) {
  const { song } = base;
  let frames = frame(song, song.lengthTicks);
  // Retain full printed tails on playback without changing the arrangement length.
  for (const p of song.parts)
    if (parts.includes(p.id) && p.kind === "audio") {
      await checkedBytes(base.dir, p.file, p.sha256);
      const decoded = await decodeAudio(join(base.dir, p.file));
      frames = Math.max(frames, frame(song, p.startTick) + decoded.frames);
    }
  if (frames <= 0 || frames > RATE * 600 || !parts.length || new Set(parts).size !== parts.length)
    throw Error("Choose distinct audible parts up to ten minutes.");
  const data = new Float32Array(frames * 2),
    gain = 0.6 / parts.length;
  let heard = false;
  for (const id of parts) {
    const part = song.parts.find((p) => p.id === id);
    if (!part) throw Error("Unknown part");
    if (part.kind === "audio") {
      await checkedBytes(base.dir, part.file, part.sha256);
      const { pcm } = await decodeAudio(join(base.dir, part.file));
      await checkedBytes(base.dir, part.file, part.sha256);
      place(data, pcm, frame(song, part.startTick), gain);
      heard = true;
    } else {
      if (!voices || part.expression?.length)
        throw Error("Select verified prints or allow a dry preview of simple MIDI notes.");
      let work = 0;
      for (const n of part.notes) {
        const start = frame(song, n.tick),
          end = frame(song, n.tick + n.duration);
        if (end <= start) throw Error("Collapsed voice");
        if ((work += end - start) > frames * 32) throw Error("Render dense MIDI to a print first.");
        const step = (2 * Math.PI * 440 * Math.pow(2, (n.pitch - 69) / 12)) / RATE;
        for (let i = start; i < end; i++) {
          const v =
            ((gain * n.velocity) / 127) * Math.sin((i - start) * step) * Math.min(1, (i - start) / 96, (end - i) / 96);
          data[i * 2]! += v;
          data[i * 2 + 1]! += v;
        }
        heard = true;
      }
    }
  }
  if (!heard) throw Error("No playable material");
  if (data.some((v) => !Number.isFinite(v) || Math.abs(v) > 1))
    throw Error("Preview clips. Reduce the number of overlapping voices.");
  return data;
}
export class Player {
  child?: ChildProcessWithoutNullStreams;
  private replies?: Interface;
  status = "Stopped";
  generation = 0;

  stop() {
    this.generation++;
    this.child?.stdin.end();
    this.child?.kill();
    this.child = undefined;
    this.replies?.close();
    this.replies = undefined;
    this.status = "Stopped";
  }

  async play(base: Base, ids: string[], voices: boolean, start: number, loop: boolean, current: () => Promise<void>) {
    const generation = ++this.generation;
    const data = await render(base, ids, voices);
    const frames = data.length / 2;
    if (!Number.isSafeInteger(start) || start < 0 || start >= frames) throw Error("Invalid start frame");
    await current();
    if (generation !== this.generation) throw Error("Playback cancelled");

    const mode = loop ? "loop" : "once";
    const replacing = !!this.child;
    if (!this.child) {
      const binary = fileURLToPath(new URL("../../bin/studio-clock", import.meta.resolve("@snoop/ax")));
      const child = spawn(binary, [String(frames), String(start), mode]);
      this.child = child;
      this.replies = createInterface({ input: child.stdout });
      this.status = "Preparing 48 kHz audio";
      child.stdin.on("error", () => {});
      child.once("close", (code) => {
        if (this.child !== child) return;
        this.child = undefined;
        this.replies = undefined;
        this.status = code === 0 ? "Stopped" : code === 4 ? "Set output to 48 kHz" : "Playback interrupted. Recheck the device.";
      });
    }
    const child = this.child, replies = this.replies!;
    const expected = "Ready " + (replacing ? generation : 0) + " · ";
    try {
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(timer);
          replies.off("line", ack);
          child.off("close", closed);
          child.off("error", failed);
        };
        const failed = (error: Error) => { cleanup(); reject(error); };
        const closed = () => failed(Error(this.status));
        const ack = (line: string) => {
          if (!line.startsWith(expected)) return;
          cleanup();
          if (generation !== this.generation) return reject(Error("Playback cancelled"));
          this.status = line;
          resolve();
        };
        const timer = setTimeout(() => failed(Error("Audio engine timeout")), 15000).unref();
        replies.on("line", ack);
        child.once("close", closed);
        child.once("error", failed);
        if (replacing) child.stdin.write([generation, frames, start, mode].join(" ") + "\n");
        child.stdin.write(Buffer.from(data.buffer));
      });
    } catch (error) {
      if (child === this.child && generation === this.generation) this.stop();
      throw error;
    }
  }
}
