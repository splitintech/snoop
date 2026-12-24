// gb.sounds: the Library (browse, choose, search) and Smart Controls.
// Built on yuta-ron/garageband-mcp src/index.ts at 3f2e8c80dee073b4aac0efeb0fb921d23f0c389b (MIT) and
// visualfart/garageband-mcp src/tools/{tracks,mix}.ts at 832e59fbf7738a69da63c415b8bd77ba874f359f (MIT).
import { patches, patchFields } from "../gb/inventory.js";
import * as z from "zod/v4";
import type { Context } from "../context.js";
import { requireNoDialog, requireProject } from "../gb/state.js";
import { defineTool, type ToolDefinition } from "../registry.js";
import { soundPath, trackNumber } from "../schemas.js";

export function soundTools(ctx: Context): ToolDefinition[] {
  const { gb } = ctx;
  return [
    defineTool({
      name: "gb_list_sounds",
      description:
        "Set inventory=true to scan local patches without a project. Otherwise list GarageBand's Library for a track of the open project: the categories, or what is inside one. Entries marked category open by adding " +
        "them to path; the rest are sounds. Sounds marked needsDownload are not installed. Selects the track.",
      input: z.object({
        ...patchFields, inventory:z.boolean().default(false), track: trackNumber.optional(),
        path: z.array(z.string()).optional().describe('Such as ["Synthesizer", "Pad"]. Omit for the top level'),
      }),
      risk: "write",
      ui: true,
      handler: async q => {
        if(q.inventory) return patches(q);
        if(!q.track) throw new Error("Supply track or inventory=true.");
        await requireProject(ctx);
        await requireNoDialog(ctx);
        return gb.listSounds(q.track,q.path??[]);
      },
    }),

    defineTool({
      name: "gb_set_sound",
      description:
        "Change the sound of a track in the open project; the notes are kept. Give a Library path from gb_list_sounds, or search words: then the " +
        "Library is searched and the sound named by choose, or else the best match for the words, is chosen. For a request about character, " +
        "such as a sparkling or a soft sound, browse gb_list_sounds, choose one that fits, and say which one you chose.",
      input: z.object({
        track: trackNumber,
        path: soundPath.optional(),
        search: z.string().min(2).optional().describe('Words to search the Library for, such as "fingerstyle bass"'),
        choose: z.string().min(1).optional().describe("With search: the exact sound to choose from the results"),
      }),
      risk: "write",
      ui: true,
      handler: async ({ track, path, search, choose }) => {
        await requireNoDialog(ctx);
        if (path) return gb.setSound(track, path);
        if (!search) throw new Error("Give a Library path or search words.");
        await requireProject(ctx);
        if (choose) {
          const hits = z.object({ results: z.array(z.object({
            name: z.string(), category: z.boolean().optional(), needsDownload: z.boolean().optional(),
          })) }).parse(await ctx.helper.call("snoop.findSound", { track, query: search }));
          const matches = hits.results.filter(r => !r.category && r.name.toLowerCase() === choose.toLowerCase());
          if (matches.length !== 1 || matches[0]?.needsDownload)
            throw new Error("Expected exactly one installed sound with that name. Check the Library.");
          await requireNoDialog(ctx);
        }
        return ctx.helper.call("snoop.findSound", { track, query: search, choose: choose ?? search, ...(choose ? { exact: true } : {}) });
      },
    }),

    defineTool({
      name: "gb_show_smart_controls",
      description: "Show or hide the Smart Controls pane, which holds the knobs that shape the selected track's sound. Reads back what it shows.",
      input: z.object({ visible: z.boolean().default(true), track: trackNumber.optional().describe("Select this track first") }),
      risk: "write",
      ui: true,
      handler: async ({ visible, track }) => {
        await requireProject(ctx);
        return ctx.helper.call("snoop.smartControls", { visible, ...(track ? { track } : {}) });
      },
    }),

    defineTool({
      name: "gb_list_smart_controls",
      description:
        "List the Smart Controls of a track's sound, with each control's kind, value and range. What appears depends on the sound: synths have " +
        "cutoff, resonance and attack; others have tone or reverb. Opens the pane if needed.",
      input: z.object({ track: trackNumber.optional().describe("Select this track first; default the selected track") }),
      risk: "write",
      ui: true,
      handler: async ({ track }) => {
        await requireProject(ctx);
        return ctx.helper.call("snoop.smartControls", track ? { track } : {});
      },
    }),

    defineTool({
      name: "gb_set_smart_control",
      description:
        "Turn a Smart Control knob or switch by name (from gb_list_smart_controls), then read it back. Knob values are in the range the list " +
        "shows; a switch is on at 1 and off at 0. Changes the sound of the track, not its notes.",
      input: z.object({
        control: z.string().min(2).describe("The control's name or a distinctive part of it"),
        value: z.number(),
        track: trackNumber.optional().describe("Select this track first; default the selected track"),
      }),
      risk: "write",
      ui: true,
      handler: async ({ control, value, track }) => {
        await requireProject(ctx);
        return ctx.helper.call("snoop.smartControls", { control, value, ...(track ? { track } : {}) });
      },
    }),
  ];
}
