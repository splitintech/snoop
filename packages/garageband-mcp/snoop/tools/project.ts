// Adapted from extao15/garageband-llm-bridge garageband_bridge/core.py at
// f3d12e8b24886964a488ab3db705b475d2e25bf1 (MIT).
import { AxError, findNodes, targetOf, type AxNode } from "@snoop/ax";
import * as z from "zod/v4";
import { GARAGEBAND_BUNDLE as app } from "../config.js";
import type { Context } from "../context.js";
import { poll, requireProject, requireTrusted } from "../gb/state.js";
import { under } from "../gb/window.js";
import { defineTool, type ToolDefinition } from "../registry.js";
import { trackNumber } from "../schemas.js";

const options = {
  keySignature: [
    ..."C G D A E B F# C# F Bb Eb Ab Db Gb Cb".split(" ").map(k => k + " major"),
    ..."A E B F# C# G# D# A# D G C F Bb Eb Ab".split(" ").map(k => k + " minor"),
  ],
  timeSignature: "2/2 2/4 3/4 4/4 5/4 6/4 7/4 3/8 4/8 5/8 6/8 7/8 9/8 12/8".split(" "),
};
const labels = { keySignature: "Key Signature", timeSignature: "Time Signature" };
type Setting = keyof typeof labels;
const keys: Setting[] = ["keySignature", "timeSignature"];
const normalize = (s: string) => s.trim().replace(/\s+/g, " ").replace(/♭/g, "b").replace(/♯/g, "#").toLowerCase();

async function lcd(ctx: Context) {
  const { nodes, truncated } = await ctx.ax.snapshot(app, { maxDepth: 10, maxNodes: 5000 });
  const popups: Partial<Record<Setting, AxNode>> = {};
  for (const k of keys) {
    const matches = findNodes(nodes, { role: "AXPopUpButton", text: labels[k], exact: true });
    if (matches.length > 1) throw new Error("Multiple " + labels[k] + " controls. Check GarageBand.");
    if (matches[0]) popups[k] = matches[0];
  }
  return { popups, truncated };
}

async function setPopup(ctx: Context, k: Setting, value: string) {
  const { popups, truncated } = await lcd(ctx);
  const node = popups[k];
  if (!node || node.enabled === false || truncated) throw new Error("Cannot identify one enabled " + labels[k] + " control.");
  if (normalize(String(node.value)) === normalize(value)) return value;
  const target = targetOf(node);
  await ctx.ax.press(app, target);
  try {
    await ctx.sleep(200);
    // The key popup does not accept a typed '#'. Navigate from the natural as
    // in extao15, keeping the popup open so we only commit the requested key.
    const sharp = k === "keySignature" && value.includes("#");
    await ctx.ax.typeText(sharp ? value.replace("#", "") : value, { app });
    await ctx.sleep(100);
    if (sharp) {
      await ctx.ax.pressKey("up", [], { app });
      await ctx.sleep(100);
    }
    await ctx.ax.pressKey("return", [], { app });
    const actual = await poll(ctx, async () => {
      const check = await ctx.ax.inspect(app, target);
      return normalize(String(check.value)) === normalize(value) ? check.value : undefined;
    }, { tries: 8, ms: 150 });
    if (!actual) throw new Error("GarageBand did not confirm " + value + ".");
    return actual;
  } catch (error) {
    throw new AxError("action-failed", labels[k] + " may have changed. " + (error instanceof Error ? error.message : String(error)), true);
  }
}

function regions(nodes: AxNode[]) {
  return nodes.flatMap(node => {
    const name = node.description;
    if (node.role !== "AXLayoutItem" || !name || name === "Track Background" || /^Track \d+ /.test(name)) return [];
    const children = nodes.filter(under(node));
    if (!children.some(n => n.role === "AXTextField" && n.description === name)) return [];
    return [{ name, ...targetOf(node), position: node.position, size: node.size, handles: children.filter(n => n.role === "AXHandle") }];
  });
}

