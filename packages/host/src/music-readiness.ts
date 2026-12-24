import { z } from "zod";
import { createHash } from "node:crypto";
import type { Provider, Settings } from "./generators.js";

const id = z.string().regex(/^[\w.-]{1,128}$/);
const runtimes = {
  yue2: "YuE2",
  heartmula: "HeartMuLa",
  diffrhythm2: "DiffRhythm2",
  musicgen: "AudioCraft",
} as const;
const capacity = z.int().nonnegative();
const worker = z.object({
  protocol: z.literal("snoop.music/1"),
  ready: z.literal(true),
  model: id,
  runtime: id,
  version: id,
  license: id,
  inputs: z.array(z.enum(["text", "lyrics"])),
  output: z.literal("wav"),
  maxSeconds: z.int().min(10).max(600),
  cancellable: z.boolean(),
  hardware: z.object({
    acceleration: z.enum(["cuda", "mps", "cpu", "rocm", "mlx"]),
    availableMemoryMiB: capacity,
    requiredMemoryMiB: capacity.positive(),
    availableStorageMiB: capacity,
    requiredStorageMiB: capacity.positive(),
  }),
});
export interface EngineCheck {
  provider: Provider;
  destination: string;
  checkedAt: number;
  scope: "model" | "worker" | "account" | "connector";
  runtime?: string;
  version?: string;
  maxSeconds?: number;
  license?: string;
  hardware?: z.infer<typeof worker>["hardware"];
  cancellable?: boolean;
  tools?: string[];
  schemaDigest?: string;
}

// Avoid forwarding a response body or URL into history, errors or receipts.
async function bounded(response: Response, max = 1024 * 1024) {
  if (!response.ok || !response.body) throw Error("Provider connection refused");
  let size = 0;
  const data = [];
  for await (const chunk of response.body) {
    if ((size += chunk.length) > max) throw Error("Provider reply too large");
    data.push(chunk);
  }
  return Buffer.concat(data).toString();
}

export async function probeEngine(
  c: Settings,
  destination: string,
  signal: AbortSignal,
  request = fetch,
): Promise<EngineCheck> {
  const base = { provider: c.provider, destination, checkedAt: Date.now() };
  const bearer: Record<string, string> = c.apiKey ? { authorization: "Bearer " + c.apiKey } : {};
  const get = async (path: string, headers = bearer) =>
    JSON.parse(await bounded(await request(destination + path, { headers, redirect: "error", signal })));
  try {
    switch (c.provider) {
      case "ace-step": {
        const health = await get("/health");
        const model = await get("/v1/models");
        const current = id.parse(model.data.default_model);
        if (
          health.data.status !== "ok" ||
          health.data.service !== "ACE-Step API" ||
          !/^acestep-v15(?:-|$)/i.test(current) ||
          !model.data.models.some((m: { name: string }) => m.name === current)
        )
          throw Error();
        return { ...base, scope: "model", runtime: current, version: id.parse(health.data.version) };
      }
      case "lyria-4": {
        const model = await get("/v1beta/models/lyria-4", { "x-goog-api-key": c.apiKey! });
        if (model.name !== "models/lyria-4" || !model.supportedGenerationMethods?.includes("generateContent"))
          throw Error();
        return { ...base, scope: "model", runtime: "lyria-4" };
      }
      case "elevenlabs":
        if (!(await get("/v1/user", { "xi-api-key": c.apiKey! })).user_id) throw Error();
        return { ...base, scope: "account" };
      case "stable-audio":
        if (typeof (await get("/v1/user/balance")).credits !== "number") throw Error();
        return { ...base, scope: "account" };
      case "suno": {
        const { tools, digest } = await suno(c, signal, request);
        return { ...base, scope: "connector", tools, schemaDigest: digest };
      }
      case "udio":
        throw Error();
      default: {
        const response = worker.parse(await get("/v1/music/capabilities?model=" + c.provider));
        const h = response.hardware;
        if (
          response.model !== c.provider ||
          response.runtime !== runtimes[c.provider] ||
          !response.inputs.includes("text") ||
          (c.provider !== "musicgen" && !response.inputs.includes("lyrics")) ||
          h.availableStorageMiB < h.requiredStorageMiB ||
          h.availableMemoryMiB < h.requiredMemoryMiB
        )
          throw Error();
        return {
          ...base,
          scope: "worker",
          runtime: response.runtime,
          version: response.version,
          license: response.license,
          hardware: h,
          maxSeconds: response.maxSeconds,
          cancellable: response.cancellable,
        };
      }
    }
  } catch {
    throw Error("Connection check failed. Check credentials, provider, model, hardware and server version.");
  }
}

