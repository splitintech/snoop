// Builds the MCP server from Snoop's canonical GarageBand tools.
//
// Each tool has its canonical gb_ name from contracts/parity-map.json, which scripts/generate-catalogue.mjs
// copies with its toolset into snoop/toolsets.json. Owner-opt-in toolsets stay hidden until their
// SNOOP_ENABLE_<TOOLSET> variable is set, and SNOOP_GB_TOOLSETS can narrow the list. Tools that drive
// GarageBand's window run one at a time across every server process (yuta-ron's lock).
import { readFileSync } from "node:fs";
import { McpServer, type ToolAnnotations } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { AxError, ScriptError } from "@snoop/ax";
import { withLock } from "../src/lock.js";
import { flag } from "./config.js";

interface ToolsetFile {
  toolsets: Record<string, { availability: "core" | "toolset" | "owner-opt-in"; description: string }>;
  tools: Record<string, string>;
}

export const TOOLSETS: ToolsetFile = JSON.parse(
  readFileSync(new URL("../../snoop/toolsets.json", import.meta.url), "utf8"),
);

/** How a tool affects the user's work; maps to Spiderman's risk levels in Phase 5. */
export type Risk = "read" | "draft" | "write" | "destructive";

export interface ToolDefinition {
  name: string;
  description: string;
  input: z.ZodObject;
  risk: Risk;
  /** Drives GarageBand's window or keyboard: runs under the single-caller lock. */
  ui?: boolean;
  /** A higher risk when an argument is set, such as discarding changes when closing. */
  escalate?: { when: string; risk: Risk };
  handler: (args: never) => Promise<unknown>;
}

/** Helper that keeps the handler's argument type tied to its schema. */
export function defineTool<S extends z.ZodObject>(definition: {
  name: string;
  description: string;
  input: S;
  risk: Risk;
  ui?: boolean;
  escalate?: { when: keyof z.infer<S> & string; risk: Risk };
  handler: (args: z.infer<S>) => Promise<unknown>;
}): ToolDefinition {
  return definition as unknown as ToolDefinition;
}

// SNOOP_ENABLE_GB_NETWORK turns on gb.network, and so on for every owner-opt-in toolset.
export const optInVariable = (toolset: string) => "SNOOP_ENABLE_" + toolset.toUpperCase().replace(/\./g, "_");

export function toolsetPolicy(env: NodeJS.ProcessEnv = process.env): (toolset: string) => boolean {
  const wanted = String(env.SNOOP_GB_TOOLSETS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (s.startsWith("gb.") ? s : "gb." + s));
  for (const name of wanted) {
    if (!TOOLSETS.toolsets[name]) throw new Error(`SNOOP_GB_TOOLSETS names an unknown toolset "${name}"`);
  }
  return (toolset) => {
    const info = TOOLSETS.toolsets[toolset];
    if (!info) return false;
    if (info.availability === "owner-opt-in" && !flag(env, optInVariable(toolset))) return false;
    return wanted.length === 0 || wanted.includes(toolset);
  };
}

const ANNOTATIONS: Record<Risk, ToolAnnotations> = {
  read: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  draft: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  write: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  destructive: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
};

const ORDER: Risk[] = ["read", "draft", "write", "destructive"];
const highest = (a: Risk, b: Risk | undefined) => (b && ORDER.indexOf(b) > ORDER.indexOf(a) ? b : a);

export const text = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value, null, 2));

export type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
const CONTENT = Symbol("snoop.content");

/** A result that is not only text, such as a screenshot. */
export const withContent = (content: Content[]) => ({ [CONTENT]: content });

function toContent(value: unknown): Content[] {
  if (value && typeof value === "object" && CONTENT in value) return (value as { [CONTENT]: Content[] })[CONTENT];
  return [{ type: "text", text: text(value) }];
}

export interface Registry {
  bindings: (ToolDefinition & {
    toolset: string;
    invoke(args: unknown): Promise<{ content: Content[]; isError?: boolean }>;
  })[];
  tools: { name: string; toolset: string; risk: Risk; ui: boolean; description: string }[];
  hidden: { name: string; toolset: string }[];
  createServer(): McpServer;
}

export function createRegistry(options: {
  definitions: ToolDefinition[];
  instructions: string;
  version: string;
  env?: NodeJS.ProcessEnv;
  lock?: <T>(task: () => Promise<T>) => Promise<T>;
}): Registry {
  const { definitions, instructions, version, env = process.env, lock = withLock } = options;
  const seen = new Set<string>();
  const all = definitions.map((definition) => {
    if (seen.has(definition.name)) throw new Error(`Two tools are both called ${definition.name}`);
    seen.add(definition.name);
    const toolset = TOOLSETS.tools[definition.name];
    if (!toolset) {
      throw new Error(
        `${definition.name} has no toolset. Map it in contracts/parity-map.json and run npm run generate:catalogue.`,
      );
    }
    return { ...definition, toolset };
  });
  const allowed = toolsetPolicy(env);
  const enabled = all.filter((tool) => allowed(tool.toolset));

  const bindings = enabled.map((tool) => ({
    ...tool,
    invoke: async (args: unknown) => {
      try {
        const run = () => (tool.handler as (a: unknown) => Promise<unknown>)(args);
        const value = tool.ui ? await lock(run) : await run();
        return { content: toContent(value) };
      } catch (error) {
        const uncertain =
          error instanceof AxError
            ? error.uncertain
            : tool.risk !== "read" &&
              ((error instanceof ScriptError && error.code === "timeout") ||
                (error instanceof Error && /did not respond in time/.test(error.message)));
        const prefix = uncertain
          ? "uncertain: inspect GarageBand before retrying. "
          : error instanceof AxError
            ? error.code + ": "
            : "";
        return {
          isError: true,
          content: [{ type: "text" as const, text: prefix + (error instanceof Error ? error.message : String(error)) }],
        };
      }
    },
  }));

  function createServer(): McpServer {
    const server = new McpServer({ name: "snoop-garageband", version }, { instructions });
    for (const tool of bindings) {
      server.registerTool(
        tool.name,
        {
          description: tool.description,
          inputSchema: tool.input,
          annotations: ANNOTATIONS[highest(tool.risk, tool.escalate?.risk)],
          _meta: {
            "snoop/toolset": tool.toolset,
            "snoop/risk": tool.risk,
            "snoop/drivesGarageBand": Boolean(tool.ui),
            ...(tool.escalate ? { "snoop/riskWhen": { argument: tool.escalate.when, risk: tool.escalate.risk } } : {}),
          },
        },
        tool.invoke,
      );
    }
    return server;
  }

  return {
    bindings,
    tools: enabled.map((tool) => ({
      name: tool.name,
      toolset: tool.toolset,
      risk: tool.risk,
      ui: Boolean(tool.ui),
      description: tool.description,
    })),
    hidden: all.filter((tool) => !allowed(tool.toolset)).map((tool) => ({ name: tool.name, toolset: tool.toolset })),
    createServer,
  };
}
