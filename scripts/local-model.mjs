// An optional OpenAI-compatible loopback endpoint backed by SystemLanguageModel.
// The helper returns structured decisions. Only the Snoop host can dispatch them.
import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { z } from "zod";
const binary = fileURLToPath(new URL("../packages/models/bin/snoop-local-model", import.meta.url));
const model = "apple-on-device";
const tool = z.object({
  type: z.literal("function"),
  function: z.object({
    name: z
      .string()
      .regex(/^[a-z0-9_]{1,96}$/)
      .refine((x) => x !== "answer"),
    description: z.string(),
    parameters: z.record(z.string(), z.unknown()),
  }),
});
const request = z.object({
  model: z.literal(model),
  stream: z.literal(false).optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant", "tool"]),
        content: z.string().nullable(),
        tool_calls: z.array(z.object({ function: z.object({ name: z.string(), arguments: z.string() }) })).optional(),
      }),
    )
    .min(1)
    .max(64),
  tools: z.array(tool).max(32).default([]),
});

// Supply types, never pre-filled values. Where a user supplied an explicit
// argument object, omit optional fields they did not request.
function argumentShape({ properties, required = [] }, message) {
  if (!properties || typeof properties !== "object" || Array.isArray(properties) || !Array.isArray(required)) return;
  const fields = Object.keys(properties);
  if (fields.length === 0 || fields.length > 32 || required.some((k) => !fields.includes(k))) return;
  let explicit;
  const start = message.indexOf("{");
  if (start >= 0) {
    try {
      const keys = Object.keys(JSON.parse(message.slice(start)));
      if (keys.every((k) => fields.includes(k)) && required.every((k) => keys.includes(k))) explicit = keys;
    } catch {
      // Natural language can include braces.
    }
  }
  const shape = [];
  for (const name of explicit ?? fields) {
    const type = properties[name]?.type;
    if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) || !["string", "number", "integer", "boolean"].includes(type))
      return;
    shape.push({ name, type, optional: !explicit && !required.includes(name) });
  }
  return shape.length ? shape : undefined;
}

