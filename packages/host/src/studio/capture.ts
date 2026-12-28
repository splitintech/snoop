import { randomUUID } from "node:crypto";
import { digest } from "@splitin/spiderman-core";
import type { Journal } from "./repository.js";
import type { Route } from "./routing.js";

type Event = { us: number; route: Route; bytes?: number[]; marker?: string };
type Head = {
  id: string;
  song: string;
  revision: number;
  count: number;
  chunks: number;
  tail: string;
  closed: boolean;
};
export class Capture {
  private head?: Head;
  private start = 0;
  private events: Event[] = [];
  private busy?: Promise<void>;
  private timer?: NodeJS.Timeout;
  private accepting = false;
  error?: string;
  constructor(private journal: Journal) {}
  get armed() {
    return this.accepting;
  }
  get status() {
    return { armed: this.armed, recording: this.armed && this.count > 0, count: this.count, error: this.error };
  }
  get count() {
    return (this.head?.count ?? 0) + this.events.length;
  }
  async arm(song: string, revision: number, route: Route) {
    if (this.head) throw Error("Finish the current take first.");
    const head = { id: randomUUID(), song, revision, count: 0, chunks: 0, tail: "", closed: false };
    await this.journal.save("take-" + head.id, head);
    await this.journal.save("recent-take-" + song, { id: head.id });
    this.head = head;
    this.error = undefined;
    this.start = performance.now();
    this.accepting = true;
    this.tap(route, undefined, "armed");
    this.timer = setInterval(() => this.pump(), 300);
    this.timer.unref();
  }
  tap(route: Route, bytes?: number[], marker?: string) {
    if (!this.accepting) return;
    if (this.events.length >= 4096 || this.count >= 500000) {
      this.error = "Capture buffer full. Stop and retain the recorded prefix.";
      this.accepting = false;
      return;
    }
    this.events.push({ us: Math.round((performance.now() - this.start) * 1000), route, bytes, marker });
    if (this.events.length >= 128) this.pump();
  }
  private pump() {
    if (this.busy || !this.head || !this.events.length || this.error) return;
    const old = this.head,
      batch = this.events.splice(0, 512);
    const data = JSON.parse(JSON.stringify({ previous: old.tail, events: batch }));
    const next = { ...old, count: old.count + batch.length, chunks: old.chunks + 1, tail: digest(data) };
    this.busy = (async () => {
      await this.journal.save("take-" + old.id + "-" + old.chunks, data);
      await this.journal.save("take-" + old.id, next);
      this.head = next;
    })()
      .catch(() => {
        this.events.unshift(...batch);
        this.error = "Could not flush MIDI. Keep Snoop open and retry Finish take.";
        this.accepting = false;
      })
      .finally(() => {
        this.busy = undefined;
      });
  }
  async finish() {
    clearInterval(this.timer);
    this.accepting = false;
    await this.busy;
    if (!this.head) return;
    this.error = undefined;
    while (this.events.length) {
      this.pump();
      await this.busy;
      if (this.error) throw Error(this.error);
    }
    await this.journal.save("take-" + this.head.id, { ...this.head, closed: true });
    this.head = undefined;
  }
  async recover(song: string) {
    const latest = await this.journal.read<{ id: string }>("recent-take-" + song);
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
    return { head, events };
  }
}
