import { randomUUID } from "node:crypto";
import { Entry } from "@napi-rs/keyring";
import { z } from "zod";
import { command, type Dispatch } from "./commands.js";
import { Conversations, chatInput } from "./runner.js";
import { setup, profileId, destination, endpoint, modelAdapter, probe, presets } from "./protocol.js";
export * from "./protocol.js";
export * from "./commands.js";
export { chatInput, type ChatInput } from "./runner.js";

export interface Credentials {
  get(id: string): string | null;
  set(id: string, key: string): void;
  delete(id: string): void;
}
export function credentials(ephemeral = false, service = "net.splitin.snoop.models"): Credentials {
  if (ephemeral) {
    const keys = new Map<string, string>();
    return {
      get: (id) => keys.get(id) ?? null,
      set: (id, key) => {
        keys.set(id, key);
      },
      delete: (id) => {
        keys.delete(id);
      },
    };
  }
  const entry = (id: string) => new Entry(service, id);
  return {
    get: (id) => entry(id).getPassword(),
    set: (id, key) => entry(id).setPassword(key),
    delete: (id) => {
      entry(id).deleteCredential();
    },
  };
}
const saved = setup.extend({
  credential: z.uuid().optional(),
  mode: z.enum(["chat-only", "tools"]),
  checkedAt: z.number().int(),
});
const state = z.strictObject({ profiles: z.array(saved).max(64), active: profileId.nullable() });
type Profile = z.infer<typeof saved>;
type State = z.infer<typeof state>;
export interface Settings {
  load(): Promise<unknown>;
  save(state: State): Promise<void>;
}
function view({ credential, ...profile }: Profile) {
  const target = endpoint(profile);
  return { ...profile, ...target, hasKey: !!credential, shareResults: profile.shareResults ?? target.local };
}
function keyInput(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Expected a settings object");
  const { apiKey, ...data } = raw as Record<string, unknown>;
  if (apiKey !== undefined && (typeof apiKey !== "string" || !/^[\x21-\x7e]{1,4096}$/.test(apiKey)))
    throw new Error("Invalid API key");
  return { data, apiKey };
}
function check(value: unknown) {
  const result = state.safeParse(value);
  if (!result.success) throw new Error("Model settings are invalid");
  return result.data;
}
export class StudioModels {
  private sessions: Conversations;
  private running?: Promise<unknown>;
  private abort = new AbortController();
  private disabled = new Set<string>();
  constructor(
    private dispatch: Dispatch,
    private settings: Settings,
    private keys: Credentials,
    private request: typeof fetch = fetch,
  ) {
    this.sessions = new Conversations(dispatch);
  }
  // No keychain reads, network discovery or inference when rendering the chooser.
  async planner() {
    const state = check((await this.settings.load()) ?? { profiles: [], active: null });
    const p = state.profiles.find((x) => x.id === state.active);
    if (!p) return null;
    const { local, baseUrl } = endpoint(p);
    return {
      id: p.id,
      model: p.model,
      local,
      baseUrl,
      checkedAt: p.checkedAt,
      eligible: !this.disabled.has(p.id) && p.mode === "tools" && Date.now() - p.checkedAt < 30 * 86400000,
    };
  }
  async propose(
    expected: NonNullable<Awaited<ReturnType<StudioModels["planner"]>>>,
    message: string,
    schema: Record<string, unknown>,
    signal: AbortSignal,
  ) {
    const selected = await this.planner();
    if (!selected?.eligible || JSON.stringify(selected) !== JSON.stringify(expected))
      throw Error("Review the chosen tool-capable profile. You can still use manual controls.");
    const profiles = check(await this.settings.load());
    const p = profiles.profiles.find((x) => x.id === profiles.active);
    if (
      !p ||
      p.id !== expected.id ||
      p.model !== selected.model ||
      endpoint(p).baseUrl !== selected.baseUrl ||
      p.checkedAt !== selected.checkedAt ||
      p.mode !== "tools"
    )
      throw Error("Model changed");
    const key = p.credential ? this.keys.get(p.credential) : null;
    if (p.credential && !key) throw Error("Reconnect this profile or use manual controls.");
    const result = await modelAdapter(endpoint(p), key ?? undefined, this.request).complete(
      p.model,
      "Propose a bounded plan using propose_steps once. No actions execute here. Only use part IDs from the request. Steps run in order. List earlier step IDs in after. Use wait for manual user tasks. Never request credentials or external tools.",
      [{ role: "user", text: message }],
      [{ name: "propose_steps", description: "Draft an editable local Snoop arrangement", inputSchema: schema }],
      AbortSignal.any([this.abort.signal, signal, AbortSignal.timeout(45000)]),
    );
    if (result.calls.length !== 1 || result.calls[0]!.name !== "propose_steps")
      throw Error("No valid plan returned. Use manual controls.");
    return result.calls[0]!.args;
  }
  async close() {
    this.abort.abort();
    await this.running?.catch(() => {});
    this.sessions.clear();
  }
  // The single-owner service serializes profile changes with active turns so
  // credentials and capabilities cannot change midway through dispatch.
  async handle(method: string, path: string, input: unknown = {}, cancel?: AbortSignal): Promise<unknown> {
    if (this.abort.signal.aborted || cancel?.aborted) throw new Error("Model service closed");
    if (method === "POST" && path === "/v1/commands") {
      const q = z.strictObject({ command: z.string() }).parse(input);
      return command(this.dispatch, q.command);
    }
    if (
      method === "POST" &&
      path === "/v1/chat" &&
      typeof (input as { message?: unknown })?.message === "string" &&
      (input as { message: string }).message.trimStart().startsWith("/")
    ) {
      const q = chatInput.parse(input);
      return { mode: "command", result: await command(this.dispatch, q.message) };
    }
    if (this.running) throw new Error("A model request is already in progress");
    const task = this.run(method, path, input, cancel);
    this.running = task;
    try {
      return await task;
    } finally {
      this.running = undefined;
    }
  }
  private async run(method: string, path: string, input: unknown, cancel?: AbortSignal) {
    const signal = AbortSignal.any([this.abort.signal, AbortSignal.timeout(180000), ...(cancel ? [cancel] : [])]);
    const data = check((await this.settings.load()) ?? { profiles: [], active: null });
    const find = (id: string | null) => {
      const p = data.profiles.find((p) => p.id === id);
      if (!p) throw new Error("Select a configured model or use /help for model-free commands");
      return p;
    };
    const save = () => this.settings.save(check(data));
    const adapter = (p: Profile) => {
      const key = p.credential ? this.keys.get(p.credential) : null;
      if (p.credential && !key) throw new Error("Model credential unavailable. Configure the profile again.");
      return modelAdapter(endpoint(p), key ?? undefined, this.request);
    };
    const quarantine = async (p: Profile) => {
      this.disabled.add(p.id);
      p.mode = "chat-only";
      await save();
    };
    if (path === "/v1/models" && method === "GET")
      return {
        presets,
        profiles: data.profiles.map((p) => view(this.disabled.has(p.id) ? { ...p, mode: "chat-only" } : p)),
        active: data.active,
      };
    if (path === "/v1/models/discover" && method === "POST") {
      const { apiKey, data: fields } = keyInput(input);
      const target = endpoint(destination.parse(fields));
      return { models: await modelAdapter(target, apiKey, this.request).discover(signal) };
    }
    if (path === "/v1/models" && method === "POST") {
      const { apiKey, data: fields } = keyInput(input);
      const config = setup.parse(fields);
      if (data.profiles.some((p) => p.id === config.id))
        throw new Error("Profile already exists. Use a new ID or remove the old profile first.");
      if (data.profiles.length >= 64) throw new Error("Profile limit reached");
      // Save a credential with the exact endpoint and protocol that passed setup.
      const target = endpoint(config);
      const mode = await probe(modelAdapter(target, apiKey, this.request), config.model, signal);
      signal.throwIfAborted();
      const credential = apiKey ? randomUUID() : undefined;
      const profile = {
        ...config,
        baseUrl: target.baseUrl,
        protocol: target.protocol,
        mode,
        credential,
        checkedAt: Date.now(),
      };
      if (credential && apiKey) this.keys.set(credential, apiKey);
      data.profiles.push(profile);
      data.active ??= profile.id;
      try {
        await save();
      } catch (e) {
        if (credential) this.keys.delete(credential);
        throw e;
      }
      this.disabled.delete(profile.id);
      return view(profile);
    }
    const match = path.match(/^\/v1\/models\/([a-z0-9_-]+)(?:\/(select|probe|rotate))?$/);
    if (match) {
      const p = find(match[1]!);
      if (method === "POST" && match[2] === "rotate") {
        const { apiKey, data: fields } = keyInput(input);
        z.strictObject({}).parse(fields);
        if (!apiKey || !p.credential) throw Error("A saved key and a replacement key are required");
        const previous = p.credential;
        if (this.keys.get(previous) === apiKey) throw Error("Use a new credential");
        const mode = await probe(modelAdapter(endpoint(p), apiKey, this.request), p.model, signal);
        signal.throwIfAborted();
        if (mode !== "tools" && p.mode === "tools") throw Error("Replacement failed the tool check");
        const next = randomUUID();
        this.keys.set(next, apiKey);
        try {
          if (this.keys.get(next) !== apiKey) throw Error("Could not verify replacement");
          p.credential = next;
          p.mode = mode;
          p.checkedAt = Date.now();
          await save();
        } catch (e) {
          this.keys.delete(next);
          throw e;
        }
        this.sessions.clear(p.id);
        this.disabled.delete(p.id);
        this.keys.delete(previous);
        return view(p);
      }
      z.strictObject({}).parse(input);
      if (method === "DELETE" && !match[2]) {
        if (p.credential) this.keys.delete(p.credential);
        data.profiles = data.profiles.filter((x) => x.id !== p.id);
        if (data.active === p.id) data.active = null;
        await save();
        this.sessions.clear(p.id);
        return { removed: true };
      }
      if (method === "POST" && match[2] === "select") {
        data.active = p.id;
        await save();
        return { active: p.id };
      }
      if (method === "POST" && match[2] === "probe") {
        await quarantine(p);
        this.sessions.clear(p.id);
        p.mode = await probe(adapter(p), p.model, signal);
        p.checkedAt = Date.now();
        await save();
        this.disabled.delete(p.id);
        return view(p);
      }
    }
    if (method === "POST" && path === "/v1/chat") {
      const q = chatInput.parse(input);
      const p = find(q.profile ?? data.active);
      return this.sessions.turn(q, {
        profile: p.id,
        model: p.model,
        canCall: p.mode === "tools" && !this.disabled.has(p.id),
        shareResults: view(p).shareResults,
        adapter: adapter(p),
        signal,
        quarantine: () => quarantine(p),
      });
    }
    throw new Error("Unknown model route");
  }
}
