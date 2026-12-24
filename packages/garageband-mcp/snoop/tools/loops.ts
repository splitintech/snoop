// gb.loops: Apple Loops from GarageBand's loop database (categories, search, export to WAV) and adding a
// loop to the open project from the Loop Browser.
// Built on yuta-ron/garageband-mcp src/index.ts at 3f2e8c80dee073b4aac0efeb0fb921d23f0c389b (MIT) and
// visualfart/garageband-mcp src/tools/loops.ts at 832e59fbf7738a69da63c415b8bd77ba874f359f (MIT).
// Loop Browser adapted from extao15/garageband-llm-bridge core.py at f3d12e8b2488 (MIT).
import { AxError, normalizeLabel, targetOf } from "@snoop/ax";
import * as z from "zod/v4";
import { LICENSE_NOTE } from "../../src/loops.js";
import { GARAGEBAND_BUNDLE, insideRoot } from "../config.js";
import type { Context } from "../context.js";
import { SNOOP_UI, UI } from "../gb/names.js";
import { poll, requireProject, requireTrusted } from "../gb/state.js";
import { below, centre, isNamed, labelOf, projectWindow } from "../gb/window.js";
import { defineTool, type ToolDefinition } from "../registry.js";
import type { TrackState } from "./tracks.js";

async function browserRows(ctx: Context, name: string) {
  await ctx.ax.bringToFront(GARAGEBAND_BUNDLE);

  const browser = async () => (await projectWindow(ctx)).children.find((n) => isNamed(n, SNOOP_UI.loopBrowser));
  let panel = await browser();
  if (!panel) {
    await ctx.ax.pressKey("o", [], { app: GARAGEBAND_BUNDLE });
    panel = await poll(ctx, browser, { tries: 12, ms: 250 });
  }
  if (!panel) throw new Error("GarageBand's Loop Browser did not open (View > Show Apple Loops, key O).");

  const field = (await below(ctx, panel)).find((n) => n.role === "AXTextField");
  if (!field) throw new Error("The Loop Browser has no search field that Snoop recognises.");
  await ctx.ax.setValue(GARAGEBAND_BUNDLE, targetOf(field), name);
  try {
    await ctx.ax.performAction(GARAGEBAND_BUNDLE, targetOf(field), "AXConfirm");
  } catch (error) {
    // Search-as-you-type fields may not advertise AXConfirm.
    if (!(error instanceof AxError && error.code === "bad-request")) throw error;
  }
  await ctx.sleep(1200);

  const current = await browser();
  if (!current) throw new AxError("stale", "Loop Browser closed.");
  return (await below(ctx, current)).filter(n =>
    ["AXStaticText", "AXCell", "AXTextField"].includes(n.role) && n.path.join(".") !== field.path.join(".") && n.position && n.size && labelOf(n));
}

