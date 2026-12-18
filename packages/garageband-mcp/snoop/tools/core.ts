// gb.core: status, opening MIDI as a new project, transport, project settings, saving, closing and
// exporting. Built on yuta-ron/garageband-mcp src/index.ts at 3f2e8c80dee073b4aac0efeb0fb921d23f0c389b (MIT).
import { access } from "node:fs/promises";
import { extname } from "node:path";
import * as z from "zod/v4";
import { EXPORT_FORMATS, type ExportFormat } from "../../src/export.js";
import { inputFile } from "../config.js";
import type { Context } from "../context.js";
import { defineTool, type ToolDefinition } from "../registry.js";
import { title } from "../schemas.js";

const formats = Object.keys(EXPORT_FORMATS) as [ExportFormat, ...ExportFormat[]];

export function coreTools(ctx: Context): ToolDefinition[] {
  const { gb } = ctx;
  return [
    defineTool({
      name: "gb_status",
      description: "Report whether GarageBand is running and which project is open, with its path and whether it has unsaved changes. Never launches GarageBand.",
      input: z.object({}),
      risk: "read",
      handler: async () => gb.getStatus(),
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
        await gb.openMidi(file);
        for (let i = 0; i < 60; i++) {
          const status = await gb.getStatus();
          if (status.documents.length) return { opened: file, project: status.documents[0] };
          await ctx.sleep(500);
        }
        throw new Error("GarageBand did not show a project within 30 seconds. Check it for a dialog, such as its first-run welcome.");
      },
    }),

    defineTool({
      name: "gb_transport",
      description:
        "Control playback of the open project and read the playhead. play starts from the beginning; stop stops; status only reads. " +
        "Presses GarageBand's control bar buttons through Accessibility, so it works with GarageBand in the background.",
      input: z.object({ action: z.enum(["status", "play", "stop"]).default("status") }),
      risk: "write",
      ui: true,
      handler: async ({ action }) => gb.transport(action),
    }),

    defineTool({
      name: "gb_get_project_settings",
      description: "Read the open project's tempo and master volume. Works with GarageBand in the background.",
      input: z.object({}),
      risk: "read",
      ui: true,
      handler: async () => gb.setSong({}),
    }),

    defineTool({
      name: "gb_set_project_settings",
      description: "Set the open project's tempo, then read the settings back. Works with GarageBand in the background.",
      input: z.object({ tempo: z.number().int().min(40).max(240) }),
      risk: "write",
      ui: true,
      handler: async ({ tempo }) => gb.setSong({ tempo }),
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
      description: "Save and close the open project, so another can be opened. Refuses a project that was never saved: call gb_save_project with a title first.",
      input: z.object({}),
      risk: "write",
      ui: true,
      handler: async () => ({ closed: await gb.closeProject() }),
    }),

    defineTool({
      name: "gb_export_song",
      description:
        "Export the open project to an audio file in the output folder through Share > Export Song to Disk. Never overwrites: a number is added " +
        "if the name is taken. The file includes the reverb tail after the last bar. Waits until the file is complete.",
      input: z.object({ title, format: z.enum(formats).default("wav") }),
      risk: "draft",
      ui: true,
      handler: async ({ title: name, format }) => ({ exported: await gb.exportSong(ctx.root, name, format) }),
    }),
  ];
}
