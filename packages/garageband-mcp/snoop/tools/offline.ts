// gb.loops and gb.compose tools that never touch GarageBand: Apple Loops search and export from
// GarageBand's loop database, and MIDI files composed from notes or a chord progression. Built on
// yuta-ron/garageband-mcp src/index.ts at 3f2e8c80dee073b4aac0efeb0fb921d23f0c389b (MIT).
import * as z from "zod/v4";
import { BASS_STYLES, buildBgm, CHORD_STYLES, DRUM_PRESETS } from "../../src/bgm.js";
import { saveMidi } from "../../src/files.js";
import { LICENSE_NOTE } from "../../src/loops.js";
import { buildMidi } from "../../src/midi.js";
import { insideRoot } from "../config.js";
import type { Context } from "../context.js";
import { defineTool, type ToolDefinition } from "../registry.js";
import { midiTrack, note, program, steps, title } from "../schemas.js";

export function offlineTools(ctx: Context): ToolDefinition[] {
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
        "Loops play at their own tempo and key.",
      input: z.object({
        text: z.string().optional().describe("Words that must all appear in the loop name"),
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
      handler: async (query) => ctx.loops.searchLoops(query),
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
      name: "gb_create_midi",
      description: "Compose a song from notes and save it as a MIDI file in the output folder. Does not touch GarageBand; open it with gb_open_midi_as_new_project.",
      input: z.object({
        title,
        tempo: z.number().min(40).max(240),
        timeSignature: z
          .tuple([z.number().int().min(1).max(32), z.union([z.literal(2), z.literal(4), z.literal(8), z.literal(16)])])
          .optional(),
        tracks: z.array(midiTrack).min(1).max(16),
      }),
      risk: "draft",
      handler: async ({ title: name, ...song }) => ({ midi: await saveMidi(ctx.root, name, buildMidi(song)) }),
    }),

    defineTool({
      name: "gb_create_bgm",
      description:
        "Make a 4/4 backing track from a chord progression and a drum pattern, saved as a MIDI file in the output folder. " +
        "Open it with gb_open_midi_as_new_project.",
      input: z.object({
        title,
        tempo: z.number().min(40).max(240),
        bars: z.number().int().min(1).max(128),
        progression: z.array(z.string()).min(1).describe('One entry per bar, looped to fill, such as ["Fmaj7", "Em7", "Dm7 G7", "Cmaj7"]'),
        swing: z.number().min(0).max(1).optional().describe("Delay of off-beat eighths; lo-fi is around 0.4"),
        chords: z.object({ program, style: z.enum(CHORD_STYLES).optional() }).optional().describe("Default: electric piano, comp"),
        bass: z
          .union([z.literal(false), z.object({ program, style: z.enum(BASS_STYLES).optional() })])
          .optional()
          .describe("Default: finger bass, groove. false for none"),
        drums: z
          .union([
            z.literal(false),
            z.enum(DRUM_PRESETS),
            z.strictObject({ kick: steps, snare: steps, hihat: steps, openHihat: steps, clap: steps, rim: steps }),
          ])
          .optional()
          .describe("Preset name or step grid. Default: lofi. false for none"),
        melody: z.object({ program, notes: z.array(note).min(1) }).optional(),
      }),
      risk: "draft",
      handler: async ({ title: name, ...options }) => ({ midi: await saveMidi(ctx.root, name, buildMidi(buildBgm(options))) }),
    }),
  ];
}
