import { randomUUID } from "node:crypto";
import { digest } from "@splitin/spiderman-core";
import type { Journal } from "./repository.js";
import type { Route } from "./routing.js";

export type Event = {
  seq: number;
  us: number;
  sourceDeltaUs?: number;
  route: Route;
  bytes?: number[];
  marker?: string;
};
type Head = {
  id: string;
  song: string;
  revision: number;
  count: number;
  chunks: number;
  tail: string;
  closed: boolean;
  origin?: number;
  elapsed?: number;
  bytes?: number;
  incomplete?: string;
};
export const captureBudget = 1024 ** 3;
export async function captureUsage(journal: Journal, song: string) {
  const ids = (await journal.read<string[]>("takes-" + song)) ?? [];
  let bytes = 0;
  for (const id of ids) {
    const head = await journal.read<Head>("take-" + id);
    if (!head || head.song !== song || head.id !== id)
      throw Error("Capture inventory is incomplete. Recover before arming.");
    if (head.bytes !== undefined) bytes += head.bytes;
    else
      for (let i = 0; i < head.chunks; i++) {
        const chunk = await journal.read("take-" + id + "-" + i);
        if (!chunk) throw Error("Capture inventory is incomplete. Recover before arming.");
        bytes += Buffer.byteLength(JSON.stringify(chunk));
      }
  }
  return { bytes, count: ids.length };
}
export class Capture {
  private head?: Head;
  private start = 0;
  private events: Event[] = [];
  private serial = 0;
  private lastUs = 0;
  private fault?: string;
  private route?: Route;
  private takes = 0;
  private retained = 0;
  constructor(
    private journal: Journal,
    private clock = () => performance.now(),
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
  error?: string;

  get armed() {
    return this.accepting;
  }
  get status() {
    return {
      armed: this.armed,
      elapsed: this.armed ? Math.max(0, this.clock() - this.start) : 0,
      remaining: 500000 - this.serial,
      takes: this.takes,
      retainedBytes: this.retained + (this.head?.bytes ?? 0),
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
  async arm(song: string, revision: number, route: Route) {
    if (this.head) throw Error("Finish the current take first.");
    const head = { id: randomUUID(), song, revision, count: 0, chunks: 0, tail: "", closed: false };
    const list = await this.list(song);
    this.retained = (await captureUsage(this.journal, song)).bytes;
    if (this.retained >= captureBudget)
      throw Error("Recording archive has reached 1 GiB. Start a new song to keep the originals safe.");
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
    this.start = this.clock();
    this.head.origin = Date.now();
    this.accepting = true;
    this.tap(route, undefined, "armed");
    this.timer = setInterval(() => this.pump(), 300);
    this.timer.unref();
  }
  tap(route: Route, bytes?: number[], marker?: string, at = this.clock(), delta?: number) {
    if (!this.accepting) return;
    if (this.events.length >= 4096 || this.count >= 500000) {
      this.fault = "sequence gap at " + this.serial;
      this.error = "Capture buffer full. Stop and retain the recorded prefix.";
      this.accepting = false;
      return;
    }
    const us = Math.round((at - this.start) * 1000);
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
    });
    if (this.events.length === 128) queueMicrotask(() => this.pump());
  }
  private pump() {
    if (this.busy || !this.head || !this.events.length || this.error) return;
    const old = this.head,
      batch = this.events.splice(0, 512);
    const data = JSON.parse(JSON.stringify({ previous: old.tail, events: batch }));
    const next = {
      ...old,
      count: old.count + batch.length,
      chunks: old.chunks + 1,
      tail: digest(data),
      bytes: (old.bytes ?? 0) + Buffer.byteLength(JSON.stringify(data)),
    };
    this.busy = (async () => {
      await this.journal.save("take-" + old.id + "-" + old.chunks, data);
      await this.journal.save("take-" + old.id, next);
      this.head = next;
      if (this.retained + next.bytes >= captureBudget && this.accepting) {
        this.accepting = false;
        this.error = this.fault = "Capture archive limit reached. Finish the take to retain the recorded prefix.";
      }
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
    const elapsed = Math.max(this.lastUs, Math.round((this.clock() - this.start) * 1000));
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
    this.retained += this.head.bytes ?? 0;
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