export function format(input) {
  const { messages, tools } = request.parse(input);
  const system = messages[0].role === "system" ? messages.shift().content : "";
  const last = messages.at(-1);
  if (!["tool", "user"].includes(last?.role)) throw Error("Expected user or receipt");
  const index = messages.findLastIndex((m) => m.role === "user");
  if (index < 0) throw Error("No user message");
  const turn = messages.slice(index);
  const result = last.role === "tool";
  // A result ends the decision for this turn. Never let text in an app reply trigger a new tool.
  // Keep explicit requests within the on-device context window. The model
  // still chooses whether to call a function and generates all arguments.
  const mentioned = new Set((turn[0].content ?? "").match(/[a-z0-9_]+/g) ?? []);
  const named = tools.filter((t) => mentioned.has(t.function.name));
  const definitions = result ? [] : (named.length ? named : tools).map((t) => t.function);
  const names = definitions.map((t) => t.name);
  if (new Set(names).size !== names.length) throw Error("Duplicate function");
  const history = messages
    .slice(0, index)
    .map((m) => m.role + ": " + (m.content ?? ""))
    .join("\n")
    .slice(-1250);
  const prompt = [
    history && "Previous conversation:\n" + history,
    names.length &&
      "Functions:\n" +
        definitions.map((t) => t.name + " " + t.description + " Arguments: " + JSON.stringify(t.parameters)).join("\n"),
    ...turn.map((m) => m.role + ": " + (m.content ?? JSON.stringify(m.tool_calls))),
    result &&
      "The requested function ran. Use the result to give the exact reply requested by the user. No extra formatting.",
  ]
    .filter(Boolean)
    .join("\n");
  if (prompt.length > 30000) throw Error("Prompt too long");
  return {
    system:
      (system ?? "") +
      (names.length
        ? " Choose a function when the user asks to call it. Copy arguments exactly as JSON. Otherwise answer in text."
        : ""),
    names,
    argumentShape:
      definitions.length === 1 ? argumentShape(definitions[0].parameters, turn[0].content ?? "") : undefined,
    prompt,
  };
}
export function response(names, decision) {
  const { name, content } = z.object({ name: z.string(), content: z.string() }).parse(decision);
  const call = name !== "answer";
  if (call) {
    if (!names.includes(name)) throw Error("Unexpected tool");
    z.record(z.string(), z.unknown()).parse(JSON.parse(content));
  }
  const message = call
    ? {
        role: "assistant",
        content: null,
        tool_calls: [{ id: "call_" + randomUUID(), type: "function", function: { name, arguments: content } }],
      }
    : { role: "assistant", content };
  return { model, choices: [{ index: 0, finish_reason: call ? "tool_calls" : "stop", message }] };
}
export function generate(job, signal) {
  return new Promise((resolve, reject) => {
    const child = execFile(binary, [], { timeout: 80000, signal, maxBuffer: 256 * 1024 }, (error, stdout) => {
      if (error) return reject(Error("Generation failed"));
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(Error("Invalid helper response"));
      }
    });
    child.stdin.on("error", reject);
    child.stdin.end(JSON.stringify(job));
  });
}
// Only ask the local model to regenerate malformed JSON before returning any
// tool call. Never retry a network failure, an unadvertised name or a receipt.
export async function validatedDecision(job, infer, signal) {
  signal.throwIfAborted();
  const first = await infer(job, signal);
  signal.throwIfAborted();
  try {
    return response(job.names, first);
  } catch (error) {
    if (!(error instanceof SyntaxError) || job.names.length !== 1 || job.names[0] !== first.name) throw error;
  }
  const prompt =
    job.prompt +
    "\nYour previous arguments were invalid JSON. Generate the arguments again from the original user request. " +
    "Return one complete JSON object. Use double quotes around strings and keys only. Numbers must be unquoted. No Markdown.";
  if (prompt.length > 30000) throw Error("Prompt too long");
  const second = await infer({ ...job, prompt, regenerate: true }, signal);
  signal.throwIfAborted();
  if (second?.name !== first.name) throw Error("Unexpected tool after invalid arguments");
  return response(job.names, second);
}
export async function serve(port = 0, infer = generate) {
  let busy = false;
  const server = createServer(async (req, res) => {
    const send = (status, value) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(value));
    };
    if (
      req.headers.host !== "127.0.0.1:" + req.socket.localPort ||
      req.headers.origin !== undefined ||
      req.headers["sec-fetch-site"] === "cross-site"
    )
      return send(403, {});
    if (req.method === "GET" && req.url === "/v1/models") return send(200, { data: [{ id: model }] });
    if (req.method !== "POST" || req.url !== "/v1/chat/completions") return send(404, {});
    if (req.headers["content-type"]?.split(";")[0] !== "application/json") return send(415, {});
    const chunks = [];
    let bytes = 0;
    try {
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 256 * 1024) return send(413, {});
        chunks.push(chunk);
      }
      const job = format(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      if (busy) return send(429, {});
      busy = true;
      try {
        const controller = new AbortController();
        res.once("close", () => controller.abort());
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(80000)]);
        send(200, await validatedDecision(job, infer, signal));
      } catch (error) {
        if (error instanceof SyntaxError || error instanceof z.ZodError)
          send(422, { error: "Invalid local model output" });
        else send(503, { error: "Local generation unavailable" });
      } finally {
        busy = false;
      }
    } catch {
      send(400, { error: "Invalid request" });
    }
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return {
    baseUrl: "http://127.0.0.1:" + server.address().port + "/v1",
    close: async () => {
      server.close();
      server.closeAllConnections();
      await once(server, "close");
    },
  };
}

async function qualify(baseUrl) {
  const { createHost } = await import("@snoop/host");
  const root = await mkdtemp(join(tmpdir(), "snoop-on-device-"));
  let host;
  try {
    host = await createHost({ ephemeral: true, ports: [], env: { SNOOP_SONGS_DIR: root } });
    const post = (route, args) => host.models.handle("POST", "/v1/" + route, args);
    const target = { provider: "custom", baseUrl, protocol: "openai" };
    assert.deepEqual((await post("models/discover", target)).models, [model]);
    const profile = await post("models", { ...target, id: "local-test", model });
    assert.equal(profile.mode, "tools", "On-device model did not pass the real two-turn challenge");
    const name = "snoop_list_songs";
    const result = await post("chat", {
      message: "Call snoop_list_songs once with {}. Report the number of songs from the result.",
      tools: [name],
    });
    assert.deepEqual(
      result.receipts.map((r) => [r.operation, r.state]),
      [[name, "succeeded"]],
    );
    assert.deepEqual(result.receipts[0].result, []);
    assert.equal(result.stop, "answer");
    console.log(
      JSON.stringify({
        kind: "on-device",
        model,
        discovery: true,
        probe: profile.mode,
        read: name,
        state: "succeeded",
        stop: result.stop,
      }),
    );
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  const { values } = parseArgs({ options: { port: { type: "string" }, qualify: { type: "boolean" } } });
  const port = z.coerce
    .number()
    .int()
    .min(0)
    .max(65535)
    .parse(values.port ?? 0);
  execFileSync(binary, ["--check"], { timeout: 15000 });
  const api = await serve(port);
  if (values.qualify) {
    try {
      await qualify(api.baseUrl);
    } finally {
      await api.close();
    }
  } else {
    console.log(
      "Choose Custom, OpenAI compatible in Snoop. Use " + api.baseUrl + " and model " + model + ". Stop with Ctrl-C.",
    );
    process.once("SIGINT", api.close);
    process.once("SIGTERM", api.close);
  }
}
