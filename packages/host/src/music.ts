import { mkdir, writeFile, readdir, lstat, rename } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { decodeAudio, wave, RATE } from "@snoop/song";
import type { Credentials } from "@snoop/models";
import {
  authorize,
  capabilities,
  generate,
  provider,
  providers,
  settings,
  selection,
  generation,
  type Settings,
  type Provider,
  type Generation,
} from "./generators.js";
import { hash, checkedBytes } from "./transfers.js";
import { schema, type Tool } from "./tools.js";

const record = z.strictObject({
  id: z.uuid(),
  provider,
  created: z.int(),
  state: z.enum(["running", "complete", "failed", "unknown_outcome", "cancelled", "submitted"]),
  seconds: z.number().optional(),
  sha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  originalSha256: z.string().optional(),
  costLimitCents: z.int(),
  requestDigest: z.string(),
  message: z.string().optional(),
});
type RecordRow = z.infer<typeof record>;
const job = z.strictObject({ id: z.uuid() });
const run = promisify(execFile);
const fresh = { flag: "wx", mode: 0o600 } as const;
async function dir(path: string, create = false) {
  if (create) await mkdir(path, { recursive: true, mode: 0o700 });
  if (!(await lstat(path)).isDirectory()) throw Error("Unsafe music directory");
}
export function waveform(pcm: Buffer) {
  const peaks: number[] = [];
  for (let i = 0; i < 120; i++) {
    let peak = 0;
    for (let k = Math.floor((i * pcm.length) / 240) * 2; k < Math.floor(((i + 1) * pcm.length) / 240) * 2; k += 2)
      peak = Math.max(peak, Math.abs(pcm.readInt16LE(k)));
    peaks.push(peak / 32768);
  }
  return peaks;
}
export class Music {
  private active = new Map<string, { abort: AbortController; done: Promise<void> }>();
  private root: string;
  constructor(
    songs: string,
    private keys: Credentials,
    private scope: string,
    private render = generate,
  ) {
    this.root = join(songs, ".music");
  }
  private key(p: Provider) {
    return "music-" + this.scope + "-" + p;
  }
  private config(p: Provider) {
    const raw = this.keys.get(this.key(p));
    return raw ? settings.parse(JSON.parse(raw)) : undefined;
  }
  configure(input: unknown) {
    const remove = z.strictObject({ provider, remove: z.literal(true) }).safeParse(input);
    if (remove.success) {
      const id = this.key(remove.data.provider);
      if (this.keys.get(id)) this.keys.delete(id);
      return { removed: true };
    }
    const result = settings.safeParse(input);
    if (!result.success) throw Error("Invalid music provider settings");
    const c = result.data,
      cap = capabilities(c.provider, c);
    if (!cap.configured)
      throw Error("Enter the worker origin or API key, plus a valid request estimate and limit for paid services.");
    this.keys.set(this.key(c.provider), JSON.stringify(c));
    return cap;
  }
  private async save(row: RecordRow) {
    const folder = join(this.root, row.id);
    await dir(this.root);
    await dir(folder);
    const path = join(folder, randomUUID() + ".tmp");
    await writeFile(path, JSON.stringify(row), fresh);
    await rename(path, join(folder, "job.json"));
  }
  async status(id: string) {
    job.parse({ id });
    await dir(this.root);
    const folder = join(this.root, id);
    await dir(folder);
    const row = record.parse(JSON.parse((await checkedBytes(folder, "job.json")).toString()));
    if (row.id !== id) throw Error("Job identity changed");
    if (row.state === "running" && !this.active.has(id))
      return {
        ...row,
        state: "unknown_outcome" as const,
        message: "Interrupted. Inspect the provider before another request.",
      };
    return row;
  }
  async clip(q: z.infer<typeof selection>) {
    const row = await this.status(q.id);
    if (row.state !== "complete" || !row.sha256) throw Error("Generation is not complete");
    const data = await checkedBytes(join(this.root, q.id), "take.wav", row.sha256);
    const a = Math.round(q.start * RATE),
      b = q.end === undefined ? (data.length - 44) / 4 : Math.round(q.end * RATE);
    if (a < 0 || b <= a || b * 4 + 44 > data.length) throw Error("Clip outside take");
    const pcm = data.subarray(44 + a * 4, 44 + b * 4),
      wav = wave(pcm);
    return { wav, sha256: hash(wav), seconds: (b - a) / RATE, peaks: waveform(pcm), provider: row.provider };
  }
  private async finish(q: Generation, c: Settings, row: RecordRow, signal: AbortSignal, ref?: Buffer) {
    const folder = join(this.root, row.id);
    try {
      const data = await this.render(q, c, signal, ref);
      signal.throwIfAborted();
      const path = join(folder, data.toString("ascii", 0, 4) === "RIFF" ? "original.wav" : "original.mp3");
      await writeFile(path, data, fresh);
      const { pcm, frames } = await decodeAudio(path);
      signal.throwIfAborted();
      if (frames < RATE || frames > 600 * RATE || !waveform(pcm).some((v) => v > 0.0001))
        throw Error("Invalid or silent output");
      const take = wave(pcm);
      await writeFile(join(folder, "take.wav"), take, fresh);
      await this.save({
        ...row,
        state: "complete",
        seconds: frames / RATE,
        sha256: hash(take),
        originalSha256: hash(data),
      });
    } catch {
      // Never expose response bodies, provider URLs, authentication headers or prompts.
      const local = c.endpoint?.startsWith("http:") || (!c.endpoint && c.provider === "ace-step");
      await this.save({
        ...row,
        state: signal.aborted ? "cancelled" : local ? "failed" : "unknown_outcome",
        message: "No verified take. A submitted job may still run upstream. Inspect it before retrying.",
      });
    }
  }
  async start(q: Generation) {
    const c = this.config(q.provider);
    if (!c) throw Error("Provider is not configured");
    authorize(q, c);
    if (this.active.size) throw Error("Wait for the active music job to finish or cancel it.");
    let ref: Buffer | undefined;
    if (q.reference) {
      const clip = await this.clip(q.reference);
      if (clip.seconds > 30 || clip.sha256 !== q.reference.sha256)
        throw Error("Review the exact audio excerpt, up to 30 seconds");
      ref = clip.wav;
    }
    const id = q.requestId,
      folder = join(this.root, id);
    await dir(this.root, true);
    if (this.active.size) throw Error("Another job started");
    const abort = new AbortController();
    const row: RecordRow = {
      id,
      provider: q.provider,
      created: Date.now(),
      state: "running",
      costLimitCents: q.costLimitCents,
      requestDigest: hash(Buffer.from(JSON.stringify(q))),
    };
    const lock = { abort, done: Promise.resolve() };
    this.active.set(id, lock);
    try {
      await mkdir(folder, { mode: 0o700 }); // Exclusive even across restarts. Never resubmit billed jobs.
      await this.save(row);
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(30 * 60 * 1000)]);
      lock.done = this.finish(q, c, row, signal, ref)
        .catch(() => {})
        .finally(() => this.active.delete(id));
      return row;
    } catch (e) {
      this.active.delete(id);
      if ((e as NodeJS.ErrnoException).code === "EEXIST") throw Error("Request already recorded. Check its status.");
      throw e;
    }
  }
  async close() {
    for (const x of this.active.values()) x.abort.abort();
    await Promise.all([...this.active.values()].map((x) => x.done));
  }
  tools() {
    const items: Tool[] = [];
    const add = <T extends z.ZodObject>(
      name: string,
      description: string,
      input: T,
      risk: Tool["risk"],
      fn: (q: z.infer<T>) => Promise<unknown>,
    ) => {
      items.push({
        name: "snoop_music_" + name,
        description,
        inputSchema: schema(input),
        provider: "song",
        toolset: "snoop.music",
        risk,
        validate: async (args) => input.parse(args),
        run: async (args) => fn(input.parse(args)),
        ...(name === "generate"
          ? {
              sourceDigest: async (args) =>
                hash(Buffer.from(JSON.stringify(this.config(provider.parse(args.provider)) ?? null))),
            }
          : {}),
      });
    };
    add(
      "providers",
      "List music provider configuration. Configured providers still need live verification.",
      z.strictObject({}),
      "read",
      async () => providers.map((p) => capabilities(p, this.config(p))),
    );
    add(
      "capabilities",
      "Inspect one music engine, supported inputs, cost limits and destination.",
      z.strictObject({ provider }),
      "read",
      async (q) => capabilities(q.provider, this.config(q.provider)),
    );
    add(
      "generate",
      "Submit one reviewed generation. Include exact provider destination, new request UUID and owner cost ceiling. Poll by UUID.",
      generation,
      "write",
      (q) => this.start(q),
    );
    add("status", "Check a generation by its request UUID.", job, "read", async (q) => this.status(q.id));
    add("cancel", "Stop local processing. A submitted remote job can still incur charges.", job, "write", async (q) => {
      const lock = this.active.get(q.id);
      if (!lock) throw Error("No active job");
      lock.abort.abort();
      await lock.done;
      return this.status(q.id);
    });
    add("history", "Read local generation receipts without prompts or audio.", z.strictObject({}), "read", async () => {
      const names = await readdir(this.root).catch((e: NodeJS.ErrnoException) => {
        if (e.code === "ENOENT") return [];
        throw e;
      });
      const rows = [];
      for (const id of names) if (z.uuid().safeParse(id).success) rows.push(await this.status(id));
      return rows.sort((a, b) => b.created - a.created).slice(0, 100);
    });
    add(
      "select_clip",
      "Validate a full take or excerpt in seconds. Return a waveform and exact digest.",
      selection,
      "read",
      async (q) => {
        const { wav, ...safe } = await this.clip(q);
        return safe;
      },
    );
    add("preview", "Listen to up to 30 seconds at reduced gain on this Mac.", selection, "write", async (q) => {
      const { wav, seconds } = await this.clip(q);
      const path = join(this.root, q.id, randomUUID() + ".wav");
      await writeFile(path, wave(wav.subarray(44, 44 + RATE * 4 * 30)), fresh);
      try {
        await run("/usr/bin/afplay", ["-v", "0.25", path], { timeout: 35000 });
        return { seconds: Math.min(seconds, 30) };
      } finally {
        await import("node:fs/promises").then((fs) => fs.unlink(path));
      }
    });
    return items;
  }
}
