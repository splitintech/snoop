import { randomUUID } from "node:crypto";
import { digest } from "@splitin/spiderman-core";
import type { Journal } from "./repository.js";
import type { Route } from "./routing.js";
import type { InputStream, nativeInput } from "./midi-stream.js";

export type Event = {
  seq: number;
  us: number;
  sourceDeltaUs?: number;
  sourceSequence?: number;
  route: Route;
  bytes?: number[];
  marker?: string;
};
type Head = {
  id: string;
  song: string;
  revision: number;
  count: number;
  bytes?: number;
  chunks: number;
  tail: string;
  closed: boolean;
  origin?: number;
  placement?: { startTick: number; preRollMs: number };
  elapsed?: number;
  incomplete?: string;
  clock?: { domain: "CoreMIDI"; epoch: string; numerator: number; denominator: number };
};
export class Capture {
  private head?: Head;
  private start = 0;
  private events: Event[] = [];
  private serial = 0;
  private lastUs = 0;
  private fault?: string;
  private route?: Route;
  private takes = 0;
  private stream?: InputStream;
  private nativeEnd?: number;
  constructor(
    private journal: Journal,
    private clock = () => performance.now(),
    private checkStorage?: () => Promise<void>,
    private openInput?: typeof nativeInput,
  ) {}
  async list(song: string) {
    return (await this.journal.read<string[]>("takes-" + song)) ?? [];
  }
  mark(marker: string) {
    if (this.route) this.tap(this.route, undefined, marker);
  }
  get pending() {
    return !!this.head;
  }
  private busy?: Promise<void>;
  private timer?: NodeJS.Timeout;
  private accepting = false;
  private preparing = false;
  error?: string;

