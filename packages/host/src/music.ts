import type { EngineCheck } from "./music-readiness.js";
import { mkdir, writeFile, readdir, lstat, rename, open } from "node:fs/promises";
import { join, basename } from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { decodeAudio, wave, RATE } from "@snoop/song";
import type { Credentials } from "@snoop/models";
import {
  authorize,
  verifyEngine,
  existingResult,
  type Progress,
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
  state: z.enum(["queued", "running", "complete", "failed", "unknown_outcome", "cancelled", "submitted"]),
  seconds: z.number().optional(),
  sha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  originalSha256: z.string().optional(),
  referenceSha256: z.string().optional(),
  chargeDigest: z.string().optional(),
  destination: z.string().max(300).optional(),
  configuration: z.string().optional(),
  reconciliation: z.object({ at: z.int(), outcome: z.enum(["processing", "failed", "complete", "owner checked"]),
    evidence: z.string().optional() }).optional(),
  estimatedCents: z.int().nonnegative().optional(),
  requestedSeconds: z.number().optional(),
  durationVerified: z.boolean().optional(),
  formatVerified: z.boolean().optional(),
  sampleRate: z.number().optional(),
  channels: z.int().optional(),
  stage: z.enum(["submitting", "processing", "submitted", "downloading", "validating", "finished"]).optional(),
  percent: z.number().min(0).max(100).optional(),
  usage: z
    .object({ tokens: z.int().optional(), billedCents: z.int().optional(), characters: z.int().optional() })
    .optional(),
  referenceId: z.string().max(128).optional(),
  cancelConfirmed: z.boolean().optional(),
  favorite: z.boolean().optional(),
  costLimitCents: z.int(),
  requestDigest: z.string(),
  message: z.string().optional(),
});
type RecordRow = z.infer<typeof record>;
const job = z.strictObject({ id: z.uuid() });
const referenceApproval = generation
  .pick({ provider: true, requestId: true, destination: true, reference: true, instrumentalReference: true })
  .required({ reference: true });
