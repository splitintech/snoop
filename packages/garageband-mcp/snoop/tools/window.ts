// Adapted from extao15/garageband-llm-bridge garageband_bridge/core.py at
// f3d12e8b24886964a488ab3db705b475d2e25bf1 (MIT).
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { AxError, findNodes, keyCode, modifiers, targetOf, type AxNode, type Box } from "@snoop/ax";
import * as z from "zod/v4";
import { GARAGEBAND_BUNDLE as app, insideRoot } from "../config.js";
import type { Context } from "../context.js";
import { saveNew } from "../gb/files.js";
import { isRunning, requireTrusted } from "../gb/state.js";
import { labelOf } from "../gb/window.js";
import { defineTool, type ToolDefinition, withContent } from "../registry.js";

const run = promisify(execFile);
const point = z.object({ x: z.number().nonnegative(), y: z.number().nonnegative() });
const size = z.object({ width: z.number().positive(), height: z.number().positive() });
const expected = z.object({ title: z.string(), ...size.shape }).describe("Use the title and dimensions returned by gb_window_rect.");
const save = z.string().trim().min(1).max(120).optional();
const annotation = z.object({
  gridStep: z.int().min(25).max(500).default(100),
  limit: z.int().min(1).max(100).default(40),
  role: z.string().optional(), text: z.string().optional(),
});

async function rect(ctx: Context) {
  await requireTrusted(ctx);
  if (!await isRunning(ctx)) throw new Error("GarageBand is not running.");
  const windows = (await ctx.ax.windows(app)).filter(w => !w.minimized);
  const w = windows.find(w => w.main) ?? windows[0];
  if (!w?.position || !w.size || w.size.width <= 0 || w.size.height <= 0) throw new Error("No visible GarageBand window.");
  return { title: w.title ?? "", ...w.position, ...w.size, path: w.path };
}

async function front(ctx: Context, expect: z.infer<typeof expected>) {
  await requireTrusted(ctx);
  if (!(await ctx.ax.runningApps()).some(a => a.bundleId === app && a.active)) {
    throw new Error("Bring GarageBand to the front and inspect the window first.");
  }
  const r = await rect(ctx);
  if (r.title !== expect.title || r.width !== expect.width || r.height !== expect.height) {
    throw new AxError("stale", "The window changed. Check gb_window_rect again.");
  }
  return r;
}

function absolute(r: Awaited<ReturnType<typeof rect>>, p: z.infer<typeof point>) {
  if (p.x >= r.width || p.y >= r.height) throw new Error("Point outside the GarageBand window.");
  return { x: r.x + p.x, y: r.y + p.y };
}

function overlays(nodes: AxNode[], r: Awaited<ReturnType<typeof rect>>, options: z.infer<typeof annotation>) {
  const boxes: Box[] = [];
  const legend = [];
  for (const node of findNodes(nodes, options)) {
    if (!node.position || !node.size || node.role === "AXWindow") continue;
    if (!options.role && !options.text && !node.actions?.length && !node.focused) continue;
    const x = node.position.x - r.x, y = node.position.y - r.y;
    const { width, height } = node.size;
    if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > r.width || y + height > r.height) continue;
    const label = String(boxes.length + 1);
    boxes.push({ label, x, y, width, height });
    legend.push({ label, name: labelOf(node), ...targetOf(node), x: x + width / 2, y: y + height / 2 });
    if (boxes.length >= options.limit) break;
  }
  return { boxes, legend };
}