  get armed() {
    return this.accepting;
  }
  get status() {
    return {
      armed: this.armed,
      elapsed: this.armed ? Math.max(0, this.clock() - this.start) : 0,
      remaining: 500000 - this.serial,
      storedBytes: this.head?.bytes ?? 0,
      takes: this.takes,
      source: this.route?.source,
      part: this.route?.part,
      recording: this.armed && this.count > 0,
      count: this.count,
      error: this.error,
    };
  }
  get count() {
    return this.serial;
  }
  async arm(song: string, revision: number, route: Route, placement = { startTick: 0, preRollMs: 0 }) {
    if (this.head) throw Error("Finish the current take first.");
    await this.checkStorage?.();
    const head = { id: randomUUID(), song, revision, placement, count: 0, bytes: 0, chunks: 0, tail: "", closed: false };
    const list = await this.list(song);
    await this.journal.save("take-" + head.id, head);
    await this.journal.save("takes-" + song, [...list, head.id]);
    this.takes = list.length + 1;
    await this.journal.save("recent-take-" + song, { id: head.id });
    this.head = head;
    this.error = undefined;
    this.serial = 0;
    this.lastUs = 0;
    this.fault = undefined;
    this.route = route;
    this.nativeEnd = undefined;
    const acknowledge = () => {
      this.start = this.clock();
      this.head!.origin = Date.now();
      this.accepting = true;
      this.append(route, undefined, "armed", 0);
    };
    this.preparing = true;
    try {
    if (this.openInput) {
      let source = route;
      const stream = this.openInput(route, {
        ready: (epoch, numerator, denominator) => {
          this.head!.clock = { domain: "CoreMIDI", epoch, numerator, denominator };
          acknowledge();
        },
        message: (seq, us, bytes) => {
          if (source.channels.includes(bytes[0]! & 15)) this.append(source, bytes, undefined, us, undefined, seq);
        },
        marker: (us, text, target) => { source = target; this.append(source, undefined, text, us); },
        end: (us) => { this.nativeEnd = us; },
        lost: () => {
          if (!this.fault) this.error = this.fault = "Native MIDI input interrupted. Retain the captured prefix.";
          this.accepting = false;
        },
      });
      this.stream = stream;
      await stream.ready;
    } else acknowledge();
    await this.journal.save("take-" + head.id, this.head);
    } catch (error) {
      this.preparing = false;
      await this.finish("arm not acknowledged");
      throw error;
    }
    this.preparing = false;
    if (this.events.length >= 128) this.pump();
    this.timer = setInterval(() => this.pump(), 300);
    this.timer.unref();
  }
  tap(route: Route, bytes?: number[], marker?: string, at = this.clock(), delta?: number) {
    if (!this.accepting) return;
    if (this.stream) {
      // Monitoring has its own listener. Only the timestamped native tap writes the take.
      if (marker) this.stream.mark(marker, route);
      return;
    }
    this.append(route, bytes, marker, Math.round((at - this.start) * 1000), delta);
  }
  private append(route: Route, bytes: number[] | undefined, marker: string | undefined, us: number,
    delta?: number, sourceSequence?: number) {
    if (!this.accepting) return;
    if (this.events.length >= 4096 || this.count >= 500000) {
      this.fault = "sequence gap at " + this.serial;
      this.error = "Capture buffer full. Stop and retain the recorded prefix.";
      this.accepting = false;
      return;
    }
    if (us < 0) return;
    if (us < this.lastUs || !Number.isSafeInteger(us)) {
      this.error = this.fault = "Clock discontinuity";
      this.accepting = false;
      return;
    }
    this.lastUs = us;
    if (marker && ["unplugged", "interrupted", "emergency"].includes(marker)) this.fault = marker;
    this.route = route;
    this.events.push({
      seq: this.serial++,
      us,
      route,
      bytes,
      marker,
      sourceDeltaUs: delta === undefined ? undefined : Math.round(delta * 1e6),
      sourceSequence,
    });
    if (this.events.length === 128) queueMicrotask(() => this.pump());
  }
  private pump() {
    if (this.preparing || this.busy || !this.head || !this.events.length || this.error) return;
    const old = this.head,
      batch = this.events.splice(0, 512);
    const data = JSON.parse(JSON.stringify({ previous: old.tail, events: batch }));
    const next = { ...old, count: old.count + batch.length, chunks: old.chunks + 1,
      bytes: (old.bytes ?? 0) + Buffer.byteLength(JSON.stringify(data)), tail: digest(data) };
    this.busy = (async () => {
      if (old.chunks % 16 === 0) await this.checkStorage?.();
      await this.journal.save("take-" + old.id + "-" + old.chunks, data);
      await this.journal.save("take-" + old.id, next);
      this.head = next;
    })()
      .catch(() => {
        this.events.unshift(...batch);
        this.fault = "disk interruption";
        this.error = "Could not flush MIDI. Keep Snoop open and retry Finish take.";
        this.accepting = false;
      })
      .finally(() => {
        this.busy = undefined;
      });
  }
  async finish(interruption?: string) {
    if (interruption) this.fault = interruption;
    if (this.stream) {
      await this.stream.stop();
      this.stream = undefined;
    }
    const elapsed = Math.max(this.lastUs, this.nativeEnd ?? (this.head?.origin ? Math.round((this.clock() - this.start) * 1000) : 0));
    clearInterval(this.timer);
    this.accepting = false;
    // A queued drain may start on the very next microtask after Disarm.
    await Promise.resolve();
    while (this.busy) await this.busy;
    if (!this.head) return;
    this.error = undefined;
    while (this.events.length) {
      this.pump();
      await this.busy;
      if (this.error) throw Error(this.error);
    }
    await this.journal.save("take-" + this.head.id, {
      ...this.head,
      elapsed,
      closed: !this.fault,
      ...(this.fault ? { incomplete: this.fault } : {}),
    });
    this.head = undefined;
  }
  async recover(song: string, id?: string) {
    const latest = id ? { id } : await this.journal.read<{ id: string }>("recent-take-" + song);
    if (!latest) return null;
    const head = await this.journal.read<Head>("take-" + latest.id);
    if (!head || head.song !== song || head.id !== latest.id) throw Error("MIDI take is unavailable.");
    const events: Event[] = [];
    let tail = "";
    for (let i = 0; i < head.chunks; i++) {
      const data = await this.journal.read<{ previous: string; events: Event[] }>("take-" + head.id + "-" + i);
      if (!data || data.previous !== tail) throw Error("MIDI chunk missing.");
      events.push(...data.events);
      tail = digest(data);
    }
    if (tail !== head.tail || events.length !== head.count) throw Error("MIDI take integrity check failed.");
    if (events.some((x, i) => x.seq !== undefined && x.seq !== i)) throw Error("MIDI sequence gap");
    return { head, events };
  }
}
