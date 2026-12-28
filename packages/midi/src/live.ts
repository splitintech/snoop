import { createRequire } from "node:module";
import { secondsToTicks, tickToSeconds, type MidiPart, type Note, type Song, type Tempo } from "@snoop/song";

/** The native MIDI layer, kept behind an interface so tests and other hosts can replace it. */
export interface MidiBackend {
  inputs(): string[];
  outputs(): string[];
  openOutput(name: string): RawOutput;
  openVirtualOutput(name: string): RawOutput;
  openInput(name: string, onMessage: (bytes: number[],deltaSeconds?:number) => void, options?: { timing?: boolean; mmc?: boolean }): RawInput;
  openVirtualInput(name: string, onMessage: (bytes: number[]) => void): RawInput;
}
export interface RawOutput {
  send(bytes: number[]): void;
  close(): void;
}
export interface RawInput {
  close(): void;
}

// Accept only the no-payload MMC transport messages. Never relay vendor dumps.
export function transportMmc(bytes: number[]) {
  return bytes.length === 6 && bytes[0] === 0xf0 && bytes[1] === 0x7f &&
    bytes[2]! >= 0 && bytes[2]! < 128 && bytes[3] === 0x06 &&
    [1, 2, 3, 4, 5, 6, 7, 9].includes(bytes[4]!) && bytes[5] === 0xf7;
}

let native: MidiBackend | undefined;

/** CoreMIDI through @julusian/midi, loaded on first use so file-only callers never load the native module. */
export function coreMidi(): MidiBackend {
  if (native) return native;
  const require = createRequire(import.meta.url);
  const lib = require("@julusian/midi") as typeof import("@julusian/midi");
  native = {
    inputs: () => lib.Input.getPortNames(),
    outputs: () => lib.Output.getPortNames(),
    openOutput(name) {
      const out = new lib.Output();
      out.openPortByName(name);
      return { send: (bytes) => out.sendMessage(bytes), close: () => out.destroy() };
    },
    openVirtualOutput(name) {
      const out = new lib.Output();
      out.openVirtualPort(name);
      return { send: (bytes) => out.sendMessage(bytes), close: () => out.destroy() };
    },
    openInput(name, onMessage, options) {
      const input = new lib.Input();
      input.ignoreTypes(!options?.mmc, !options?.timing, true);
      input.on("message", (delta, message) => {
        if (message[0] === 0xf0 && (!options?.mmc || !transportMmc(message))) return;
        onMessage(message,delta);
      });
      try {
        input.openPortByName(name);
      } catch (error) {
        input.destroy();
        throw error;
      }
      return { close: () => input.destroy() };
    },
    openVirtualInput(name, onMessage) {
      const input = new lib.Input();
      input.ignoreTypes(true, true, true);
      input.on("message", (_delta, message) => onMessage(message));
      input.openVirtualPort(name);
      return { close: () => input.destroy() };
    },
  };
  return native;
}

export class PortError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PortError";
  }
}

/** An exact port name, or a case-insensitive part of exactly one name (for example "mpk mini iv midi"). */
export function matchPort(wanted: string, available: string[]): string {
  if (available.includes(wanted)) return wanted;
  const hits = available.filter((name) => name.toLowerCase().includes(wanted.toLowerCase()));
  if (hits.length === 1) return hits[0]!;
  if (hits.length === 0) throw new PortError(`No MIDI port matches "${wanted}". Available: ${available.join(", ") || "none"}.`);
  throw new PortError(`"${wanted}" matches several MIDI ports: ${hits.join(", ")}.`);
}

const clamp7 = (n: number) => Math.min(127, Math.max(0, Math.round(n)));
const channelOf = (ch: number) => {
  if (!Number.isInteger(ch) || ch < 0 || ch > 15) throw new RangeError("MIDI channels are 0-15");
  return ch;
};

/** An output that remembers which notes are sounding, so stopping can always silence them. */
export class MidiOut {
  readonly #raw: RawOutput;
  readonly #sounding = new Set<number>(); // channel * 128 + pitch
  #closed = false;

  constructor(raw: RawOutput) {
    this.#raw = raw;
  }

