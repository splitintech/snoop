// gb.compose: MIDI files composed from notes or a chord progression, and reading MIDI files. Never touches
// GarageBand. Built on yuta-ron/garageband-mcp src/index.ts at 3f2e8c80dee073b4aac0efeb0fb921d23f0c389b
// (MIT) and visualfart/garageband-mcp src/tools/import.ts at 832e59fbf7738a69da63c415b8bd77ba874f359f (MIT).
import * as z from "zod/v4";
import { BASS_STYLES, buildBgm, CHORD_STYLES, DRUM_PRESETS } from "../../src/bgm.js";
import { saveMidi } from "../../src/files.js";
import { buildMidi } from "../../src/midi.js";
import type { Context } from "../context.js";
import { eventsOf, midiParts, partAt, readMidiFile, tempoMapOf } from "../gb/midifile.js";
import { defineTool, type ToolDefinition } from "../registry.js";
import { midiTrack, note, program, steps, title } from "../schemas.js";

export function composeTools(ctx: Context): ToolDefinition[] {
  return [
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

    defineTool({
      name: "gb_midi_info",
      description:
        "Read a MIDI file: its tempo map, time signatures, length and parts (name, channel, program, note count). With part, also return that " +
        "part's notes as beat-grid events, a page at a time, ready for gb_play_sequence or gb_record_notes_to_new_track. Use open sources " +
        "only, such as Mutopia, piano-midi.de or Wikimedia Commons, not transcriptions of copyrighted songs.",
      input: z.object({
        path: z.string().describe("A .mid file: a name inside the output folder or an absolute path"),
        part: z.number().int().min(1).optional().describe("A part number from the list, to return its events"),
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(500).default(200),
      }),
      risk: "read",
      handler: async ({ path, part, offset, limit }) => {
        const { file, song } = await readMidiFile(ctx.root, path);
        const parts = midiParts(song);
        const endTick = Math.max(0, ...parts.flatMap((p) => p.notes.map((n) => n.tick + n.duration)));
        const meter = song.meters[0]!;
        const beatsPerBar = (meter.numerator * 4) / meter.denominator;
        const info = {
          file,
          ppq: song.ppq,
          tempo: song.tempos[0]!.bpm,
          tempoMap: tempoMapOf(song),
          meters: song.meters.map((m) => ({ beat: m.tick / song.ppq, timeSignature: `${m.numerator}/${m.denominator}` })),
          lengthBeats: endTick / song.ppq,
          bars: Math.ceil(endTick / song.ppq / beatsPerBar),
          parts: parts.map((p, i) => ({
            part: i + 1,
            name: p.name,
            channel: p.channel + 1,
            ...(p.instrument.gmProgram !== undefined ? { program: p.instrument.gmProgram } : {}),
            ...(p.instrument.drums ? { drums: true } : {}),
            notes: p.notes.length,
          })),
        };
        if (part === undefined) return info;
        const events = eventsOf(song, partAt(song, part));
        return { ...info, events: { part, total: events.length, offset, items: events.slice(offset, offset + limit) } };
      },
    }),
  ];
}
