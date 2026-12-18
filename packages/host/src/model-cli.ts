import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { createHost } from "./index.js";
import { z } from "zod";
import type { Args } from "./tools.js";

type Send = (method: string, path: string, body?: Args) => Promise<unknown>;
const usage =
  "Usage: snoop models list | discover JSON [--key-stdin] | add JSON [--key-stdin] | select ID | probe ID | remove ID";
function ownerClient(token: string, port: string): Send {
  const base = "http://127.0.0.1:" + z.coerce.number().int().min(1).max(65535).parse(port);
  return async (method, path, body) => {
    const response = await fetch(base + path, {
      method,
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(190000),
      body: body ? JSON.stringify(body) : undefined,
    });
    const value = (await response.json()) as Args;
    if (!response.ok) throw new Error(String(value.error ?? "Local host request failed"));
    return value;
  };
}
async function fromPipe() {
  if (stdin.isTTY) throw new Error("Pipe an API key to stdin. Do not type secrets on the command line.");
  let data = "";
  for await (const chunk of stdin) {
    data += chunk;
    if (data.length > 4098) throw new Error("Invalid API key");
  }
  return data.trim();
}
async function manage(send: Send, argv: string[]) {
  const [verb = "list", arg, option] = argv;
  if (verb === "list" && !arg) return send("GET", "/v1/models");
  if ((verb === "discover" || verb === "add") && arg && argv.length <= 3 && (!option || option === "--key-stdin")) {
    let settings: Args;
    try {
      settings = z.record(z.string(), z.unknown()).parse(JSON.parse(arg));
    } catch {
      throw new Error(usage);
    }
    if (Object.hasOwn(settings, "apiKey")) throw new Error("Use --key-stdin. Never include API keys in arguments.");
    if (option) settings.apiKey = await fromPipe();
    return send("POST", verb === "add" ? "/v1/models" : "/v1/models/discover", settings);
  }
  if (arg && /^[a-z0-9][a-z0-9_-]{0,47}$/.test(arg) && argv.length === 2) {
    const path = "/v1/models/" + arg;
    if (verb === "select" || verb === "probe") return send("POST", path + "/" + verb, {});
    if (verb === "remove") return send("DELETE", path);
  }
  throw new Error(usage);
}
const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
async function chat(send: Send, args: string[]) {
  let profile: string | undefined;
  if (args[0] === "--profile") {
    profile = args[1];
    if (!profile) throw new Error("Missing profile ID");
    args = args.slice(2);
  }
  let conversationId: string | undefined;
  const turn = async (message: string) => {
    const result = (await send("POST", "/v1/chat", { profile, conversationId, message })) as Args;
    if (typeof result.conversationId === "string") conversationId = result.conversationId;
    print(result);
  };
  if (args.length) return turn(args.join(" "));
  const reader = createInterface({ input: stdin, output: stdout, terminal: !!stdin.isTTY });
  if (stdin.isTTY) console.error("Type /help for commands, /new for a fresh conversation, /exit to quit.");
  try {
    for await (const line of reader) {
      if (!line.trim()) continue;
      if (line.trim() === "/exit") break;
      if (line.trim() === "/new") {
        conversationId = undefined;
        continue;
      }
      try {
        await turn(line);
      } catch (e) {
        if (!stdin.isTTY) throw e;
        console.error((e as Error).message);
      }
    }
  } finally {
    reader.close();
  }
}
export async function modelCli(cmd: string, args: string[]) {
  const { SNOOP_PORT: port, SNOOP_LOCAL_TOKEN: token, SNOOP_MCP_TOKEN: scoped } = process.env;
  if ((port && !token) || (token && !port) || (!token && scoped))
    throw new Error("Use the local owner's SNOOP_PORT and SNOOP_LOCAL_TOKEN together");
  const host = port ? undefined : await createHost();
  try {
    const send: Send = host
      ? (method, path, body) => host.models.handle(method, path, body)
      : ownerClient(token!, port!);
    if (cmd === "models") return print(await manage(send, args));
    if (cmd === "command") return print(await send("POST", "/v1/commands", { command: args.join(" ") }));
    await chat(send, args);
  } finally {
    await host?.close();
  }
}
