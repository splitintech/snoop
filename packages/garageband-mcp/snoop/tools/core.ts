// gb.core: status and permissions, launching, projects, project settings, the track list, transport and
// its switches, undo, export and the MIDI panic.
// Built on yuta-ron/garageband-mcp src/index.ts at 3f2e8c80dee073b4aac0efeb0fb921d23f0c389b (MIT) and
// visualfart/garageband-mcp src/tools/{project,transport,tempo,inspect,export}.ts at
// 832e59fbf7738a69da63c415b8bd77ba874f359f (MIT).
import { access, constants, mkdir, realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { extname } from "node:path";
import { helperPath, normalizeLabel } from "@snoop/ax";
import * as z from "zod/v4";
import { EXPORT_FORMATS, type ExportFormat } from "../../src/export.js";
import { isStored } from "../../src/project.js";
import { GARAGEBAND_APP, GARAGEBAND_BUNDLE, inputFile, insideRoot } from "../config.js";
import type { Context } from "../context.js";
import { helperBinary } from "../gb/helper.js";
import { SNOOP_UI } from "../gb/names.js";
import { CHOOSER, isRunning, poll, requireNoDialog, requireNoProject, requireProject, requireTrusted, windowTitles } from "../gb/state.js";
import { defineTool, type ToolDefinition } from "../registry.js";
import { title } from "../schemas.js";

const formats = Object.keys(EXPORT_FORMATS) as [ExportFormat, ...ExportFormat[]];

export interface TransportState {
  playing: boolean;
  recording?: boolean;
  cycle?: boolean;
  metronome?: boolean;
  countIn?: boolean;
  bar?: number;
  beat?: number;
}

const executable = (path: string) => access(path, constants.X_OK).then(() => true, () => false);

async function waitForProject(ctx: Context, what: string) {
  const project = await poll(ctx, async () => (await ctx.gb.getStatus()).documents[0]);
  if (!project) throw new Error(`GarageBand did not show ${what} within 30 seconds. Check it for a dialog, such as its first-run welcome.`);
  return project;
}

function switchTool(ctx: Context, name: string, key: "cycle" | "metronome" | "countIn", what: string, extra: string) {
  return defineTool({
    name,
    description: `Turn ${what} on or off, then read it back. ${extra}Works with GarageBand in the background.`,
    input: z.object({ on: z.boolean() }),
    risk: "write",
    ui: true,
    handler: async ({ on }) => {
      await requireProject(ctx);
      const state = await ctx.helper.call<TransportState>("snoop.transport", { command: "status", [key]: on });
      if (state[key] !== on) throw new Error(`GarageBand still shows ${what} ${state[key] ? "on" : "off"}.`);
      return state;
    },
  });
}

export function coreTools(ctx: Context): ToolDefinition[] {
  const { gb } = ctx;
  return [
    defineTool({
      name: "gb_status",
      description: "Report whether GarageBand is running and which project is open, with its path and whether it has unsaved changes. Never launches GarageBand.",
      input: z.object({}),
      risk: "read",
      handler: async () => {
        // The project chooser blocks GarageBand's Apple Events, so asking for documents would hang.
        const titles = await windowTitles(ctx).catch(() => [] as string[]);
        if (titles.some((t) => CHOOSER.test(t))) return { running: true, chooser: true, documents: [] };
        return gb.getStatus();
      },
    }),

    defineTool({
      name: "gb_check_permissions",
      description:
        "Check what driving GarageBand needs on this Mac: Accessibility and Automation for the app running this server, GarageBand installed " +
        "and running, and Snoop's native helpers built. Says what to fix. Run this first.",
      input: z.object({ passive: z.boolean().optional().describe("Skip Apple Events so a background check never prompts for Automation.") }),
      risk: "read",
      handler: async ({ passive }) => {
        const fix: string[] = [];
        const axHelper = await executable(helperPath(ctx.env));
        const gbHelper = await executable(helperBinary(ctx.env));
        const gmRender = await executable(fileURLToPath(new URL("../../../bin/gm-render", import.meta.url)));
        const tabOcr = await executable(fileURLToPath(new URL("../../../bin/tab-ocr", import.meta.url)));
        if (!axHelper || !gbHelper || !gmRender || !tabOcr) fix.push("Build Snoop's helpers: npm run build:helper (needs Xcode Command Line Tools).");
        const accessibility = axHelper ? await ctx.ax.isTrusted().catch(() => false) : false;
        if (axHelper && !accessibility) {
          fix.push("Allow the app running this server in System Settings > Privacy & Security > Accessibility.");
        }
        const version = await ctx.ax.appVersion(GARAGEBAND_APP);
        if (!version) fix.push(`Install GarageBand from the App Store (looked in ${GARAGEBAND_APP}).`);
        const running = axHelper ? await isRunning(ctx).catch(() => false) : false;
        let automation: "granted" | "denied" | "unknown" = "unknown";
        if (running && !passive) {
          automation = await gb.getStatus().then(
            () => "granted" as const,
            (error: unknown) => (/denied|not allowed|-1743/i.test(String(error)) ? ("denied" as const) : ("unknown" as const)),
          );
          if (automation === "denied") {
            fix.push("Allow the app running this server to control GarageBand and System Events in System Settings > Privacy & Security > Automation.");
          }
        }
        return {
          ready: fix.length === 0,
          accessibility,
          automation: running ? automation : "unknown until GarageBand is running",
          garageBand: { installed: Boolean(version), version, running },
          helpers: { ax: axHelper, garageBand: gbHelper, gmRender, tabOcr },
          screenRecording: "Checked when gb_screenshot runs; without it a screenshot shows only the desktop.",
          fix,
        };
      },
    }),

    defineTool({
      name: "gb_launch",
      description: "Start GarageBand, or bring it to the front, and wait until it is running. Reports whether it shows the project chooser or a project.",
      input: z.object({}),
      risk: "write",
      ui: true,
      handler: async () => {
        if (!(await isRunning(ctx))) await ctx.ax.launch(GARAGEBAND_BUNDLE, { activate: true });
        if (!(await poll(ctx, () => isRunning(ctx)))) throw new Error("GarageBand did not start within 30 seconds.");
        await ctx.ax.bringToFront(GARAGEBAND_BUNDLE);
        const titles = await windowTitles(ctx);
        if (titles.some((t) => CHOOSER.test(t))) {
          return { running: true, chooser: true, windows: titles, next: "Create a project with gb_new_project, or open one with gb_open_project." };
        }
        return { ...(await gb.getStatus()), windows: titles };
      },
    }),

    defineTool({
      name: "gb_new_project",
      description:
        "Create a new empty GarageBand project with one software instrument track, through the project chooser. Refuses while another project " +
        "is open. Brings GarageBand to the front and presses keys in it.",
      input: z.object({}),
      risk: "write",
      ui: true,
      handler: async () => {
        await requireTrusted(ctx);
        if (!(await isRunning(ctx))) {
          await ctx.ax.launch(GARAGEBAND_BUNDLE, { activate: true });
          if (!(await poll(ctx, () => isRunning(ctx)))) throw new Error("GarageBand did not start within 30 seconds.");
        }
        const chooser = async () => (await windowTitles(ctx)).some((t) => CHOOSER.test(t));
        if (!(await chooser())) {
          await requireNoProject(ctx);
          await ctx.ax.bringToFront(GARAGEBAND_BUNDLE);
          await ctx.ax.pressKey("n", ["command"], { app: GARAGEBAND_BUNDLE });
          if (!(await poll(ctx, chooser, { tries: 20, ms: 300 }))) throw new Error("The project chooser did not appear after File > New.");
        }
        await ctx.ax.bringToFront(GARAGEBAND_BUNDLE);
        // Empty Project is selected by default; Return chooses it, and a second Return accepts the
        // default track type (Software Instrument) when GarageBand asks.
        await ctx.ax.pressKey("return", [], { app: GARAGEBAND_BUNDLE });
        await ctx.sleep(2000);
        if (!(await chooser()) && (await gb.getStatus().then((s) => s.documents.length === 0, () => true))) {
          await ctx.ax.pressKey("return", [], { app: GARAGEBAND_BUNDLE });
        }
        const project = await waitForProject(ctx, "a new project");
        return { created: project, next: "Add tracks with gb_add_track, or play into the selected track with gb_play_notes." };
      },
    }),

    defineTool({
      name: "gb_open_project",
      description: "Open a GarageBand project (.band) and wait until it is open. Refuses while another project is open: save and close it first.",
      input: z.object({ path: z.string().describe("A .band project: a name inside the output folder or an absolute path") }),
      risk: "write",
      ui: true,
      handler: async ({ path }) => {
        const file = inputFile(ctx.root, path);
        if (extname(file).toLowerCase() !== ".band") throw new Error(`Not a GarageBand project: ${path}`);
        await access(file);
        if (await isRunning(ctx)) await requireNoProject(ctx);
        await gb.openFile(file);
        const project = await waitForProject(ctx, "the project");
        const wanted = await realpath(file);
        if (project.path && (await realpath(project.path).catch(() => project.path)) !== wanted) {
          throw new Error(`GarageBand opened ${project.path}, not ${file}.`);
        }
        return { opened: project };
      },
    }),

    defineTool({
      name: "gb_open_midi_as_new_project",
      description:
        "Open a MIDI file in GarageBand as a new project, then wait for the project to appear. Refuses while another project is open: " +
        "save and close it first. GarageBand ignores volume (CC7) and pan (CC10) in the file; set them afterwards with gb_set_track. " +
        "To change a song that is already open, use gb_add_track, gb_set_sound and gb_set_project_settings instead.",
      input: z.object({
        path: z.string().describe("A .mid file: a name inside the output folder (such as one gb_create_midi wrote) or an absolute path"),
      }),
      risk: "write",
      ui: true,
      handler: async ({ path }) => {
        const file = inputFile(ctx.root, path);
        if (![".mid", ".midi"].includes(extname(file).toLowerCase())) throw new Error(`Not a MIDI file: ${path}`);
        await access(file);
        if (await isRunning(ctx)) {
          await requireNoDialog(ctx);
          await requireNoProject(ctx);
        }
        await gb.openMidi(file);
        return { opened: file, project: await waitForProject(ctx, "a project") };
      },
    }),

    defineTool({
      name: "gb_list_projects",
      description: "List the projects GarageBand has open, with their paths, whether they have unsaved changes and whether they were ever saved.",
      input: z.object({}),
      risk: "read",
      handler: async () => {
        const status = await gb.getStatus();
        const projects = await Promise.all(status.documents.map(async (d) => ({ ...d, saved: d.path ? await isStored(d.path) : false })));
        return { running: status.running, projects };
      },
    }),

    defineTool({
      name: "gb_save_project",
      description:
        "Save the project open in GarageBand. A project that was saved before is saved in place; a new one needs a title and goes to " +
        "~/Music/GarageBand under a name that is not taken. Waits until GarageBand has written it.",
      input: z.object({ title: title.optional().describe("Needed the first time a project is saved") }),
      risk: "write",
      ui: true,
      handler: async ({ title: name }) => ({ saved: await gb.saveProject(name) }),
    }),

    defineTool({
      name: "gb_close_project",
      description:
        "Save and close the open project, so another can be opened. Refuses a project that was never saved: call gb_save_project with a title " +
        "first. With discardChanges, closes without saving and the unsaved changes are lost: only when the user asked for that.",
      input: z.object({ discardChanges: z.boolean().optional().describe("Close without saving; unsaved changes are lost") }),
      risk: "write",
      ui: true,
      escalate: { when: "discardChanges", risk: "destructive" },
      handler: async ({ discardChanges }) => {
        if (!discardChanges) return { closed: await gb.closeProject() };
        const project = await requireProject(ctx);
        await gb.closeDiscarding();
        const gone = await poll(ctx, async () => (await gb.getStatus()).documents.length === 0, { tries: 40 });
        if (!gone) throw new Error("GarageBand still has the project open. Check it for a dialog.");
        return { closed: project.path ?? project.name, discarded: true };
      },
    }),

    defineTool({
      name: "gb_list_tracks",
      description:
        "List the open project's tracks from the top, with which one is selected and whether each is muted or soloed. Track numbers here are " +
        "what the other tools take. Works with GarageBand in the background.",
      input: z.object({}),
      risk: "read",
      ui: true,
      handler: async () => ({ tracks: await ctx.helper.call("snoop.tracks") }),
    }),

    defineTool({
      name: "gb_transport",
      description:
        "Control playback and read the playhead. status only reads; play starts from the beginning; continue plays from the playhead; stop " +
        "stops; record starts recording on the selected track; rewind goes to the beginning; playhead moves to a bar. Each reads the state " +
        "back. Presses GarageBand's control bar through Accessibility, so it works with GarageBand in the background. To record notes, " +
        "use gb_record_notes_to_new_track, which keeps them in time.",
      input: z.object({
        action: z.enum(["status", "play", "continue", "stop", "record", "rewind", "playhead"]).default("status"),
        bar: z.number().int().min(1).max(9999).optional().describe("For playhead: the bar to move to"),
      }),
      risk: "write",
      ui: true,
      handler: async ({ action, bar }) => {
        await requireProject(ctx);
        if (action === "play" || action === "stop") return gb.transport(action);
        if (action === "playhead" && bar === undefined) throw new Error("Give the bar to move the playhead to.");
        return ctx.helper.call<TransportState>("snoop.transport", { command: action, ...(action === "playhead" ? { bar } : {}) });
      },
    }),

    switchTool(ctx, "gb_set_cycle", "cycle", "the cycle area", "While it is on, playback loops and exports cover only the cycle area. "),
    switchTool(ctx, "gb_set_metronome", "metronome", "the metronome", ""),
    switchTool(ctx, "gb_set_count_in", "countIn", "the count-in", "Recording starts after one bar of count-in while it is on. "),

    defineTool({
      name: "gb_undo",
      description:
        "Undo or redo the last change in GarageBand through the Edit menu, and say what was undone (such as Undo Add Track). Refuses when " +
        "there is nothing to undo. Brings GarageBand to the front, because its menus are disabled in the background.",
      input: z.object({
        action: z.enum(["undo", "redo"]).default("undo"),
        times: z.number().int().min(1).max(20).default(1),
      }),
      risk: "write",
      ui: true,
      handler: async ({ action, times }) => {
        await requireTrusted(ctx);
        await requireProject(ctx);
        await ctx.ax.bringToFront(GARAGEBAND_BUNDLE);
        const prefixes: readonly string[] = SNOOP_UI[action];
        const editNames: readonly string[] = SNOOP_UI.editMenu;
        const next = async () => {
          const menus = await ctx.ax.menus(GARAGEBAND_BUNDLE, { maxDepth: 1 });
          const edit = menus.find((m) => editNames.includes(m.title));
          if (!edit) throw new Error("GarageBand's Edit menu was not found. Its menus are read in English or Japanese only.");
          return { edit: edit.title, item: edit.items?.find((i) => prefixes.some((p) => i.title.startsWith(p))) };
        };
        const done: string[] = [];
        for (let i = 0; i < times; i++) {
          const { edit, item } = await next();
          if (!item?.enabled) {
            if (done.length) break;
            throw new Error(`There is nothing to ${action} in GarageBand.`);
          }
          await ctx.ax.clickMenu(GARAGEBAND_BUNDLE, [edit, item.title]);
          done.push(item.title);
          await ctx.sleep(300);
        }
        const after = (await next()).item;
        return { done, next: after?.enabled ? after.title : null };
      },
    }),

    defineTool({
      name: "gb_export_song",
      description:
        "Export the open project to an audio file in the output folder through Share > Export Song to Disk. Never overwrites: a number is added " +
        "if the name is taken. The file includes the reverb tail after the last bar. With the cycle area on, only the cycle area is exported. " +
        "Waits until the file is complete. Set dialogOnly to open the export dialog for manual setup.",
      input: z.object({
        dialogOnly: z.boolean().default(false),
        title: title.optional(),
        format: z.enum(formats).default("wav"),
        folder: z.string().min(1).max(120).optional().describe("A folder inside the output folder, such as exports/demo"),
      }),
      risk: "draft",
      ui: true,
      handler: async ({ title: name, format, folder, dialogOnly }) => {
        if (!dialogOnly && !name) throw new Error("Give a title for the export.");
        await requireProject(ctx);
        if (dialogOnly) {
          await requireTrusted(ctx);
          await ctx.ax.bringToFront(GARAGEBAND_BUNDLE);
          const menus = await ctx.ax.menus(GARAGEBAND_BUNDLE, { maxDepth: 1 });
          const menu = menus.find(m => m.title === "Share");
          const item = menu?.items?.find(i => normalizeLabel(i.title) === "export song to disk...");
          if (!menu || !item?.enabled) throw new Error("Export Song to Disk is unavailable.");
          return ctx.ax.clickMenu(GARAGEBAND_BUNDLE, [menu.title, item.title]);
        }
        const target = folder ? insideRoot(ctx.root, folder, "folder") : ctx.root;
        await mkdir(target, { recursive: true });
        return { exported: await gb.exportSong(target, name!, format) };
      },
    }),

    defineTool({
      name: "gb_all_notes_off",
      description:
        "Stop anything Snoop is playing into GarageBand and silence every note: note-offs, sustain off, all notes off and pitch bend centred on " +
        "all 16 channels of Snoop's MIDI source. Safe to call at any time.",
      input: z.object({}),
      risk: "draft",
      handler: async () => {
        const stopped = ctx.midi.stop();
        ctx.midi.panic();
        return { stopped, silenced: true };
      },
    }),
  ];
}
