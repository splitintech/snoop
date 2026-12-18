// gb.tracks: adding, deleting and selecting tracks in the open project.
// Built on yuta-ron/garageband-mcp src/index.ts at 3f2e8c80dee073b4aac0efeb0fb921d23f0c389b (MIT) and
// visualfart/garageband-mcp src/tools/tracks.ts at 832e59fbf7738a69da63c415b8bd77ba874f359f (MIT).
import * as z from "zod/v4";
import type { Context } from "../context.js";
import { requireProject } from "../gb/state.js";
import { defineTool, type ToolDefinition } from "../registry.js";
import { note, soundPath, trackNumber } from "../schemas.js";

export interface TrackState {
  track: number;
  name: string;
  selected: boolean;
  muted?: boolean;
  soloed?: boolean;
}

export function trackTools(ctx: Context): ToolDefinition[] {
  const { gb } = ctx;
  return [
    defineTool({
      name: "gb_add_track",
      description:
        "Add a track to the open project. kind software (the default) is a software instrument track, optionally with a sound and notes; " +
        "drummer adds GarageBand's Drummer, which plays by itself; audio adds a track for recording a microphone or line input. For drums on " +
        "a software track, choose a sound under Drum Kit and use GM drum pitches. Notes are recorded in real time from the start of the song " +
        "through a virtual MIDI keyboard, so this takes as long as they last (at most 180 seconds) and their timing is approximate. Ask the " +
        "user not to play a MIDI keyboard meanwhile. For CC, pitch bend or tempo changes, use gb_record_notes_to_new_track.",
      input: z.object({
        kind: z.enum(["software", "drummer", "audio"]).default("software"),
        sound: soundPath.optional().describe("Software tracks only: a Library path from gb_list_sounds"),
        notes: z.array(note).min(1).optional().describe("Software tracks only"),
      }),
      risk: "write",
      ui: true,
      handler: async ({ kind, sound, notes }) => {
        await requireProject(ctx);
        if (kind === "software") return gb.addTrack(sound, notes);
        if (sound || notes) throw new Error(`A ${kind} track takes no sound or notes here.`);
        return ctx.helper.call("snoop.addTrack", { kind });
      },
    }),

    defineTool({
      name: "gb_delete_track",
      description: "Delete a track of the open project together with its notes. Only when the user asked for it. The name must match, so the right track goes.",
      input: z.object({ track: trackNumber, name: z.string().min(1).describe("The track's current name, from gb_list_tracks") }),
      risk: "destructive",
      ui: true,
      handler: async ({ track, name }) => gb.deleteTrack(track, name),
    }),

    defineTool({
      name: "gb_select_track",
      description:
        "Select a track by number, or move the selection up or down, then read back which track is selected. Live MIDI from gb_play_notes " +
        "and a MIDI keyboard plays the selected track. Works with GarageBand in the background.",
      input: z.object({
        track: trackNumber.optional(),
        direction: z.enum(["up", "down"]).optional(),
        count: z.number().int().min(1).max(64).default(1).describe("Tracks to move with direction"),
      }),
      risk: "write",
      ui: true,
      handler: async ({ track, direction, count }) => {
        await requireProject(ctx);
        let target = track;
        if (target === undefined) {
          if (!direction) throw new Error("Give a track number or a direction.");
          const tracks = await ctx.helper.call<TrackState[]>("snoop.tracks");
          const current = tracks.find((t) => t.selected)?.track ?? 1;
          target = Math.min(tracks.length, Math.max(1, current + (direction === "up" ? -count : count)));
        }
        const tracks = await ctx.helper.call<TrackState[]>("snoop.tracks", { track: target });
        const selected = tracks.find((t) => t.selected);
        if (selected?.track !== target) throw new Error(`GarageBand shows track ${selected?.track ?? "none"} selected, not ${target}.`);
        return { selected, tracks };
      },
    }),
  ];
}