const run = promisify(execFile);
const fresh = { flag: "wx", mode: 0o600 } as const;
async function dir(path: string, create = false) {
  if (create) await mkdir(path, { recursive: true, mode: 0o700 });
  if (!(await lstat(path)).isDirectory()) throw Error("Unsafe music directory");
}
async function keepFile(folder: string, path: string, data: Buffer) {
  try { await writeFile(path, data, fresh); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    await checkedBytes(folder, basename(path), hash(data));
  }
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
  private active = new Map<
    string,
    { abort: AbortController; done: Promise<void>; progress: Partial<Progress>; chargeDigest?: string }
  >();
  private root: string;
  constructor(
    songs: string,
    private keys: Credentials,
    private scope: string,
    private render: typeof generate = async (q, c, signal, ref, request, update, check) => {
      const verified = check ?? (await verifyEngine(c, AbortSignal.any([signal, AbortSignal.timeout(15000)]), request));
      return generate(q, c, signal, ref, request, update, verified);
    },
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
      this.checkMap.delete(remove.data.provider);
      return { removed: true };
    }
    const result = settings.safeParse(input);
    if (!result.success) throw Error("Invalid music provider settings");
    const c = result.data,
      cap = capabilities(c.provider, c);
    if (!cap.configured)
      throw Error("Enter the worker origin or API key, plus a valid request estimate and limit for paid services.");
    this.keys.set(this.key(c.provider), JSON.stringify(c));
    this.checkMap.delete(c.provider);
    return cap;
  }
  private async save(row: RecordRow) {
    const folder = join(this.root, row.id);
    await dir(this.root);
    await dir(folder);
    const path = join(folder, randomUUID() + ".tmp");
    const file = await open(path, "wx", 0o600);
    try { await file.writeFile(JSON.stringify(row)); await file.sync(); } finally { await file.close(); }
    await rename(path, join(folder, "job.json"));
    const directory = await open(folder, "r");
    try { await directory.sync(); } finally { await directory.close(); }
  }
  async status(id: string) {
    job.parse({ id });
    await dir(this.root);
    const folder = join(this.root, id);
    await dir(folder);
    const row = record.parse(JSON.parse((await checkedBytes(folder, "job.json")).toString()));
    if (row.id !== id) throw Error("Job identity changed");
    if (row.state === "running" || row.state === "queued") {
      const current = this.active.get(id);
      if (current) return { ...row, ...current.progress, position: [...this.active.keys()].indexOf(id) + 1 };
      return {
        ...row,
        state: "unknown_outcome" as const,
        message: "Interrupted. Inspect the provider before another request.",
      };
    }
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
    const progress = this.active.get(row.id)!.progress;
    let checkpoint = Promise.resolve();
    const update = (event: Progress) => {
      Object.assign(progress, event);
      if (!event.referenceId && !event.cancelConfirmed) return;
      const snapshot = { ...row, ...progress };
      checkpoint = checkpoint.then(() => this.save(snapshot));
      return checkpoint;
    };
    try {
      signal.throwIfAborted();
      if (JSON.stringify(c) !== JSON.stringify(this.config(c.provider))) throw Error("Configuration changed");
      const check = this.checked(c);
      if (check?.maxSeconds && q.seconds > check.maxSeconds) throw Error("Duration exceeds worker limit");
      if (q.reference && c.provider === "lyria-4" && !q.instrumentalReference)
        throw Error("Confirm instrumental reference");
      // The installed transport verifies each configured service before first use.
      const data = await this.render(q, c, signal, ref, fetch, update, check);
      await checkpoint;
      signal.throwIfAborted();
      if (progress.stage === "submitted" && !data.length) {
        await this.save({
          ...row,
          ...progress,
          state: "submitted",
          message: "Submitted to the provider library. Check the result there before another request.",
        });
        return;
      }
      await this.retain(row, data, progress, signal);
    } catch {
      await checkpoint.catch(() => {});
      const local = capabilities(c.provider, c).mode === "local";
      await this.save({
        ...row,
        ...progress,
        stage: "finished",
        state: signal.aborted ? "cancelled" : local ? "failed" : "unknown_outcome",
        message: progress.cancelConfirmed
          ? "Worker confirmed cancellation."
          : "No verified take. A submitted job may still run upstream. Inspect it before retrying.",
      });
    }
  }
  private async retain(row: RecordRow, data: Buffer, progress: Partial<Progress>, signal: AbortSignal) {
    if (!row.requestedSeconds) throw Error("Missing original job duration.");
    const folder = join(this.root, row.id);
    progress.stage = "validating";
    const path = join(folder, data.toString("ascii", 0, 4) === "RIFF" ? "original.wav" : "original.mp3");
    await keepFile(folder, path, data);
    const { pcm, frames, info } = await decodeAudio(path);
    signal.throwIfAborted();
    if (frames < RATE || frames > 600 * RATE || !waveform(pcm).some((v) => v > 0.0001))
      throw Error("Invalid or silent output");
    const seconds = frames / RATE;
    const durationVerified = Math.abs(seconds - row.requestedSeconds!) <= Math.max(1, row.requestedSeconds! * 0.05);
    const formatVerified =
      info.channels >= 1 &&
      info.channels <= 2 &&
      info.sampleRate >= 16000 &&
      (row.provider !== "lyria-4" ||
        (info.channels === 2 && info.sampleRate === 48000 && seconds >= 45 && seconds <= 300));
    const take = wave(pcm);
    await keepFile(folder, join(folder, "take.wav"), take);
    await this.save({
      ...row,
      ...progress,
      message: undefined,
      stage: "finished",
      percent: 100,
      state: "complete",
      seconds,
      sampleRate: info.sampleRate,
      channels: info.channels,
      durationVerified,
      formatVerified,
      ...(!durationVerified || !formatVerified
        ? { message: "Duration or format differs from the request. Inspect the full take before use." }
        : {}),
      sha256: hash(take),
      originalSha256: hash(data),
    });
  }
  private reconciling = new Set<string>();
  private async reconcile(p: Provider, destination: string, id: string, history?: string) {
    if (this.active.has(id) || this.reconciling.has(id)) throw Error("Job already active.");
    this.reconciling.add(id);
    try {
      const row = await this.status(id);
      const c = this.config(p);
      if (!c || row.provider !== p || (row.destination && row.destination !== destination) ||
          capabilities(p, c).destination !== destination || (row.configuration && row.configuration !== this.configId(c)))
        throw Error("Review the original job and its provider configuration.");
      if (!["unknown_outcome", "cancelled", "submitted", "failed"].includes(row.state) || row.cancelConfirmed)
        throw Error("Select an interrupted or submitted request.");
      const signal = AbortSignal.timeout(30000);
      const at = Date.now();
      if (row.configuration && row.referenceId && ["ace-step", "stable-audio"].includes(p)) {
        const result = await existingResult(c, row.referenceId, signal);
        const latest = this.config(p);
        if (!latest || this.configId(latest) !== row.configuration) throw Error("Provider changed.");
        const next = { ...row, reconciliation: { at, outcome: result.state } };
        if (result.state === "complete") await this.retain(next, result.data, {}, signal);
        else await this.save({ ...next, state: result.state === "failed" ? "failed" : "submitted",
          message: result.state === "failed" ? "Provider reports the task failed. Check charges before repeating." : "Existing provider task is still processing." });
      } else {
        if (!history) throw Error("Check the original request and charges in provider history, then supply its review reference.");
        await this.save({ ...row, reconciliation: { at, outcome: "owner checked", evidence: hash(Buffer.from(history)) } });
      }
      return this.status(id);
    } finally { this.reconciling.delete(id); }
  }
  private checkMap = new Map<Provider, { config: string; check: EngineCheck }>();
  private refs = new Map<string, { input: string; config: string; expires: number }>();
  private configId(c: Settings) {
    return hash(Buffer.from(JSON.stringify(c)));
  }
  private checked(c: Settings) {
    const saved = this.checkMap.get(c.provider);
    if (saved && saved.config === this.configId(c) && saved.check.checkedAt > Date.now() - 30 * 60 * 1000)
      return saved.check;
    return undefined;
  }
  private describe(p: Provider) {
    const c = this.config(p);
    const check = c && this.checked(c);
    const cap = capabilities(p, c);
    return {
      ...cap,
      verified: !!check,
      check,
      maxSeconds: Math.min(cap.maxSeconds, check?.maxSeconds ?? cap.maxSeconds),
    };
  }
  private async connect(p: Provider, destination: string) {
    const c = this.config(p);
    if (!c || capabilities(p, c).destination !== destination) throw Error("Review the exact destination first");
    this.checkMap.delete(p);
    const check = await verifyEngine(c, AbortSignal.timeout(15000));
    if (JSON.stringify(this.config(p)) !== JSON.stringify(c)) throw Error("Provider changed");
    this.checkMap.set(p, { config: this.configId(c), check });
    return this.describe(p);
  }
  private refId(q: z.infer<typeof referenceApproval>) {
    return hash(Buffer.from(JSON.stringify(referenceApproval.parse(q))));
  }
  private refReady(q: z.infer<typeof referenceApproval>) {
    const receipt = this.refs.get(q.requestId);
    const c = this.config(q.provider);
    return (
      !!c &&
      !!receipt &&
      receipt.expires >= Date.now() &&
      receipt.input === this.refId(q) &&
      receipt.config === this.configId(c)
    );
  }
  private async approveReference(q: z.infer<typeof referenceApproval>) {
    const c = this.config(q.provider);
    const cap = capabilities(q.provider, c);
    if (
      !c ||
      !cap.configured ||
      cap.mode === "local" ||
      !cap.reference ||
      cap.destination !== q.destination ||
      (q.provider === "lyria-4" && !q.instrumentalReference)
    )
      throw Error("Confirm an eligible excerpt and its off-Mac destination first");
    const clip = await this.clip(q.reference);
    if (clip.seconds > 30 || q.reference.sha256 !== clip.sha256)
      throw Error("Reference has changed or exceeds 30 seconds");
    const expires = Date.now() + 900000;
    for (const [id, approval] of this.refs) if (approval.expires < Date.now()) this.refs.delete(id);
    if (this.refs.size >= 100) throw Error("Too many pending reference approvals");
    this.refs.set(q.requestId, { input: this.refId(q), config: this.configId(c), expires });
    return { destination: q.destination, requestId: q.requestId, sha256: q.reference.sha256, expires };
  }
  private async history() {
    const names = await readdir(this.root).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return [];
      throw e;
    });
    const rows = [];
    for (const id of names)
      if (z.uuid().safeParse(id).success) {
        try {
          rows.push(await this.status(id));
        } catch (error) {
          // A reserved directory precedes its atomic job.json write.
          if ((error as NodeJS.ErrnoException).code !== "ENOENT" || !this.active.has(id)) throw error;
        }
      }
    return rows.sort((a, b) => b.created - a.created);
  }
  private tail = Promise.resolve();
  private closing = false;
  async start(input: Generation) {
    const q = generation.parse(input);
    const c = this.config(q.provider);
    if (!c) throw Error("Provider is not configured");
    authorize(q, c);
    const cap = capabilities(q.provider, c);
    const remote = cap.mode !== "local";
    const needsCheck = remote || q.provider !== "ace-step";
    const reviewed = this.checked(c);
    if (needsCheck && (!c.reviewedTerms || !reviewed))
      throw Error("Review provider rights and run a fresh connection check");
    if (q.provider === "suno" && (!c.sunoTool || !this.checked(c)?.tools?.includes(c.sunoTool)))
      throw Error("Choose a verified Suno prompt tool");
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
    // Changing the UUID or estimate must not silently retry an uncertain paid operation.
    const { repeatOf } = q;
    const content = { ...q, repeatOf: undefined, costLimitCents: undefined, requestId: undefined };
    const chargeDigest = c.requestCents > 0 ? hash(Buffer.from(JSON.stringify(content))) : undefined;
    if (chargeDigest) {
      const previous = (await this.history()).find((x) => x.chargeDigest === chargeDigest && x.id !== id);
      if ([...this.active.values()].some((lock) => lock.chargeDigest === chargeDigest))
        throw Error("An identical paid request is active");
      if (
        previous &&
        (previous.state === "unknown_outcome" ||
          previous.state === "submitted" || previous.reconciliation?.outcome === "failed" ||
          (previous.state === "cancelled" && !previous.cancelConfirmed)) &&
        (previous.id !== repeatOf || !["owner checked", "failed"].includes(previous.reconciliation?.outcome ?? ""))
      )
        throw Error("Inspect possible charges and explicitly review a repeat of " + previous.id);
    }
    if (this.closing || this.active.size >= 10) throw Error("Queue unavailable or full");
    if (this.active.has(id)) throw Error("Request already recorded. Check its status.");
    const expires = remote && q.reference ? this.refs.get(id)?.expires : undefined;
    if (remote && q.reference) {
      if (
        !this.refReady({
          requestId: id,
          provider: q.provider,
          destination: q.destination,
          reference: q.reference,
          instrumentalReference: q.instrumentalReference,
        })
      )
        throw Error("Separate approval is required for this off-Mac excerpt");
      this.refs.delete(id);
    }
    if (JSON.stringify(this.config(q.provider)) !== JSON.stringify(c)) throw Error("Provider changed since approval");
    const abort = new AbortController();
    const queued = this.active.size > 0;
    const row: RecordRow = {
      id,
      provider: q.provider,
      created: Date.now(),
      state: queued ? "queued" : "running",
      costLimitCents: q.costLimitCents,
      estimatedCents: c.requestCents,
      requestedSeconds: q.seconds,
      destination: q.destination,
      configuration: this.configId(c),
      chargeDigest,
      requestDigest: hash(Buffer.from(JSON.stringify(q))),
      referenceSha256: q.reference?.sha256,
    };
    const lock = { abort, chargeDigest, done: Promise.resolve(), progress: {} as Partial<Progress> };
    this.active.set(id, lock);
    const previous = this.tail;
    const reserve = (async () => {
      try {
        await mkdir(folder, { mode: 0o700 });
        await this.save(row);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EEXIST") throw Error("Request already recorded. Check its status.");
        throw e;
      }
    })();
    lock.done = reserve
      .then(async () => {
        if (queued && !abort.signal.aborted) {
          const stopped = Promise.withResolvers<void>();
          abort.signal.addEventListener("abort", () => stopped.resolve(), { once: true });
          await Promise.race([previous, stopped.promise]);
        }
        if (abort.signal.aborted || this.closing) {
          await this.save({ ...row, state: "cancelled", cancelConfirmed: true, message: "Cancelled before dispatch." });
          return;
        }
        if (
          (expires !== undefined && expires < Date.now()) ||
          (needsCheck && this.checked(c) !== reviewed) ||
          JSON.stringify(this.config(q.provider)) !== JSON.stringify(c)
        ) {
          await this.save({
            ...row,
            state: "failed",
            message: "Settings, readiness or reference approval changed before dispatch. Review again.",
          });
          return;
        }
        if (queued) await this.save({ ...row, state: "running" });
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(30 * 60 * 1000)]);
        await this.finish(q, c, { ...row, state: "running" }, signal, ref);
      })
      .catch(() => {})
      .finally(() => this.active.delete(id));
    this.tail = Promise.all([previous, lock.done]).then(() => {});
    await reserve;
    return row;
  }
  async close() {
    this.closing = true;
    this.refs.clear();
    this.checkMap.clear();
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
        ...(["generate", "check", "authorize_reference"].includes(name)
          ? {
              sourceDigest: async (args) => {
                const c = this.config(provider.parse(args.provider));
                return hash(
                  Buffer.from(
                    JSON.stringify({
                      config: c ?? null,
                      check: name === "generate" && c ? this.checked(c) : undefined,
                    }),
                  ),
                );
              },
            }
          : {}),
      });
    };
    add(
      "providers",
      "List music provider configuration. Configured providers still need live verification.",
      z.strictObject({}),
      "read",
      async () => providers.map((p) => this.describe(p)),
    );
    add(
      "capabilities",
      "Inspect one music engine, supported inputs, cost limits and destination.",
      z.strictObject({ provider }),
      "read",
      async (q) => this.describe(q.provider),
    );
    add(
      "check",
      "Contact the approved service for model, worker, account, or connector readiness. Sends no prompts or clips.",
      z.strictObject({ provider, destination: z.string().max(300), job: z.uuid().optional(),
        history: z.string().trim().min(3).max(128).optional() }),
      "write",
      (q) => q.job ? this.reconcile(q.provider, q.destination, q.job, q.history) : this.connect(q.provider, q.destination),
    );
    add(
      "authorize_reference",
      "Approve one exact excerpt for one provider destination and one request for 15 minutes. Sends no data.",
      referenceApproval,
      "write",
      (q) => this.approveReference(q),
    );
    add(
      "reference_status",
      "Check whether a request has a separate active reference approval.",
      referenceApproval,
      "read",
      async (q) => ({ approved: this.refReady(q) }),
    );
    add(
      "favorite",
      "Save or remove a take from local favorites.",
      job.extend({ favorite: z.boolean() }),
      "write",
      async (q) => {
        const row = await this.status(q.id);
        if (row.state !== "complete") throw Error("Only completed takes may be saved");
        const updated = { ...row, favorite: q.favorite };
        await this.save(updated);
        return { id: q.id, favorite: q.favorite };
      },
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
    add(
      "history",
      "Browse local receipts without prompts or audio, optionally by provider or favorites.",
      z.strictObject({
        provider: provider.optional(),
        favorites: z.boolean().optional(),
        offset: z.int().nonnegative().default(0),
      }),
      "read",
      async (q) =>
        (await this.history())
          .filter((row) => (!q.provider || q.provider === row.provider) && (!q.favorites || row.favorite))
          .slice(q.offset ?? 0, (q.offset ?? 0) + 100),
    );
    add(
      "usage",
      "Show retained duration, submitted estimates and usage reported by the provider.",
      z.strictObject({ provider }),
      "read",
      async (q) => {
        const jobs = (await this.history()).filter((j) => j.provider === q.provider);
        const charges = jobs.filter((j) => j.usage?.billedCents !== undefined);
        return {
          provider: q.provider,
          requests: jobs.length,
          retainedSeconds: jobs.reduce((n, j) => n + (j.seconds ?? 0), 0),
          estimatedCents: jobs.reduce((n, j) => n + (j.estimatedCents ?? j.costLimitCents), 0),
          reportedCents: charges.length ? charges.reduce((n, j) => n + j.usage!.billedCents!, 0) : null,
          reportedRequests: charges.length,
          tokens: jobs.reduce((n, j) => n + (j.usage?.tokens ?? 0), 0),
          characterCredits: jobs.reduce((n, j) => n + (j.usage?.characters ?? 0), 0),
          uncertain: jobs.filter(
            (j) => j.state === "unknown_outcome" || (j.state === "cancelled" && !j.cancelConfirmed),
          ).length,
        };
      },
    );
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
