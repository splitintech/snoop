// Each app gets its own environment and native MIDI lifetime. Reuse the standalone
// validation, locking and result formatting without exposing another server.
import { parentPort, workerData } from "node:worker_threads";
import * as z from "zod/v4";
import { appSpec, failure, type App, type Args, type Risk, type Spec } from "./tools.js";
const port = parentPort!;
const app = workerData as App;
interface Binding {
  name: string;
  toolset: string;
  description: string;
  input: z.ZodType;
  risk?: Risk;
  escalate?: Spec["escalate"];
  invoke?(args: unknown): Promise<{ content: Array<{ type: string; text?: string }>; isError?: boolean }>;
  run?(args: never): Promise<unknown>;
}
let close = () => {};
async function load(): Promise<Binding[]> {
  if (app === "garageband") {
    const gb = await import("@snoop/garageband-mcp");
    const context = gb.defaultContext();
    close = () => context.midi.close();
    return gb.createGarageBandRegistry({ context }).bindings;
  }
  if (app === "akai") {
    const registry = (await import("@snoop/akai-mcp")).createAkaiRegistry({hosted:true});
    close = registry.close;
    return registry.tools;
  }
  // The upstream LMMS server is JavaScript with no TypeScript declarations.
  const entry: string = "@snoop/lmms-mcp";
  return (await import(entry)).registry.bindings;
}
const tools = new Map((await load()).map((t) => [t.name, t]));
const specs = [...tools.values()].map((t) => appSpec(app, t));
const secrets = ["FREESOUND_API_KEY", "R2_SECRET_ACCESS_KEY", "R2_ACCESS_KEY_ID"]
  .map((k) => process.env[k])
  .filter((s): s is string => !!s);
port.on("message", async ({ id, name, args, mode }: { id: number; name: string; args: Args; mode: string }) => {
  try {
    if (mode === "close") {
      close();
      port.postMessage({ id });
      port.close();
      return;
    }
    const tool = tools.get(name);
    if (!tool) throw new Error("Unknown tool");
    const parsed = tool.input.parse(args);
    let result: unknown = parsed;
    if (mode === "run") {
      if (tool.invoke) {
        const reply = await tool.invoke(parsed);
        const text = reply.content.find((c) => c.type === "text")?.text ?? "";
        if (reply.isError) throw new Error(text);
        if (reply.content.some((c) => c.type !== "text")) result = { content: reply.content };
        else {
          try {
            result = JSON.parse(text);
          } catch {
            result = text;
          }
        }
      } else result = await tool.run!(parsed as never);
    }
    port.postMessage({ id, result });
  } catch (e) {
    const { message, uncertain } = failure(e, true);
    port.postMessage({ id, error: secrets.reduce((s, key) => s.replaceAll(key, "[redacted]"), message), uncertain });
  }
});
port.postMessage({ id: 0, result: specs });
