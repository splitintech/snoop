import { StudioModels, type Credentials } from "@snoop/models";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ConnectorError, type ActionReceipt, type Operation } from "@splitin/spiderman-contracts";
import { Engine, digest, type Provider, type Store, type Vault } from "@splitin/spiderman-core";
import { failure, publicSpec, riskOf, type Args, type Tool, type Spec } from "./tools.js";

const owner = "local";
const day = 86400000;
const key = z.string().min(8).max(128);
const envelope = z.strictObject({
  params: z.record(z.string(), z.json()),
  resource: z.string().optional(),
  sourceDigest: z.string().optional(),
  validatedDigest: z.string(),
});
const variant = (tool: Spec, level = tool.risk) => tool.name + (level === tool.risk ? "" : ".elevated");
type Job = {
  id: string;
  startedAt: number;
  updatedAt: number;
  state: "running" | "succeeded" | "failed" | "unknown_outcome";
  output?: string;
  error?: string;
};
type Detail = { ref: string };
type Invocation = { tool: Tool; args: Args };
const dispatched = (risk: string) => risk === "write" || risk === "destructive";

export class Dispatcher {
  studio?: import("./studio/coordinator.js").Studio;
  readonly engine: Engine;
  readonly models: StudioModels;
  private connections = new Map<string, string>();
  private start = new Map<string, Invocation>();
  private pending = new Map<string, Promise<void>>();
  private tail = Promise.resolve();
  private serving = true;
  private proposals = Promise.resolve();
  private tools = new Map<string, Tool>();
  constructor(
    private store: Store,
    private vault: Vault,
    tools: Tool[],
    modelKeys: Credentials,
    readonly music: import("./music.js").Music,
    private now = Date.now,
  ) {
    this.engine = new Engine(store, vault, now);
    this.models = new StudioModels(
      this,
      {
        async load() {
          const record = await store.transaction((tx) => tx.get<Detail>("runtime", "models"));
          return record ? vault.get(owner, record.ref) : undefined;
        },
        async save(settings) {
          const ref = await vault.put(owner, "model-settings", settings);
          await store.transaction((tx) => tx.put("runtime", "models", owner, { ref }));
        },
      },
      modelKeys,
    );
    for (const t of tools) {
      if (this.tools.has(t.name)) throw new Error("Duplicate operation " + t.name);
      this.tools.set(t.name, t);
    }
    for (const provider of new Set(tools.map((t) => t.provider))) {
      const operations: Operation[] = [];
      const entries = new Map<string, Tool>();
      for (const t of tools.filter((t) => t.provider === provider)) {
        for (const risk of new Set([t.risk, t.escalate?.risk].filter((r) => r !== undefined))) {
          const name = variant(t, risk);
          entries.set(name, t);
          operations.push({
            name,
            risk,
            scopes: ["local"],
            input: envelope,
            ...(t.resourceKey && risk === "write" ? { resourceKeys: ["resource"] } : {}),
          });
        }
      }
      const adapter: Provider = {
        manifest: { provider, version: "1", qualification: "automated_only", transport: "local", operations },
        verify: async () => ({ accountId: "studio", scopes: ["local"] }),
        execute: async (name, input, ctx) => {
          const t = entries.get(name)!;
          const args = envelope.parse(input).params;
          try {
            const validated = await t.validate(args);
            if (
              variant(t, riskOf(t, validated)) !== name ||
              this.resource(t, validated) !== input.resource ||
              input.validatedDigest !== digest(validated)
            )
              throw new ConnectorError("operation_changed");
            if (t.sourceDigest && (await t.sourceDigest(validated)) !== input.sourceDigest)
              throw new ConnectorError("source_manifest_changed");
            this.studio?.guard(t);
            await ctx.beforeDispatch!();
            if (t.job) {
              const id = ctx.actionId,
                time = this.now();
              await this.writeJob({ id, startedAt: time, updatedAt: time, state: "running" });
              this.start.set(id, { tool: t, args });
              return { data: { jobId: id }, providerId: id };
            }
            return { data: (await t.run(args)) ?? null };
          } catch (e) {
            const err = failure(e, dispatched(t.risk) || !!t.escalate);
            await this.detail(ctx.actionId, err.message);
            throw new ConnectorError(err.uncertain ? "inspect_before_retry" : "operation_failed", err.uncertain);
          }
        },
      };
      this.engine.register(adapter);
    }
  }
  private resource(t: Tool, args: Args) {
    const value = t.resourceKey ? args[t.resourceKey] : undefined;
    return typeof value === "string" ? value : undefined;
  }
  list() {
    return [...this.tools.values()].map(publicSpec);
  }
  private writeJob(job: Job) {
    return this.store.transaction((tx) => tx.put("job", job.id, owner, job));
  }
  private async detail(id: string, message: string) {
    const ref = await this.vault.put(owner, "detail:" + id, message, this.now() + day);
    await this.store.transaction((tx) => tx.put("detail", id, owner, { id, ref }));
  }
  async init() {
    const existing = await this.engine.connections(owner);
    for (const name of this.engine.providers.keys()) {
      const c =
        existing.find((x) => x.provider === name && x.status === "ready") ??
        (await this.engine.connect(owner, name, {}));
      await this.vault.get(owner, (await this.engine.connection(owner, c.id)).credentialRef);
      this.connections.set(name, c.id);
    }
    // One process owns this store. A previous process cannot still be running.
    // Never replay an interrupted dispatch, including a job handed off just before exit.
    await this.store.transaction(async (tx) => {
      for (const j of await tx.list<Job>("job", owner)) {
        if (j.state === "running") {
          j.state = "unknown_outcome";
          j.error = "worker_interrupted";
          j.updatedAt = this.now();
          await tx.put("job", j.id, owner, j);
        }
      }
      for (const a of await tx.list<ActionReceipt>("action", owner)) {
        if (a.state === "running") {
          a.state = "unknown_outcome";
          a.error = "worker_interrupted";
          delete a.leaseToken;
          delete a.leaseUntil;
        } else if (a.state === "queued" || a.state === "awaiting_approval") {
          // A changed app, port set or tool policy requires a fresh proposal.
          a.state = "cancelled";
          a.error = "host_restarted";
        } else continue;
        a.updatedAt = this.now();
        await tx.put("action", a.id, owner, a);
      }
    });
    await this.engine.maintenance();
    // The engine retires terminal receipts after 90 days. Drop their auxiliary records too.
    await this.store.transaction(async (tx) => {
      for (const kind of ["job", "detail"]) {
        for (const record of await tx.list<{ id: string }>(kind, owner)) {
          if (record.id && !(await tx.get("action", record.id))) await tx.remove(kind, record.id);
        }
      }
    });
  }
  private async finish(id: string, invocation: Invocation) {
    const { tool, args } = invocation;
    const job = await this.store.transaction((tx) => tx.get<Job>("job", id));
    if (!job || job.state !== "running") return;
    try {
      this.studio?.guard(tool);
      const value = await tool.run(args);
      job.output = await this.vault.put(owner, "job:" + id, value ?? null, this.now() + day);
      job.state = "succeeded";
    } catch (e) {
      const err = failure(e, dispatched(tool.risk) || !!tool.escalate);
      job.state = err.uncertain ? "unknown_outcome" : "failed";
      job.error = err.uncertain ? "inspect_before_retry" : "job_failed";
      await this.detail(id, err.message);
    }
    job.updatedAt = this.now();
    await this.writeJob(job);
  }
  private pump() {
    const work = this.tail.then(async () => {
      for (;;) {
        const a = await this.engine.runOnce();
        if (!a) break;
        const invoke = this.start.get(a.id);
        this.start.delete(a.id);
        if (!invoke || a.state !== "succeeded") continue;
        // Only start work after Spiderman has committed the ticket and released the lease.
        const job = this.finish(a.id, invoke)
          .catch(() =>
            this.writeJob({
              id: a.id,
              state: "unknown_outcome",
              startedAt: a.createdAt,
              updatedAt: this.now(),
              error: "job_store_failure",
            }),
          )
          .finally(() => this.pending.delete(a.id));
        this.pending.set(a.id, job);
        void job.catch(() => {});
      }
    });
    this.tail = work.catch(() => {});
    return work;
  }
  private summary(a: ActionReceipt) {
    const { id, operation, state, inputDigest, createdAt, updatedAt, attempts, error, policyId, connectionId } = a;
    return {
      id,
      operation,
      state,
      inputDigest,
      createdAt,
      updatedAt,
      attempts,
      error,
      policyId,
      connectionId,
      risk: this.engine.providers
        .get([...this.connections].find(([, v]) => v === connectionId)?.[0] ?? "")
        ?.manifest.operations.find((o) => o.name === operation)?.risk,
    };
  }
  async status(id: string) {
    const a = await this.engine.action(owner, id);
    const j = await this.store.transaction((tx) => tx.get<Job>("job", id));
    const result: Args = { ...this.summary(a) };
    if (j)
      Object.assign(result, {
        jobId: id,
        state: j.state,
        startedAt: j.startedAt,
        updatedAt: j.updatedAt,
        error: j.error,
      });
    if (result.state === "succeeded") {
      try {
        result.result = j ? await this.vault.get(owner, j.output!) : await this.engine.result(owner, id);
      } catch {
        result.resultUnavailable = true;
      }
    }
    if (result.error) {
      const d = await this.store.transaction((tx) => tx.get<Detail>("detail", id));
      if (d) result.message = await this.vault.get(owner, d.ref).catch(() => undefined);
    }
    if (result.state === "unknown_outcome") result.next = "Inspect the app and files before proposing another action.";
    return result;
  }
  async validate(name: string, raw: Args) {
    const tool = this.tools.get(name);
    if (!tool) throw new Error("Unknown or disabled tool");
    await tool.validate(envelope.shape.params.parse(raw));
  }
  async submit(name: string, raw: Args = {}, idempotencyKey?: string) {
    if (!this.serving) throw new Error("Host shutting down");
    const tool = this.tools.get(name);
    if (!tool) throw new Error("Unknown or disabled tool");
    const params = envelope.shape.params.parse(raw);
    const validated = await tool.validate(params);
    const operation = variant(tool, riskOf(tool, validated));
    const resource = this.resource(tool, validated);
    const input = {
      params,
      validatedDigest: digest(validated),
      ...(resource ? { resource } : {}),
      ...(tool.sourceDigest ? { sourceDigest: await tool.sourceDigest(validated) } : {}),
    };
    const connectionId = this.connections.get(tool.provider)!;
    const derived =
      tool.name === "snoop_apply_to_copy" || tool.name.startsWith("snoop_send_to_") || tool.name === "snoop_export";
    const requestKey =
      idempotencyKey !== undefined
        ? digest({ custom: key.parse(idempotencyKey) })
        : derived
          ? digest({ operation, input })
          : randomUUID();
    const proposal = this.proposals.then(async () => {
      if (!this.serving) throw new Error("Host shutting down");
      const expected = digest({ connectionId, operation, input });
      const history = !idempotencyKey && (derived || dispatched(riskOf(tool, validated))) ? await this.receipts() : [];
      if (!idempotencyKey && dispatched(riskOf(tool, validated))) {
        const prior = history.find(
          (x) =>
            x.inputDigest === expected &&
            ["running", "awaiting_approval", "queued", "unknown_outcome"].includes(x.state),
        );
        if (prior) return prior;
      }
      let effectiveKey = requestKey;
      if (derived && !idempotencyKey) {
        // A rejected or expired proposal must be made reviewable again.
        const previous = history.filter((a) => a.inputDigest === expected && a.state === "cancelled");
        if (previous.length) effectiveKey = digest({ requestKey, cancelled: previous.length });
      }
      return this.engine.submit(owner, { connectionId, operation, input, idempotencyKey: effectiveKey });
    });
    this.proposals = proposal.then(
      () => {},
      () => {},
    );
    const a = await proposal;
    if (a.state === "queued") await this.pump();
    return this.status(a.id);
  }
  async receipts() {
    const actions = await this.engine.actions(owner);
    const jobs = await this.store.transaction((tx) => tx.list<Job>("job", owner));
    const byId = new Map(jobs.map((j) => [j.id, j]));
    return actions
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((a) => {
        const job = byId.get(a.id);
        return {
          ...this.summary(a),
          ...(job ? { jobId: a.id, state: job.state, updatedAt: job.updatedAt, error: job.error } : {}),
        };
      });
  }
  async preview(id: string) {
    const { action, input } = await this.engine.preview(owner, id);
    return { ...this.summary(action), input };
  }
  async approve(id: string, expectedDigest: string) {
    await this.engine.approve(owner, id, expectedDigest);
    await this.pump();
    return this.status(id);
  }
  async cancel(id: string) {
    return this.summary(await this.engine.cancel(owner, id));
  }
  policies() {
    return this.engine.policies(owner);
  }
  removePolicy(id: string) {
    return this.engine.removePolicy(owner, id);
  }
  async grant(raw: Args) {
    const data = z
      .strictObject({
        tool: z.string(),
        resources: z.array(z.string().min(1).max(128)).min(1).max(100),
        expiresAt: z.int(),
        maxActions: z.int().positive(),
      })
      .parse(raw);
    const t = this.tools.get(data.tool);
    if (!t?.resourceKey || t.risk !== "write") throw new Error("Requires a resource-scoped write operation");
    return this.engine.policy(owner, {
      connectionId: this.connections.get(t.provider),
      operations: [t.name],
      resources: data.resources,
      maxActions: data.maxActions,
      expiresAt: data.expiresAt,
    });
  }
  async drain() {
    this.serving = false;
    await this.models.close();
    await this.proposals;
    await this.tail;
    await Promise.allSettled(this.pending.values());
  }
}
