// Builds the MCP server from Snoop's canonical GarageBand tools.
//
// Each tool has its canonical gb_ name from contracts/parity-map.json, which scripts/generate-catalogue.mjs
// copies with its toolset into snoop/toolsets.json. Owner-opt-in toolsets stay hidden until their
// SNOOP_ENABLE_<TOOLSET> variable is set, and SNOOP_GB_TOOLSETS can narrow the list. Tools that drive
// GarageBand's window run one at a time across every server process (yuta-ron's lock).
import { readFileSync } from "node:fs";
import { McpServer, type ToolAnnotations } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { withLock } from "../src/lock.js";
import { flag } from "./config.js";

interface ToolsetFile {
  toolsets: Record<string, { availability: "core" | "toolset" | "owner-opt-in"; description: string }>;
  tools: Record<string, string>;
}

export const TOOLSETS: ToolsetFile = JSON.parse(readFileSync(new URL("../../snoop/toolsets.json", import.meta.url), "utf8"));

/** How a tool affects the user's work; maps to Spiderman's risk levels in Phase 5. */
export type Risk = "read" | "draft" | "write" | "destructive";

export interface ToolDefinition {
  name: string;
  description: string;
  input: z.ZodObject;
  risk: Risk;
  /** Drives GarageBand's window or keyboard: runs under the single-caller lock. */
  ui?: boolean;
  handler: (args: never) => Promise<unknown>;
}

/** Helper that keeps the handler's argument type tied to its schema. */
export function defineTool<S extends z.ZodObject>(definition: {
  name: string;
  description: string;
  input: S;
  risk: Risk;
  ui?: boolean;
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

export const text = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value, null, 2));

export interface Registry {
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
      throw new Error(`${definition.name} has no toolset. Map it in contracts/parity-map.json and run npm run generate:catalogue.`);
    }
    return { ...definition, toolset };
  });
  const allowed = toolsetPolicy(env);
  const enabled = all.filter((tool) => allowed(tool.toolset));

  function createServer(): McpServer {
    const server = new McpServer({ name: "snoop-garageband", version }, { instructions });
    for (const tool of enabled) {
      server.registerTool(
        tool.name,
        {
          description: tool.description,
          inputSchema: tool.input,
          annotations: ANNOTATIONS[tool.risk],
          _meta: { "snoop/toolset": tool.toolset, "snoop/risk": tool.risk, "snoop/drivesGarageBand": Boolean(tool.ui) },
        },
        async (args: unknown) => {
          try {
            const run = () => (tool.handler as (a: unknown) => Promise<unknown>)(args);
            const value = tool.ui ? await lock(run) : await run();
            return { content: [{ type: "text" as const, text: text(value) }] };
          } catch (error) {
            return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }] };
          }
        },
      );
    }
    return server;
  }

  return {
    tools: enabled.map((tool) => ({ name: tool.name, toolset: tool.toolset, risk: tool.risk, ui: Boolean(tool.ui), description: tool.description })),
    hidden: all.filter((tool) => !allowed(tool.toolset)).map((tool) => ({ name: tool.name, toolset: tool.toolset })),
    createServer,
  };
}