async function capture(ctx: Context, name?: string, options?: z.infer<typeof annotation>) {
  const r = await rect(ctx);
  const { x, y, width, height } = r;
  const area = { x, y, width, height };
  const dir = await mkdtemp(join(tmpdir(), "snoop-gb-shot-"));
  try {
    const original = join(dir, "window.png");
    await ctx.ax.screenshot(original, area);
    if ((await readFile(original)).length < 100) throw new Error("Empty picture. Allow Screen Recording for the app running the server.");
    let file = original;
    let metadata = {};
    if (options) {
      const tree = await ctx.ax.snapshot(app, { path: r.path, maxNodes: 5000, maxDepth: 16, includeActions: true });
      const { boxes, legend } = overlays(tree.nodes, r, options);
      file = join(dir, "annotated.png");
      await ctx.ax.annotate(original, file, { width, height, boxes, gridStep: options.gridStep });
      metadata = { legend, truncated: tree.truncated };
    }
    if (JSON.stringify(await rect(ctx)) !== JSON.stringify(r)) throw new AxError("stale", "Window changed during capture.");
    const saved = name ? await saveNew(insideRoot(ctx.root, "screenshots"), name.replace(/\.png$/i, ""), ".png", await readFile(file)) : undefined;
    await run("/usr/bin/sips", ["-Z", "1200", file], { timeout: 30_000 });
    return withContent([
      { type: "image", data: (await readFile(file)).toString("base64"), mimeType: "image/png" },
      { type: "text", text: JSON.stringify({ window: r.title, width, height, saved, ...metadata }) },
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function windowTools(ctx: Context): ToolDefinition[] {
  return [
    defineTool({
      name: "gb_window_rect", description: "Read the main GarageBand window in screen points. Keep title, width and height for the next input.",
      input: z.object({}), risk: "read", ui: true, handler: async () => rect(ctx),
    }),
    defineTool({
      name: "gb_screenshot", description: "Capture the GarageBand window rectangle. Screen Recording access is needed. Other overlapping windows can appear. Optionally save a new full-size PNG.",
      input: z.object({ save }), risk: "read", ui: true, handler: ({ save }) => capture(ctx, save),
    }),
    defineTool({
      name: "gb_annotated_screenshot", description: "Capture the window rectangle with numbered controls and a grid in window points. Returns an AX target for each box. Needs Screen Recording access.",
      input: z.object({ save, ...annotation.shape }), risk: "read", ui: true,
      handler: opts => capture(ctx, opts.save, opts),
    }),
    defineTool({
      name: "gb_window_click", description: "Click a point relative to the top left of the verified frontmost GarageBand window.",
      input: z.object({ expect: expected, ...point.shape, count: z.int().min(1).max(3).default(1), button: z.enum(["left", "right"]).default("left") }),
      risk: "destructive", ui: true,
      handler: async q => {
        const p = absolute(await front(ctx, q.expect), q);
        await ctx.ax.click(p.x, p.y, { app, count: q.count, button: q.button });
        return { sent: true, screenPoint: p };
      },
    }),
    defineTool({
      name: "gb_window_drag", description: "Drag between two window-relative points in the verified frontmost GarageBand window.",
      input: z.object({ expect: expected, from: point, to: point, seconds: z.number().min(0.05).max(5).default(0.3) }),
      risk: "destructive", ui: true,
      handler: async q => {
        const r = await front(ctx, q.expect);
        await ctx.ax.drag(absolute(r, q.from), absolute(r, q.to), { app, seconds: q.seconds });
        return { sent: true };
      },
    }),
    defineTool({
      name: "gb_type_text", description: "Type text into a focused text field in the verified frontmost GarageBand window.",
      input: z.object({ expect: expected, text: z.string().min(1).max(2000) }), risk: "write", ui: true,
      handler: async q => {
        const r = await front(ctx, q.expect);
        const { nodes, truncated } = await ctx.ax.snapshot(app, { path: r.path, maxDepth: 16, maxNodes: 5000 });
        if (truncated) throw new Error("Cannot confirm focus in a truncated window. Inspect GarageBand first.");
        const fields = nodes.filter(n => n.focused && n.enabled !== false && ["AXTextField", "AXTextArea", "AXComboBox"].includes(n.role));
        if (fields.length !== 1) throw new Error("Focus one GarageBand text field first.");
        const target = targetOf(fields[0]!);
        if (!(await ctx.ax.inspect(app, target)).focused) throw new AxError("stale", "The field lost focus.");
        await ctx.ax.typeText(q.text, { app });
        return { sent: true, target };
      },
    }),
    defineTool({
      name: "gb_shortcut", description: "Send a named key with optional modifiers to the verified frontmost GarageBand window.",
      input: z.object({ expect: expected, key: z.string().min(1).max(24), modifiers: z.array(z.string()).max(4).default([]) }),
      risk: "destructive", ui: true,
      handler: async q => {
        keyCode(q.key);
        const mods = modifiers(q.modifiers);
        await front(ctx, q.expect);
        await ctx.ax.pressKey(q.key, mods, { app });
        return { sent: true };
      },
    }),
  ];
}
