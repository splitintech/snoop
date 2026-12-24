// gb.mixing: track volume, pan, mute and solo, the master volume, and reading the mix.
// Built on yuta-ron/garageband-mcp src/index.ts at 3f2e8c80dee073b4aac0efeb0fb921d23f0c389b (MIT) and
// visualfart/garageband-mcp src/tools/{mix,tracks}.ts at 832e59fbf7738a69da63c415b8bd77ba874f359f (MIT).
import * as z from "zod/v4";
import type { Context } from "../context.js";
import { requireProject } from "../gb/state.js";
import { defineTool, type ToolDefinition } from "../registry.js";
import { trackNumber } from "../schemas.js";
import { rawToDb, dbToRaw } from "../svedki/volume-taper.js";
import type { TrackState } from "./tracks.js";

export function mixingTools(ctx: Context): ToolDefinition[] {
  const { gb } = ctx;
  const mix = async () => {
    const [levels, states] = [await gb.setMix([]), await ctx.helper.call<TrackState[]>("snoop.tracks")];
    return levels.map((t) => {
      const s = states.find((x) => x.track === t.track);
      return { ...t, db: rawToDb(t.volume), ...(s?.muted !== undefined ? { muted: s.muted } : {}), ...(s?.soloed !== undefined ? { soloed: s.soloed } : {}) };
    });
  };
  return [
    defineTool({
      name: "gb_get_mix",
      description:
        "Read every track's name, volume, pan, mute and solo in the open project. db gives measured gain relative to 173 (null outside the measured range), pan 64 is centre.",
      input: z.object({}),
      risk: "read",
      ui: true,
      handler: async () => ({ tracks: await mix() }),
    }),

    defineTool({
      name: "gb_set_track",
      description:
        "Set the volume, stereo position, mute and solo of tracks in the open project, then return every track's values. GarageBand ignores " +
        "volume and pan inside MIDI files, so set them here after opening one. Works with GarageBand in the background.",
      input: z.object({
        tracks: z
          .array(
            z.object({
              track: trackNumber,
              db: z.number().min(-18.2).max(6).optional().describe("Measured dB instead of raw volume"),
              volume: z.number().int().min(0).max(233).optional().describe("173 is the default"),
              pan: z.number().int().min(0).max(127).optional().describe("0 left, 64 centre, 127 right"),
              mute: z.boolean().optional(),
              solo: z.boolean().optional(),
            }),
          )
          .min(1),
      }),
      risk: "write",
      ui: true,
      handler: async ({ tracks }) => {
        await requireProject(ctx);
        const levels = tracks.map(t => {
          if (t.db === undefined) return t;
          if (t.volume !== undefined) throw new Error("Choose either volume or db.");
          const volume = dbToRaw(t.db);
          if (volume === null) throw new Error("Outside the measured taper.");
          return {...t,volume};
        })
          .filter((t) => t.volume !== undefined || t.pan !== undefined)
          .map(({ track, volume, pan }) => ({ track, ...(volume !== undefined ? { volume } : {}), ...(pan !== undefined ? { pan } : {}) }));
        const switches = tracks
          .filter((t) => t.mute !== undefined || t.solo !== undefined)
          .map(({ track, mute, solo }) => ({ track, ...(mute !== undefined ? { mute } : {}), ...(solo !== undefined ? { solo } : {}) }));
        if (levels.length) await gb.setMix(levels);
        if (switches.length) await ctx.helper.call("snoop.tracks", { changes: switches });
        const result = await mix();
        for (const wanted of switches) {
          const got = result.find((t) => t.track === wanted.track);
          if (wanted.mute !== undefined && got?.muted !== wanted.mute) throw new Error(`Track ${wanted.track} is still ${got?.muted ? "muted" : "not muted"}.`);
          if (wanted.solo !== undefined && got?.soloed !== wanted.solo) throw new Error(`Track ${wanted.track} is still ${got?.soloed ? "soloed" : "not soloed"}.`);
        }
        return { tracks: result };
      },
    }),

    defineTool({
      name: "gb_set_master_volume",
      description: "Set the open project's master volume, then read the project's settings back. Works with GarageBand in the background.",
      input: z.object({ masterVolume: z.number().int().min(0).max(127) }),
      risk: "write",
      ui: true,
      handler: async ({ masterVolume }) => gb.setSong({ masterVolume }),
    }),
  ];
}
