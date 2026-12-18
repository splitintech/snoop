// GarageBand tree inspection. Built on visualfart/garageband-mcp src/tools/inspect.ts at
// 832e59fbf7738a69da63c415b8bd77ba874f359f and extao15/garageband-llm-bridge core.py at f3d12e8b2488 (MIT).
import { findNodes } from "@snoop/ax";
import * as z from "zod/v4";
import { GARAGEBAND_BUNDLE } from "../config.js";
import type { Context } from "../context.js";
import { requireTrusted } from "../gb/state.js";
import { defineTool, type ToolDefinition } from "../registry.js";
import { windowTools } from "./window.js";

export function uiTools(ctx: Context): ToolDefinition[] {
  return [
    ...windowTools(ctx),
    defineTool({
      name: "gb_ui_snapshot",
      description:
        "Read GarageBand's accessibility tree: windows, any open dialog or sheet, and the elements with their role, name, value, position and " +
        "path. Filter with text or role to find one control.",
      input: z.object({
        summary: z.boolean().default(false),
        path: z.array(z.number().int().min(0)).optional().describe("Start below this element instead of at the application"),
        maxDepth: z.number().int().min(1).max(30).default(6),
        maxNodes: z.number().int().min(1).max(5000).default(400),
        text: z.string().optional().describe("Only elements whose title, description, identifier or value contains this"),
        role: z.string().optional().describe("Only elements with this role, such as AXButton or AXSlider"),
      }),
      risk: "read", ui: true,
      handler: async ({ path, maxDepth, maxNodes, text, role, summary }) => {
        await requireTrusted(ctx);
        const app = (await ctx.ax.runningApps()).find((a) => a.bundleId === GARAGEBAND_BUNDLE);
        if (!app) return { running: false };
        const windows = (await ctx.ax.windows(GARAGEBAND_BUNDLE)).map((w) => ({ title: w.title ?? "", main: w.main, minimized: w.minimized }));
        const snapshot = await ctx.ax.snapshot(GARAGEBAND_BUNDLE, { ...(path ? { path } : {}), maxDepth, maxNodes });
        const matches = text || role ? findNodes(snapshot.nodes, { text, role }) : snapshot.nodes;
        const nodes = text || role ? matches.slice(0, 200) : matches;
        const dialogs = snapshot.nodes.filter((n) => n.role === "AXSheet" || n.subrole === "AXDialog" || n.subrole === "AXSystemDialog");
        if (summary) {
          const roles: Record<string, number> = {};
          for (const node of matches) roles[node.role] = (roles[node.role] ?? 0) + 1;
          return { running: true, windows, dialogs, roles, count: matches.length, truncated: snapshot.truncated };
        }
        return { running: true, frontmost: app.active, windows, dialogs, truncated: snapshot.truncated || matches.length > nodes.length, nodes };
      },
    }),
  ];
}