export function projectTools(ctx: Context): ToolDefinition[] {
  return [
    defineTool({
      name: "gb_get_project_settings", description: "Read tempo and master volume. Include the visible LCD key and meter, or request the built-in options without opening GarageBand.",
      input: z.object({ optionsOnly: z.boolean().default(false) }), risk: "read", ui: true,
      handler: async ({ optionsOnly }) => {
        if (optionsOnly) return { options };
        await requireProject(ctx);
        const settings = await ctx.gb.setSong({}) as Record<string, unknown>;
        const { popups } = await lcd(ctx);
        return { ...settings, keySignature: popups.keySignature?.value, timeSignature: popups.timeSignature?.value };
      },
    }),
    defineTool({
      name: "gb_set_project_settings", description: "Change tempo, key (e.g. Bb major) or meter (e.g. 6/8) in the open project. Key and meter need the English LCD. Reads back each change.",
      input: z.object({
        tempo: z.int().min(40).max(240).optional(),
        keySignature: z.string().trim().min(1).max(32).optional(),
        timeSignature: z.string().trim().min(1).max(10).optional(),
      }).superRefine((args, ctx) => {
        if (args.tempo === undefined && !args.keySignature && !args.timeSignature) {
          ctx.addIssue({ code: "custom", message: "Give a tempo, key or time signature." });
        }
        for (const k of keys) {
          const value = args[k];
          if (value && !options[k].some(option => normalize(option) === normalize(value))) {
            ctx.addIssue({ code: "custom", path: [k], message: "Unsupported " + labels[k] + ". See gb_get_project_settings with optionsOnly." });
          }
        }
      }),
      risk: "write", ui: true,
      handler: async args => {
        const changes: [Setting, string][] = [];
        for (const k of keys) {
          const value = args[k];
          if (!value) continue;
          const canonical = options[k].find(option => normalize(option) === normalize(value))!;
          changes.push([k, canonical]);
        }
        await requireTrusted(ctx);
        const project = await requireProject(ctx);
        if (changes.length) {
          await ctx.ax.bringToFront(app);
          const tree = await lcd(ctx);
          if (tree.truncated || changes.some(([k]) => !tree.popups[k] || tree.popups[k]?.enabled === false)) {
            throw new Error("Requested controls are unavailable. Show the English project LCD first.");
          }
        }
        const result: Record<string, unknown> = {};
        const checkProject = async () => {
          const now = await requireProject(ctx);
          if (now.name !== project.name || now.path !== project.path) throw new AxError("stale", "Project changed during the edit.");
        };
        for (const [k, value] of changes) {
          await checkProject();
          result[k] = await setPopup(ctx, k, value);
        }
        if (args.tempo !== undefined) {
          await checkProject();
          const settings = await ctx.gb.setSong({ tempo: args.tempo }) as { tempo: number };
          if (settings.tempo !== args.tempo) throw new Error("GarageBand shows " + settings.tempo + " BPM after setting " + args.tempo + ".");
          Object.assign(result, settings);
        }
        return result;
      },
    }),
    defineTool({
      name: "gb_list_regions", description: "List visible arrangement regions with their AX paths, screen bounds and handles. Off-screen regions may be absent.",
      input: z.object({ maxDepth: z.int().min(1).max(30).default(14) }), risk: "read", ui: true,
      handler: async ({ maxDepth }) => {
        await requireTrusted(ctx);
        await requireProject(ctx);
        const tree = await ctx.ax.snapshot(app, { maxDepth, maxNodes: 5000 });
        const found = regions(tree.nodes);
        return { regions: found, count: found.length, truncated: tree.truncated };
      },
    }),
    defineTool({
      name: "gb_library_search", description: "Select a track and search its Library for sound names without choosing a patch.",
      input: z.object({ track: trackNumber, query: z.string().trim().min(2).max(200) }), risk: "write", ui: true,
      handler: async args => {
        await requireTrusted(ctx);
        await requireProject(ctx);
        return ctx.helper.call("snoop.findSound", args);
      },
    }),
    defineTool({
      name: "gb_dismiss_dialog", description: "Identify a save confirmation. Only set discardChanges when explicitly asked to lose the unsaved changes.",
      input: z.object({ discardChanges: z.boolean().default(false) }), risk: "read", escalate: { when: "discardChanges", risk: "destructive" }, ui: true,
      handler: async ({ discardChanges }) => {
        await requireTrusted(ctx);
        const locate = async () => {
          const { nodes, truncated } = await ctx.ax.snapshot(app, { maxNodes: 5000, maxDepth: 14 });
          const dialogs = nodes.filter(n => n.role === "AXSheet" || n.subrole === "AXDialog");
          if (truncated || dialogs.length > 1) throw new Error("Ambiguous dialog. Inspect GarageBand.");
          if (!dialogs[0]) return;
          const inside = nodes.filter(under(dialogs[0]));
          if (!inside.some(n => n.role === "AXStaticText" && /do you want to save/i.test([n.title,n.value,n.description].join(" ")))) return;
          const buttons = inside.filter(n => n.role === "AXButton" && n.enabled !== false && /^Don['’]t Save$/.test(n.title ?? ""));
          if (buttons.length !== 1) throw new Error("Cannot identify the discard button.");
          return buttons[0];
        };
        const button = await locate();
        if (!button || !discardChanges) return { dismissed: false, savePrompt: !!button };
        await ctx.ax.press(app, targetOf(button));
        const gone = await poll(ctx, async () => !(await locate()), { tries: 8, ms: 200 });
        if (!gone) throw new AxError("action-failed", "Save prompt is still visible.", true);
        return { dismissed: true, discarded: true };
      },
    }),
    defineTool({
      name: "gb_render_preview", description: "Ask GarageBand to render the open project's preview. The command returns no audio file path.",
      input: z.object({}), risk: "write", ui: true,
      handler: async () => {
        const project = await requireProject(ctx);
        await ctx.ax.runAppleScript('tell application "GarageBand" to renderPreview', [], 120_000);
        return { requested: project.name };
      },
    }),
  ];
}