const mcpTool = z.object({
  name: id,
  inputSchema: z
    .object({
      properties: z.record(z.string(), z.unknown()).default({}),
      required: z.array(z.string()).default([]),
    })
    .passthrough(),
});
async function suno(c: Settings, signal: AbortSignal, request: typeof fetch) {
  if (c.provider !== "suno" || !c.apiKey) throw Error("Authorize the official Suno connector first");
  const headers: Record<string, string> = {
    Authorization: "Bearer " + c.apiKey,
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
  };
  let seq = 0;
  async function rpc(method: string, params: unknown, notice = false) {
    const requestId = ++seq;
    const response = await request("https://api.suno.com/mcp", {
      method: "POST",
      headers: { ...headers },
      signal,
      redirect: "error",
      body: JSON.stringify({ jsonrpc: "2.0", method, params, ...(!notice && { id: requestId }) }),
    });
    if (!response.ok) throw Error("Connector request failed");
    if (notice) {
      await response.body?.cancel();
      return;
    }
    if (method === "initialize") {
      const session = response.headers.get("mcp-session-id");
      if (session && /^[\x21-\x7e]{1,512}$/.test(session)) headers["Mcp-Session-Id"] = session;
    }
    const result = (payload: string) => {
      const event = JSON.parse(payload);
      if (event.jsonrpc !== "2.0" || event.id !== requestId) return;
      if (!event.result || event.error || event.result.isError) throw Error("Connector operation failed");
      return event.result;
    };
    const limit = method === "tools/call" ? 96 * 1024 * 1024 : 1024 * 1024;
    if (response.headers.get("content-type")?.startsWith("text/event-stream") && response.body) {
      let text = "",
        size = 0;
      const decoder = new TextDecoder();
      for await (const block of response.body) {
        if ((size += block.length) > limit) throw Error("Connector reply too large");
        text += decoder.decode(block, { stream: true });
        const parts = text.split(/\r?\n\r?\n/);
        text = parts.pop()!;
        for (const part of parts) {
          const data = part
            .split(/\r?\n/)
            .filter((x) => x.startsWith("data:"))
            .map((x) => x.slice(5))
            .join("\n");
          if (data) {
            const value = result(data);
            if (value) return value;
          }
        }
      }
      throw Error("Incomplete connector event");
    }
    return result(await bounded(response, limit));
  }
  const init = await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "Snoop", version: "1.0" },
  });
  if (!["2025-06-18", "2025-03-26"].includes(init.protocolVersion) || !init.capabilities?.tools)
    throw Error("Unsupported connector");
  headers["MCP-Protocol-Version"] = init.protocolVersion;
  await rpc("notifications/initialized", {}, true);
  const list = z
    .array(mcpTool)
    .max(1000)
    .parse((await rpc("tools/list", {})).tools);
  const compatible = list.filter(
    (t) =>
      /(?:generate|create|compose|make)/i.test(t.name) &&
      !/(delete|update|publish|upload|remove|share)/i.test(t.name) &&
      (t.inputSchema.properties.prompt as { type?: string } | undefined)?.type === "string" &&
      t.inputSchema.required.every((key) => key === "prompt"),
  );
  const digest = createHash("sha256").update(JSON.stringify(compatible)).digest("hex");
  return { tools: compatible.map((t) => t.name), digest, rpc };
}

export async function invokeSuno(
  c: Settings,
  signal: AbortSignal,
  request: typeof fetch,
  prompt: string,
  check?: EngineCheck,
): Promise<{ audio?: Buffer; id?: string }> {
  if (!c.sunoTool || check?.provider !== "suno" || !check.tools?.includes(c.sunoTool))
    throw Error("Choose a compatible prompt tool and verify the connector");
  const client = await suno(c, signal, request);
  if (client.digest !== check.schemaDigest) throw Error("Review changed connector tools");
  const response = await client.rpc("tools/call", { name: c.sunoTool, arguments: { prompt } });
  const audio = response.content?.find((x: { type: string }) => x.type === "audio");
  if (audio && ["audio/wav", "audio/mpeg"].includes(audio.mimeType) && typeof audio.data === "string")
    return { audio: Buffer.from(audio.data, "base64") };
  // A library-only response cannot be automatically downloaded or classified as a local take.
  const ref = id.safeParse(response.structuredContent?.id);
  return ref.success ? { id: ref.data } : {};
}