export function loopTools(ctx: Context): ToolDefinition[] {
  return [
    defineTool({
      name: "gb_list_loop_categories",
      description: "List the genres, instruments and subtypes of the installed Apple Loops and sound effects, with counts. Does not need GarageBand running.",
      input: z.object({}),
      risk: "read",
      handler: async () => ctx.loops.loopCategories(),
    }),

    defineTool({
      name: "gb_search_loops",
      description:
        'Search the installed Apple Loops, including sound effects (instrument "Sound Effect"). Does not need GarageBand running. ' +
        "Loops play at their own tempo and key in these results; in a project, GarageBand fits them to the project's.",
      input: z.object({
        browser: z.boolean().default(false).describe("Show the live Loop Browser and search by text instead of reading the installed database."),
        text: z.string().max(255).optional().describe("Words that must all appear in the loop name"),
        genre: z.string().optional(),
        instrument: z.string().optional(),
        subtype: z.string().optional().describe('Such as "Impacts & Crashes" or "Motions & Transitions"'),
        descriptors: z.array(z.string()).optional().describe("Such as Cheerful, Dark, Intense, Relaxed, Acoustic, Electric"),
        tempoMin: z.number().optional(),
        tempoMax: z.number().optional(),
        key: z.string().optional().describe("C, C#, D … B"),
        mode: z.enum(["major", "minor"]).optional(),
        maxSeconds: z.number().positive().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
      risk: "read",
      ui: true,
      escalate: { when: "browser", risk: "write" },
      handler: async ({ browser, ...query }) => {
        if (!browser) return ctx.loops.searchLoops(query);
        if (!query.text?.trim() || Object.keys(query).some(key => !["text", "limit"].includes(key))) {
          throw new Error("The live browser needs text and accepts only the limit filter.");
        }
        await requireTrusted(ctx);
        await requireProject(ctx);
        const rows = await browserRows(ctx, query.text);
        return { visible: rows.slice(0, query.limit ?? 50).map(n => ({ name: labelOf(n), ...targetOf(n), position: n.position, size: n.size })) };
      },
    }),

    defineTool({
      name: "gb_export_loops",
      description:
        "Write loops found by gb_search_loops as 48 kHz WAV files into a folder inside the output folder, with an assets.json manifest. " +
        "Never overwrites a file. Does not need GarageBand running. " + LICENSE_NOTE,
      input: z.object({
        ids: z.array(z.string().regex(/^-?\d+$/)).min(1).max(50),
        folder: z.string().min(1).max(120).describe("Folder name inside the output folder, such as loops/intro"),
      }),
      risk: "draft",
      handler: async ({ ids, folder }) => {
        const target = insideRoot(ctx.root, folder, "folder");
        return { folder: target, license: LICENSE_NOTE, assets: await ctx.loops.exportLoops(ids, target) };
      },
    }),

    defineTool({
      name: "gb_add_loop",
      description:
        "Add an Apple Loop to the open project: searches GarageBand's Loop Browser for the name (from gb_search_loops) and drags the loop below " +
        "the last track, where GarageBand makes a new track for it near bar 1. Reads the track list back to confirm. Brings GarageBand to the " +
        "front and moves the mouse, so ask the user not to touch it meanwhile.",
      input: z.object({
        name: z.string().trim().min(2).max(255).describe("The exact name from the Loop Browser"),
        selectOnly: z.boolean().default(false).describe("Select the loop without inserting a region. The loop may audition."),
        destination: z.object({ x: z.number().nonnegative(), y: z.number().nonnegative() }).optional()
          .describe("Optional drop point in the project window, inside the tracks area."),
        acknowledgeContentInstallRisk: z.boolean().default(false).describe("Required for custom drops, which can prompt for downloads."),
      }),
      risk: "write",
      ui: true,
      handler: async ({ name, selectOnly, destination, acknowledgeContentInstallRisk }) => {
        if (destination && (selectOnly || !acknowledgeContentInstallRisk)) throw new Error("A custom drop needs acknowledgeContentInstallRisk and cannot selectOnly.");
        await requireTrusted(ctx);
        await requireProject(ctx);
        const before = await ctx.helper.call<TrackState[]>("snoop.tracks");
        const rows = await browserRows(ctx, name);
        const wanted = normalizeLabel(name);
        const matches = rows.filter(n => normalizeLabel(labelOf(n)) === wanted);
        if (matches.length > 1) throw new Error("Multiple matching rows. Refine the Loop Browser search.");
        const row = matches[0];
        if (!row) throw new Error(`The Loop Browser shows no loop called "${name}". It shows: ${[...new Set(rows.map(labelOf))].slice(0, 15).join(", ")}`);

        const source = async () => {
          const current = await ctx.ax.inspect(GARAGEBAND_BUNDLE, targetOf(row));
          if (normalizeLabel(labelOf(current)) !== wanted) throw new AxError("stale", "Loop changed before selection.");
          return centre(current);
        };
        if (selectOnly) {
          const p = await source();
          await ctx.ax.click(p.x, p.y, { app: GARAGEBAND_BUNDLE });
          return { clicked: labelOf(row), point: p };
        }
        const { window, children } = await projectWindow(ctx);
        const area = children.find((n) => isNamed(n, UI.tracksArea));
        if (!area?.position || !area.size) throw new Error("GarageBand's tracks area was not found.");
        if (destination) {
          if (!window.position) throw new Error("Missing project window position.");
          const x = window.position.x + destination.x, y = window.position.y + destination.y;
          if (x < area.position.x || x >= area.position.x + area.size.width || y < area.position.y || y >= area.position.y + area.size.height) {
            throw new Error("Drop point outside the tracks area.");
          }
          await ctx.ax.drag(await source(), { x, y }, { app: GARAGEBAND_BUNDLE });
          return { sent: true, destination, verifyWith: "gb_list_regions" };
        }
        const inside = await below(ctx, area, 4, 2000);
        const header = inside.find((n) => isNamed(n, UI.tracksHeader));
        const rowsBottom = Math.max(area.position.y + 40, ...inside.filter((n) => n.role === "AXLayoutItem" && n.position && n.size).map((n) => n.position!.y + n.size!.height));
        const left = header?.position && header.size ? header.position.x + header.size.width + 30 : area.position.x + 260;
        const drop = { x: left, y: Math.min(rowsBottom + 30, area.position.y + area.size.height - 20) };
        await ctx.ax.drag(await source(), drop, { app: GARAGEBAND_BUNDLE });

        const after = await poll(ctx, async () => {
          const tracks = await ctx.helper.call<TrackState[]>("snoop.tracks");
          return tracks.length > before.length ? tracks : undefined;
        }, { tries: 12, ms: 500 });
        if (!after) throw new Error(`GarageBand did not add a track for "${labelOf(row)}". Check with gb_screenshot; gb_undo removes a loop that landed elsewhere.`);
        return { added: after.find((t) => !before.some((b) => b.name === t.name && b.track === t.track)) ?? after.at(-1), tracks: after };
      },
    }),
  ];
}
