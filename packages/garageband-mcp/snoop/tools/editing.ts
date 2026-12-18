// gb.mixing, gb.sounds and gb.tracks: track volume and pan, the master volume, sounds, and adding and
// deleting tracks in the open project. Built on yuta-ron/garageband-mcp src/index.ts at
// 3f2e8c80dee073b4aac0efeb0fb921d23f0c389b (MIT).
import * as z from "zod/v4";
import type { Context } from "../context.js";
import { defineTool, type ToolDefinition } from "../registry.js";
import { note, soundPath, trackNumber } from "../schemas.js";

export function editingTools(ctx: Context): ToolDefinition[] {
  const { gb } = ctx;
  return [
    defineTool({
      name: "gb_get_mix",
      description: "Read every track's name, volume and pan in the open project. Volume 173 is GarageBand's default; pan 64 is centre.",
      input: z.object({}),
      risk: "read",
      ui: true,
      handler: async () => ({ tracks: await gb.setMix([]) }),
    }),

    defineTool({
      name: "gb_set_track",
      description:
        "Set the volume and stereo position of tracks in the open project, then return every track's values. GarageBand ignores volume and pan " +
        "inside MIDI files, so set them here after opening one.",
      input: z.object({
        tracks: z
          .array(
            z.object({
              track: trackNumber,
              volume: z.number().int().min(0).max(233).optional().describe("173 is the default"),
              pan: z.number().int().min(0).max(127).optional().describe("0 left, 64 centre, 127 right"),
            }),
          )
          .min(1),
      }),
      risk: "write",
      ui: true,
      handler: async ({ tracks }) => ({ tracks: await gb.setMix(tracks) }),
    }),

    defineTool({
      name: "gb_set_master_volume",
      description: "Set the open project's master volume, then read the project's settings back. Works with GarageBand in the background.",
      input: z.object({ masterVolume: z.number().int().min(0).max(127) }),
      risk: "write",
      ui: true,
      handler: async ({ masterVolume }) => gb.setSong({ masterVolume }),
    }),

    defineTool({
      name: "gb_list_sounds",
      description:
        "List GarageBand's Library for a track of the open project: the categories, or what is inside one. Entries marked category open by adding " +
        "them to path; the rest are sounds. Sounds marked needsDownload are not installed. Selects the track.",
      input: z.object({
        track: trackNumber,
        path: z.array(z.string()).optional().describe('Such as ["Synthesizer", "Pad"]. Omit for the top level'),
      }),
      risk: "read",
      ui: true,
      handler: async ({ track, path }) => gb.listSounds(track, path ?? []),
    }),

    defineTool({
      name: "gb_set_sound",
      description:
        "Change the sound of a track in the open project; the notes are kept. For a request about character, such as a sparkling or a soft sound, " +
        "browse gb_list_sounds, choose one that fits, and say which one you chose.",
      input: z.object({ track: trackNumber, path: soundPath }),
      risk: "write",
      ui: true,
      handler: async ({ track, path }) => gb.setSound(track, path),
    }),

    defineTool({
      name: "gb_add_track",
      description:
        "Add a software instrument track to the open project, optionally with a sound and notes. For drums, choose a sound under Drum Kit and use GM " +
        "drum pitches. Notes are recorded in real time from the start of the song through a virtual MIDI keyboard, so this takes as long as they " +
        "last (at most 180 seconds) and their timing is approximate. Ask the user not to play a MIDI keyboard meanwhile.",
      input: z.object({ sound: soundPath.optional(), notes: z.array(note).min(1).optional() }),
      risk: "write",
      ui: true,
      handler: async ({ sound, notes }) => gb.addTrack(sound, notes),
    }),

    defineTool({
      name: "gb_delete_track",
      description: "Delete a track of the open project together with its notes. Only when the user asked for it. The name must match, so the right track goes.",
      input: z.object({ track: trackNumber, name: z.string().min(1).describe("The track's current name, from gb_get_mix") }),
      risk: "destructive",
      ui: true,
      handler: async ({ track, name }) => gb.deleteTrack(track, name),
    }),
  ];
}
