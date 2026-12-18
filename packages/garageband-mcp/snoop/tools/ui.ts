// gb.ui: seeing GarageBand as it is. Screenshots and the accessibility tree.
// Built on visualfart/garageband-mcp src/tools/inspect.ts at 832e59fbf7738a69da63c415b8bd77ba874f359f (MIT).
import { execFile } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { findNodes } from "@snoop/ax";
import * as z from "zod/v4";
import { GARAGEBAND_BUNDLE, insideRoot } from "../config.js";
import type { Context } from "../context.js";
import { saveNew } from "../gb/files.js";
import { isRunning, requireTrusted } from "../gb/state.js";
import { defineTool, type ToolDefinition, withContent } from "../registry.js";

const run = promisify(execFile);

export function uiTools(ctx: Context): ToolDefinition[] {
  return [
    defineTool({
      name: "gb_screenshot",
      description:
        "Take a picture of GarageBand's window, to see what it shows (a dialog, a track layout, where a loop landed). Needs the Screen Recording " +
        "permission for the app running this server; without it the picture shows only the desktop. Optionally keeps a full-size PNG in the output folder.",
      input: z.object({ save: z.string().min(1).max(120).optional().describe("A name for a full-size PNG kept in the output folder") }),
      risk: "read",
      handler: async ({ save }) => {
        await requireTrusted(ctx);
        if (!(await isRunning(ctx))) throw new Error("GarageBand is not running.");
        const windows = (await ctx.ax.windows(GARAGEBAND_BUNDLE)).filter((w) => !w.minimized && w.position && w.size);
        const window = windows.find((w) => w.main) ?? windows[0];
        if (!window?.position || !window.size) throw new Error("GarageBand has no window to take a picture of.");
        const shot = join(tmpdir(), `snoop-gb-shot-${process.pid}-${Date.now()}.png`);
        try {
          await ctx.ax.screenshot(shot, { x: window.position.x, y: window.position.y, width: window.size.width, height: window.size.height });
          const full = await readFile(shot);
          if (full.length < 100) {
            throw new Error("The picture came back empty. Allow the app running this server in System Settings > Privacy & Security > Screen Recording.");
          }
          const saved = save ? await saveNew(insideRoot(ctx.root, "screenshots"), save.replace(/\.png$/i, ""), ".png", full) : undefined;
          // Scaled down so it is small enough to return inline.
          await run("/usr/bin/sips", ["-Z", "1200", shot], { timeout: 30_000 });
          const data = (await readFile(shot)).toString("base64");
          const note = { window: window.title ?? "", width: window.size.width, height: window.size.height, ...(saved ? { saved } : {}) };
          return withContent([
            { type: "image", data, mimeType: "image/png" },
            { type: "text", text: JSON.stringify(note) },
          ]);
        } finally {
          await rm(shot, { force: true });
        }
      },
    }),

    defineTool({
      name: "gb_ui_snapshot",
      description:
        "Read GarageBand's accessibility tree: windows, any open dialog or sheet, and the elements with their role, name, value, position and " +
        "path. Filter with text or role to find one control.",
      input: z.object({
        path: z.array(z.number().int().min(0)).optional().describe("Start below this element instead of at the application"),
        maxDepth: z.number().int().min(1).max(30).default(6),
        maxNodes: z.number().int().min(1).max(5000).default(400),
        text: z.string().optional().describe("Only elements whose title, description, identifier or value contains this"),
        role: z.string().optional().describe("Only elements with this role, such as AXButton or AXSlider"),
      }),
      risk: "read",
      handler: async ({ path, maxDepth, maxNodes, text, role }) => {
        await requireTrusted(ctx);
        const app = (await ctx.ax.runningApps()).find((a) => a.bundleId === GARAGEBAND_BUNDLE);
        if (!app) return { running: false };
        const windows = (await ctx.ax.windows(GARAGEBAND_BUNDLE)).map((w) => ({ title: w.title ?? "", main: w.main, minimized: w.minimized }));
        const snapshot = await ctx.ax.snapshot(GARAGEBAND_BUNDLE, { ...(path ? { path } : {}), maxDepth, maxNodes });
        const nodes = text || role ? findNodes(snapshot.nodes, { ...(text ? { text } : {}), ...(role ? { role } : {}) }).slice(0, 200) : snapshot.nodes;
        const dialogs = snapshot.nodes.filter((n) => n.role === "AXSheet" || n.subrole === "AXDialog" || n.subrole === "AXSystemDialog");
        return { running: true, frontmost: app.active, windows, dialogs, truncated: snapshot.truncated, nodes };
      },
    }),
  ];
}