  send(bytes: number[]): void {
    if (this.#closed) throw new PortError("This MIDI output is closed.");
    const status = bytes[0]! & 0xf0;
    const key = (bytes[0]! & 0x0f) * 128 + (bytes[1] ?? 0);
    if (status === 0x90 && (bytes[2] ?? 0) > 0) this.#sounding.add(key);
    else if (status === 0x80 || status === 0x90) this.#sounding.delete(key);
    this.#raw.send(bytes);
  }

  noteOn(channel: number, pitch: number, velocity: number): void {
    this.send([0x90 | channelOf(channel), clamp7(pitch), Math.max(1, clamp7(velocity))]);
  }
  noteOff(channel: number, pitch: number): void {
    this.send([0x80 | channelOf(channel), clamp7(pitch), 0]);
  }
  controlChange(channel: number, controller: number, value: number): void {
    this.send([0xb0 | channelOf(channel), clamp7(controller), clamp7(value)]);
  }
  programChange(channel: number, program: number): void {
    this.send([0xc0 | channelOf(channel), clamp7(program)]);
  }
  /** -1 to 1, with 0 as the centre. */
  pitchBend(channel: number, amount: number): void {
    const raw = Math.min(16383, Math.max(0, Math.round((Math.max(-1, Math.min(1, amount)) + 1) * 8191.5)));
    this.send([0xe0 | channelOf(channel), raw & 0x7f, raw >> 7]);
  }

  get sounding(): number {
    return this.#sounding.size;
  }

  /** Note-offs for every sounding note, then sustain off, all sound off, all notes off and bend centre on all 16 channels. */
  panic(): void {
    if (this.#closed) return;
    for (const key of this.#sounding) this.#raw.send([0x80 | Math.floor(key / 128), key % 128, 0]);
    this.#sounding.clear();
    for (let ch = 0; ch < 16; ch++) {
      this.#raw.send([0xb0 | ch, 64, 0]);
      this.#raw.send([0xb0 | ch, 120, 0]);
      this.#raw.send([0xb0 | ch, 123, 0]);
      this.#raw.send([0xe0 | ch, 0, 64]);
    }
  }

  close(): void {
    if (this.#closed) return;
    try {
      this.panic();
    } finally {
      this.#closed = true;
      this.#raw.close();
    }
  }
}

export function openOutput(name: string, backend: MidiBackend = coreMidi()): MidiOut {
  return new MidiOut(backend.openOutput(matchPort(name, backend.outputs())));
}

/** A virtual CoreMIDI source other apps can listen to. GarageBand and LMMS see it as an input named `name`. */
export function openVirtualOutput(name = "Snoop", backend: MidiBackend = coreMidi()): MidiOut {
  return new MidiOut(backend.openVirtualOutput(name));
}

export function listPorts(backend: MidiBackend = coreMidi()): { inputs: string[]; outputs: string[] } {
  return { inputs: backend.inputs(), outputs: backend.outputs() };
}

export type TimedMessage = { seconds: number; bytes: number[] };

/** Note-on and note-off messages for MIDI parts, in playing order, timed by the song's tempo map. */
export function scheduleSong(song: Song, partIds?: string[]): TimedMessage[] {
  const out: (TimedMessage & { order: number })[] = [];
  for (const part of song.parts) {
    if (part.kind !== "midi" || (partIds && !partIds.includes(part.id))) continue;
    for (const event of part.expression ?? []) {
      const bytes = event.type === "cc" ? [0xb0 | part.channel, event.controller, event.value]
        : [0xe0 | part.channel, (event.value + 8192) & 127, (event.value + 8192) >> 7];
      out.push({ seconds: tickToSeconds(song, event.tick), bytes, order: -1 });
    }
    for (const note of (part as MidiPart).notes) {
      out.push({ seconds: tickToSeconds(song, note.tick), bytes: [0x90 | part.channel, note.pitch, note.velocity], order: 1 });
      out.push({ seconds: tickToSeconds(song, note.tick + note.duration), bytes: [0x80 | part.channel, note.pitch, 0], order: 0 });
    }
  }
  // At the same moment, note-offs go first so a repeated note restarts cleanly.
  return out.sort((a, b) => a.seconds - b.seconds || a.order - b.order).map(({ seconds, bytes }) => ({ seconds, bytes }));
}

export interface PlayOptions {
  signal?: AbortSignal;
  /** Clock for tests. Returns milliseconds. */
  now?: () => number;
  /** Timer for tests. */
  wait?: (ms: number) => Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Plays timed messages against the wall clock, anchored to the start so timing errors do not
 * add up. Whether it finishes, is aborted or fails, it always ends with a panic.
 * Resolves to "finished" or "stopped".
 */
export async function play(out: MidiOut, messages: TimedMessage[], options: PlayOptions = {}): Promise<"finished" | "stopped"> {
  const now = options.now ?? (() => performance.now());
  const wait = options.wait ?? sleep;
  const start = now();
  try {
    for (const message of messages) {
      for (;;) {
        if (options.signal?.aborted) return "stopped";
        const due = start + message.seconds * 1000 - now();
        if (due <= 1) break;
        await wait(Math.min(due, 20));
      }
      out.send(message.bytes);
    }
    return options.signal?.aborted ? "stopped" : "finished";
  } finally {
    out.panic();
  }
}

/** A recording: every message with its time in seconds from when capture started. */
export interface RawTake {
  port: string;
  startedAt: string;
  durationSeconds: number;
  events: TimedMessage[];
}

export interface Capture {
  readonly port: string;
  /** Messages so far. */
  readonly count: number;
  stop(): RawTake;
}

/** Records from an input such as the MPK mini IV's MIDI port. Nothing is quantized here. */
export function startCapture(port: string, backend: MidiBackend = coreMidi(), now: () => number = () => performance.now()): Capture {
  const name = matchPort(port, backend.inputs());
  const startedAt = new Date().toISOString();
  const start = now();
  const events: TimedMessage[] = [];
  const input = backend.openInput(name, (bytes) => {
    events.push({ seconds: (now() - start) / 1000, bytes: [...bytes] });
  });
  let stopped: RawTake | undefined;
  return {
    port: name,
    get count() {
      return events.length;
    },
    stop() {
      if (stopped) return stopped;
      input.close();
      stopped = { port: name, startedAt, durationSeconds: (now() - start) / 1000, events: [...events] };
      return stopped;
    },
  };
}

export interface TakeNotes {
  notes: Note[];
  /** The channel each note came in on, in the same order as notes. */
  channels: number[];
  /** Seconds from capture start to the first note-on, or null if nothing was played. */
  firstNoteSeconds: number | null;
}

/**
 * Turns a raw take into notes with their played timing, converted to ticks with a tempo map.
 * Pass `offsetSeconds` to move time zero (for example to the first note or a count-in end).
 * A note still held when the take ended is closed at the end of the take.
 */
export function takeToNotes(take: RawTake, timing: { ppq: number; tempos: Tempo[] }, options: { offsetSeconds?: number; channel?: number } = {}): TakeNotes {
  const offset = options.offsetSeconds ?? 0;
  const open = new Map<number, { seconds: number; velocity: number }>();
  const found: { seconds: number; end: number; pitch: number; velocity: number; channel: number }[] = [];
  let firstNoteSeconds: number | null = null;

  const close = (key: number, seconds: number) => {
    const started = open.get(key);
    if (!started) return;
    open.delete(key);
    found.push({ seconds: started.seconds, end: seconds, pitch: key % 128, velocity: started.velocity, channel: Math.floor(key / 128) });
  };

  for (const { seconds, bytes } of take.events) {
    const status = bytes[0]! & 0xf0;
    const channel = bytes[0]! & 0x0f;
    if (options.channel !== undefined && channel !== options.channel) continue;
    const key = channel * 128 + (bytes[1] ?? 0);
    if (status === 0x90 && (bytes[2] ?? 0) > 0) {
      close(key, seconds);
      open.set(key, { seconds, velocity: bytes[2]! });
      firstNoteSeconds ??= seconds;
    } else if (status === 0x80 || status === 0x90) {
      close(key, seconds);
    }
  }
  for (const key of [...open.keys()]) close(key, take.durationSeconds);

  found.sort((a, b) => a.seconds - b.seconds || a.pitch - b.pitch);
  const notes: Note[] = [];
  const channels: number[] = [];
  for (const n of found) {
    const tick = Math.round(secondsToTicks(timing, Math.max(0, n.seconds - offset)));
    const endTick = Math.round(secondsToTicks(timing, Math.max(0, n.end - offset)));
    notes.push({ tick, duration: Math.max(1, endTick - tick), pitch: n.pitch, velocity: n.velocity });
    channels.push(n.channel);
  }
  return { notes, channels, firstNoteSeconds };
}
