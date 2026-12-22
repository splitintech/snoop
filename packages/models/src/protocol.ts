import { randomBytes } from "node:crypto";
import { z } from "zod";

export const presets = {
  "lm-studio": "http://127.0.0.1:1234/v1",
  ollama: "http://127.0.0.1:11434/v1",
  "llama.cpp": "http://127.0.0.1:8080/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  openai: "https://api.openai.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  anthropic: "https://api.anthropic.com/v1",
  custom: "",
};
export const profileId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/);
const modelId = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .regex(/^[^\u0000-\u001f\u007f]+$/);
export const destination = z.strictObject({
  provider: z.enum(["lm-studio", "ollama", "llama.cpp", "openai", "gemini", "openrouter", "anthropic", "custom"]),
  baseUrl: z.string().max(2048).optional(),
  protocol: z.enum(["openai", "anthropic"]).optional(),
});
export const setup = destination.extend({ id: profileId, model: modelId, shareResults: z.boolean().optional() });
export type Config = z.infer<typeof setup>;
export type Endpoint = {
  provider: Config["provider"];
  baseUrl: string;
  protocol: "openai" | "anthropic";
  local: boolean;
};
export type ToolDefinition = { name: string; description: string; inputSchema: Record<string, unknown> };
export type Call = { id: string; name: string; args: Record<string, unknown> };
export type Reply = { text: string; calls: Call[] };
export type Turn =
  | { role: "user"; text: string }
  | ({ role: "assistant" } & Reply)
  | { role: "results"; items: { id: string; text: string; error?: boolean }[] };
const localNames = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function endpoint(q: z.infer<typeof destination>): Endpoint {
  const protocol = q.protocol ?? (q.provider === "anthropic" ? "anthropic" : "openai");
  if (q.provider !== "custom" && protocol !== (q.provider === "anthropic" ? "anthropic" : "openai"))
    throw new Error("Protocol does not match preset");
  const base = q.baseUrl ?? presets[q.provider];
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    throw new Error("Provide an absolute API base URL");
  }
  const local = localNames.has(url.hostname);
  if (
    url.username ||
    url.password ||
    /[?#\\\s]/.test(base) ||
    !(url.protocol === "https:" || (url.protocol === "http:" && local))
  )
    throw new Error("Use HTTPS or an HTTP loopback endpoint, without credentials, query or fragment");
  const baseUrl = url.href.replace(/\/+$/, "");
  if (q.provider !== "custom" && (presets[q.provider].startsWith("http:") ? !local : baseUrl !== presets[q.provider]))
    throw new Error("Use the custom provider for a different API origin");
  return { provider: q.provider, protocol, baseUrl, local };
}

