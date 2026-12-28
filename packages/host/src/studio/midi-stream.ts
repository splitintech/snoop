import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { Route } from "./routing.js";

type Events = {
  ready(epoch: string, numerator: number, denominator: number): void;
  message(seq: number, us: number, bytes: number[]): void;
  marker(us: number, text: string, route: Route): void;
  end(us: number): void;
  lost(): void;
};
export type InputStream = {
  ready: Promise<void>;
  mark(text: string, route: Route): void;
  stop(): Promise<void>;
};
export function nativeInput(route: Route, events: Events): InputStream {
  const binary = fileURLToPath(new URL("../../bin/studio-midi", import.meta.resolve("@snoop/ax")));
  const child = spawn(binary, [String(route.source), String(route.device)], { stdio: ["pipe", "pipe", "ignore"] });
  const marks = new Map<number, { text: string; route: Route }>();
  let next = 0,
    serial = 0,
    armed = false,
    ending = false,
    ended = false;
  let start!: () => void, failStart!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => {
    start = resolve;
    failStart = reject;
  });
  const lost = () => {
    if (!armed) failStart(Error("The selected physical MIDI source could not be armed."));
    events.lost();
  };
  const startup = setTimeout(() => {
    lost();
    child.kill();
  }, 5000);
  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    const [type, ...fields] = line.split(" ");
    if (fields.some((x) => !/^\d+$/.test(x))) {
      lost();
      child.kill();
      return;
    }
    const [a = -1, b = -1, c = -1, d = -1, e = -1] = fields.map(Number);
    if (type === "ready" && fields.length === 3 && !armed && b > 0 && c > 0) {
      armed = true;
      clearTimeout(startup);
      events.ready(fields[0]!, b, c);
      start();
    } else if (
      type === "event" &&
      armed &&
      fields.length === 5 &&
      a === serial &&
      Number.isSafeInteger(b) &&
      c >= 128 &&
      c <= 239 &&
      d <= 127 &&
      e <= 127
    ) {
      serial++;
      events.message(a, b, (c & 0xe0) === 0xc0 ? [c, d] : [c, d, e]);
    } else if (type === "mark" && armed && fields.length === 2 && marks.has(a)) {
      const m = marks.get(a)!;
      marks.delete(a);
      events.marker(b, m.text, m.route);
    } else if (type === "end" && ending && marks.size === 0 && fields.length === 1) {
      ended = true;
      events.end(a);
    } else {
      lost();
      child.kill();
    }
  });
  child.stdin.on("error", () => {
    if (!ending) lost();
  });
  const closed = new Promise<void>((resolve) => {
    child.once("error", lost);
    child.once("close", () => {
      clearTimeout(startup);
      if (!ended) lost();
      resolve();
    });
  });
  return {
    ready,
    mark(text, target) {
      if (ending || marks.size >= 128) {
        lost();
        return;
      }
      marks.set(++next, { text, route: structuredClone(target) });
      child.stdin.write(next + "\n");
    },
    async stop() {
      if (!ending) {
        ending = true;
        child.stdin.end("stop\n");
      }
      const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
      try {
        await closed;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
