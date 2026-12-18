// Input shapes shared by several tools. The note and track shapes are yuta-ron's (src/index.ts).
import * as z from "zod/v4";

export const note = z.object({
  pitch: z.union([z.number().int().min(0).max(127), z.string()]).describe('MIDI number or name; "C4" = 60'),
  start: z.number().min(0).max(10_000).describe("Position from the song start, in quarter notes"),
  duration: z.number().positive().max(10_000).describe("Length in quarter notes"),
  velocity: z.number().int().min(1).max(127).optional(),
});

export const midiTrack = z.object({
  name: z.string(),
  program: z.number().int().min(0).max(127).optional().describe("General MIDI program, 0-based (0 piano, 33 finger bass)"),
  drums: z.boolean().optional().describe("Drum track: pitches follow the GM drum map (36 kick, 38 snare, 42 hi-hat)"),
  notes: z.array(note).min(1),
});

export const program = z.number().int().min(0).max(127).optional().describe("General MIDI program, 0-based");
export const steps = z.string().optional().describe('16 steps per bar: "X" accent, "x" hit, "o" ghost, "." rest');

export const trackNumber = z.number().int().min(1).describe("Track number from the top, starting at 1 (see gb_list_tracks or gb_get_mix)");
export const soundPath = z
  .array(z.string())
  .min(1)
  .describe('Library path from gb_list_sounds, ending with a sound, e.g. ["Mallet", "Vibraphone"]');

export const title = z.string().min(1).max(60).describe("Used as the file name; a number is added if the name is taken");