export class ModelError extends Error {
  constructor(
    message: string,
    readonly code: "request" | "response" | "transport" | "authentication",
  ) {
    super(message);
  }
}
function invalid(): never {
  throw new ModelError("Invalid or incomplete model reply", "response");
}
const text = z.string().max(131072);
const callId = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[\w.:-]+$/);
const name = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const args = z.record(z.string(), z.json());
function parseReply(protocol: Endpoint["protocol"], raw: unknown): Reply {
  try {
    let output: Reply;
    if (protocol === "openai") {
      const { message, finish_reason } = z
        .object({
          choices: z
            .array(
              z.object({
                finish_reason: z.string(),
                message: z.object({
                  role: z.literal("assistant"),
                  content: text.nullish(),
                  refusal: text.nullish(),
                  tool_calls: z
                    .array(
                      z.object({
                        id: callId,
                        type: z.literal("function"),
                        function: z.object({ name, arguments: text }),
                      }),
                    )
                    .max(8)
                    .nullish(),
                }),
              }),
            )
            .length(1),
        })
        .parse(raw).choices[0]!;
      const calls = (message.tool_calls ?? []).map((c) => ({
        id: c.id,
        name: c.function.name,
        args: args.parse(JSON.parse(c.function.arguments)),
      }));
      if (finish_reason !== (calls.length ? "tool_calls" : "stop") || (calls.length && message.refusal)) invalid();
      output = { text: message.refusal ?? message.content ?? "", calls };
    } else {
      const { content, stop_reason } = z
        .object({
          role: z.literal("assistant"),
          stop_reason: z.string(),
          content: z
            .array(
              z.discriminatedUnion("type", [
                z.object({ type: z.literal("text"), text }),
                z.object({ type: z.literal("tool_use"), id: callId, name, input: args }),
              ]),
            )
            .max(64),
        })
        .parse(raw);
      const calls = content.flatMap((c) => (c.type === "tool_use" ? [{ id: c.id, name: c.name, args: c.input }] : []));
      if (calls.length ? stop_reason !== "tool_use" : !["end_turn", "stop_sequence", "refusal"].includes(stop_reason))
        invalid();
      output = { text: content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n"), calls };
    }
    if (
      output.calls.length > 8 ||
      new Set(output.calls.map((c) => c.id)).size !== output.calls.length ||
      (!output.calls.length && !output.text.trim())
    )
      invalid();
    return output;
  } catch {
    invalid();
  }
}
function openAI(turn: Turn): unknown[] {
  if (turn.role === "results")
    return turn.items.map((item) => ({ role: "tool", tool_call_id: item.id, content: item.text }));
  if (turn.role === "user" || !turn.calls.length) return [{ role: turn.role, content: turn.text }];
  return [
    {
      role: "assistant",
      content: turn.text || null,
      tool_calls: turn.calls.map((c) => ({
        id: c.id,
        type: "function",
        function: { name: c.name, arguments: JSON.stringify(c.args) },
      })),
    },
  ];
}
function anthropic(turn: Turn) {
  if (turn.role === "results")
    return {
      role: "user",
      content: turn.items.map((r) => ({
        type: "tool_result",
        tool_use_id: r.id,
        content: r.text,
        ...(r.error ? { is_error: true } : {}),
      })),
    };
  if (turn.role === "user" || !turn.calls.length) return { role: turn.role, content: turn.text };
  return {
    role: "assistant",
    content: [
      ...(turn.text ? [{ type: "text", text: turn.text }] : []),
      ...turn.calls.map((c) => ({ type: "tool_use", id: c.id, name: c.name, input: c.args })),
    ],
  };
}

export function modelAdapter(target: Endpoint, apiKey?: string, request: typeof fetch = fetch) {
  target = endpoint(target);
  const isClaude = target.protocol === "anthropic";
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  if (!apiKey && ["gemini", "openai", "anthropic", "openrouter"].includes(target.provider))
    throw new ModelError("An API key is required", "authentication");
  if (isClaude) headers["anthropic-version"] = "2023-06-01";
  if (apiKey) {
    if (!/^[\x21-\x7e]{1,4096}$/.test(apiKey)) throw new ModelError("Invalid API key", "authentication");
    if (isClaude) headers["x-api-key"] = apiKey;
    else headers.authorization = "Bearer " + apiKey;
  }
  async function send(path: string, body?: unknown, signal?: AbortSignal) {
    const deadline = AbortSignal.timeout(90000);
    const data = body ? JSON.stringify(body) : undefined;
    if (data && Buffer.byteLength(data) > 2 * 1024 * 1024) throw new ModelError("Model input is too large", "request");
    try {
      const res = await request(target.baseUrl + path, {
        method: body ? "POST" : "GET",
        headers,
        body: data,
        redirect: "error",
        signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
      });
      if (!res.ok) {
        await res.body?.cancel();
        throw new ModelError(
          "Model API returned HTTP " + res.status,
          [401, 403].includes(res.status)
            ? "authentication"
            : [400, 422].includes(res.status)
              ? "request"
              : "transport",
        );
      }
      const reader = res.body?.getReader();
      if (!reader) invalid();
      let bytes = 0;
      const chunks: Uint8Array[] = [];
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 2 * 1024 * 1024) {
          await reader.cancel();
          invalid();
        }
        chunks.push(value);
      }
      const json = Buffer.concat(chunks).toString("utf8");
      let parsed: unknown;
      try {
        parsed = JSON.parse(json);
      } catch {
        invalid();
      }
      // Treat proxy responses and diagnostics as untrusted too.
      if (
        apiKey &&
        (apiKey.length >= 8
          ? JSON.stringify(parsed).includes(apiKey)
          : JSON.stringify(parsed).includes(JSON.stringify(apiKey)))
      )
        invalid();
      return parsed;
    } catch (e) {
      if (e instanceof ModelError) throw e;
      throw new ModelError(
        signal?.aborted || deadline.aborted
          ? "Model request cancelled or timed out"
          : "Model endpoint unavailable or redirected",
        "transport",
      );
    }
  }
  return {
    async discover(signal?: AbortSignal) {
      const value = await send("/models", undefined, signal);
      const parsed = z.object({ data: z.array(z.object({ id: modelId })).max(10000) }).safeParse(value);
      if (!parsed.success) invalid();
      return [...new Set(parsed.data.data.map((m) => m.id))].sort();
    },
    async complete(model: string, system: string, turns: Turn[], tools: ToolDefinition[] = [], signal?: AbortSignal) {
      const definitions = tools.map((t) => {
        const { $schema, ...parameters } = t.inputSchema;
        return isClaude
          ? { name: t.name, description: t.description, input_schema: parameters }
          : { type: "function", function: { name: t.name, description: t.description, parameters } };
      });
      const payload = {
        model,
        ...(definitions.length ? { tools: definitions } : {}),
        ...(target.provider === "openai" ? { max_completion_tokens: 4096 } : { max_tokens: 4096 }),
        ...(isClaude
          ? { system, messages: turns.map(anthropic) }
          : { messages: [{ role: "system", content: system }, ...turns.flatMap(openAI)] }),
      };
      return parseReply(target.protocol, await send(isClaude ? "/messages" : "/chat/completions", payload, signal));
    },
  };
}
export type Adapter = ReturnType<typeof modelAdapter>;
const challenge: ToolDefinition = {
  name: "snoop_probe",
  description: "Echo the exact nonce. A harmless capability test.",
  inputSchema: {
    type: "object",
    properties: { nonce: { type: "string" } },
    required: ["nonce"],
    additionalProperties: false,
  },
};
export async function probe(adapter: Adapter, model: string, signal?: AbortSignal): Promise<"tools" | "chat-only"> {
  const nonce = () => randomBytes(12).toString("hex");
  const input = nonce(),
    output = nonce();
  const system = "You are testing structured function calls. Follow the user exactly.";
  const turns: Turn[] = [
    {
      role: "user",
      text:
        "Call snoop_probe exactly once with nonce " +
        input +
        ". Then reply only with the value of the result field answer.",
    },
  ];
  try {
    const first = await adapter.complete(model, system, turns, [challenge], signal);
    const call = first.calls[0];
    if (
      first.calls.length !== 1 ||
      !call ||
      call.name !== challenge.name ||
      Object.keys(call.args).length !== 1 ||
      call.args.nonce !== input
    )
      return "chat-only";
    turns.push(
      { role: "assistant", ...first },
      { role: "results", items: [{ id: call.id, text: JSON.stringify({ answer: output }) }] },
    );
    const next = await adapter.complete(model, system, turns, [challenge], signal);
    return !next.calls.length && next.text.trim() === output ? "tools" : "chat-only";
  } catch (e) {
    if (!(e instanceof ModelError) || !["request", "response"].includes(e.code)) throw e;
    // A text-only endpoint may reject the tools parameter entirely.
    const plain = await adapter.complete(model, system, [{ role: "user", text: "Reply with OK." }], [], signal);
    if (plain.calls.length) invalid();
    return "chat-only";
  }
}
