import { createServer, type IncomingMessage } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { json, localEndpoint } from "@splitin/spiderman-provider-kit";
import { z } from "zod";
import type { Dispatcher } from "./engine.js";
import type { Args, Spec } from "./tools.js";

const token = z.string().regex(/^[A-Za-z0-9_-]{32,256}$/);
const port = z.int().min(0).max(65535);
const request = z.strictObject({
  name: z.string(),
  arguments: z.record(z.string(), z.json()).default({}),
  idempotencyKey: z.string().optional(),
});
function matches(header: string | undefined, key: string) {
  const a = Buffer.from(header ?? ""),
    b = Buffer.from("Bearer " + key);
  return a.length === b.length && timingSafeEqual(a, b);
}
class HttpError extends Error {
  constructor(
    public code: number,
    msg: string,
  ) {
    super(msg);
  }
}
async function body(req: IncomingMessage) {
  if (req.headers["content-type"]?.split(";")[0]?.toLowerCase() !== "application/json")
    throw new HttpError(415, "JSON required");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4194304) throw new HttpError(413, "Request too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
export async function serveLocal(
  d: Dispatcher,
  options: {
    port?: number;
    ownerToken?: string;
    mcpToken?: string;
    // The opt-in desktop qualification session observes the authenticated
    // entry point. Neither the message nor any credential reaches the observer.
    observe?: (origin: "local" | "api" | "mcp" | "approved", receipt: Args, model?: string) => void;
  } = {},
) {
  const ownerToken = token.parse(options.ownerToken ?? randomBytes(32).toString("hex"));
  const mcpToken = token.parse(options.mcpToken ?? randomBytes(32).toString("hex"));
  if (ownerToken === mcpToken) throw new Error("Owner and client credentials must differ");
  const address = "127.0.0.1";
  async function route(req: IncomingMessage, signal: AbortSignal) {
    if (
      req.headers.host !== address + ":" + req.socket.localPort ||
      req.headers.origin !== undefined ||
      req.headers["sec-fetch-site"] === "cross-site"
    )
      throw new HttpError(403, "Invalid host or origin");
    const owner = matches(req.headers.authorization, ownerToken);
    if (!owner && !matches(req.headers.authorization, mcpToken)) throw new HttpError(401, "Unauthorized");
    const path = req.url,
      method = req.method;
    if (path === "/v1/tools" && method === "GET") return d.list();
    if (path === "/v1/call" && method === "POST") {
      const q = request.parse(await body(req));
      const receipt = await d.submit(q.name, q.arguments, q.idempotencyKey);
      if (!owner) options.observe?.("mcp", receipt);
      return receipt;
    }
    if (!owner) throw new HttpError(403, "Owner only");
    if (path === "/v1/studio" && d.studio) {
      if (method === "GET") return d.studio.view();
      if (method === "POST") return d.studio.command(await body(req));
    }
    if (path === "/v1/music/settings" && method === "POST") return d.music.configure(await body(req));
    if (
      path &&
      method &&
      (path === "/v1/chat" || path === "/v1/commands" || path === "/v1/models" || path.startsWith("/v1/models/"))
    ) {
      const response = await d.models.handle(method, path, method === "POST" ? await body(req) : {}, signal);
      if (options.observe && path === "/v1/chat" && method === "POST") {
        const turn = response as { mode?: string; profile?: string; receipts?: Args[] };
        if (turn.mode === "tools" && turn.profile && turn.receipts?.length) {
          const data = (await d.models.handle("GET", "/v1/models", {})) as {
            profiles: { id: string; local: boolean; provider: string; model: string; baseUrl: string }[];
          };
          const profile = data.profiles.find((p) => p.id === turn.profile);
          if (profile)
            for (const r of turn.receipts)
              options.observe(
                profile.local ? "local" : "api",
                r,
                JSON.stringify([profile.provider, profile.baseUrl, profile.model]),
              );
        }
      }
      return response;
    }
    if (method === "GET" && path === "/v1/actions") return d.receipts();
    const action = path?.match(/^\/v1\/actions\/([0-9a-f]{64})(?:\/(preview|approve|cancel))?$/);
    if (action) {
      const id = action[1]!;
      if (method === "GET" && !action[2]) return d.status(id);
      if (method === "GET" && action[2] === "preview") return d.preview(id);
      if (method === "POST" && action[2] === "approve") {
        const { inputDigest } = z
          .strictObject({ inputDigest: z.string().regex(/^[a-f0-9]{64}$/) })
          .parse(await body(req));
        const receipt = await d.approve(id, inputDigest);
        options.observe?.("approved", receipt);
        return receipt;
      }
      if (method === "POST" && action[2] === "cancel") {
        z.strictObject({}).parse(await body(req));
        return d.cancel(id);
      }
    }
    if (path === "/v1/policies") {
      if (method === "GET") return d.policies();
      if (method === "POST") return d.grant(await body(req));
    }
    const policy = path?.match(/^\/v1\/policies\/([a-f0-9-]{36})$/);
    if (method === "DELETE" && policy) {
      await d.removePolicy(policy[1]!);
      return { removed: true };
    }
    throw new HttpError(404, "No such route");
  }
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      const controller = new AbortController();
      res.once("close", () => {
        if (!res.writableEnded) controller.abort();
      });
      res.end(JSON.stringify(await route(req, controller.signal)));
    } catch (e) {
      res.statusCode = e instanceof HttpError ? e.code : 400;
      const error = e instanceof SyntaxError ? "Invalid JSON" : e instanceof Error ? e.message : "Request failed";
      res.end(JSON.stringify({ error: error.slice(0, 2048) }));
    }
  });
  server.listen(port.parse(options.port ?? 0), address);
  await once(server, "listening");
  const bound = server.address();
  if (!bound || typeof bound === "string") throw new Error("No loopback address");
  return {
    port: bound.port,
    ownerToken,
    mcpToken,
    url: "http://" + address + ":" + bound.port,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

export async function hostClient(localPort: number, mcpToken: string) {
  const endpoint = "http://127.0.0.1:" + port.min(1).parse(localPort);
  const url = localEndpoint({ endpoint }, [new URL(endpoint).origin]);
  const key = token.parse(mcpToken);
  // Discovery uses the provider kit's bounded JSON reader and refuses redirects.
  const tools: Spec[] = await json(fetch, url + "/v1/tools", "GET", key);
  if (!Array.isArray(tools) || tools.some((tool) => typeof tool?.name !== "string" || !tool.inputSchema))
    throw new Error("Invalid local tool catalogue");
  // Preserve the host's detailed validation errors on a submitted action.
  async function send(input: Args) {
    const res = await fetch(url + "/v1/call", {
      headers: { authorization: "Bearer " + key, "content-type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(125000),
      method: "POST",
      body: JSON.stringify(input),
    });
    const result = await res.json();
    if (!res.ok) throw new Error((result as { error: string }).error);
    return result;
  }
  return {
    list: () => tools,
    submit: async (name: string, args: Args = {}, idempotencyKey?: string) =>
      (await send({ name, arguments: args, idempotencyKey })) as Args,
  };
}
