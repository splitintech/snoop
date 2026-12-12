#!/usr/bin/env node
import { homedir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { BASS_STYLES, buildBgm, CHORD_STYLES, DRUM_PRESETS } from "./bgm.js";
import { addTrack, deleteTrack, listSounds, setSong, setSound } from "./edit.js";
import { EXPORT_FORMATS, type ExportFormat, exportSong } from "./export.js";
import { saveMidi } from "./files.js";
import { getStatus, openMidi } from "./garageband.js";
import { withLock } from "./lock.js";
import { exportLoops, LICENSE_NOTE, loopCategories, searchLoops } from "./loops.js";
import { buildMidi } from "./midi.js";
import { setMix } from "./mixer.js";
import { closeProject, saveProject } from "./project.js";
import { transport } from "./transport.js";

const OUTPUT_DIR = process.env.GARAGEBAND_MCP_DIR ?? join(homedir(), "Music", "garageband-mcp");

const note = z.object({
  pitch: z.union([z.number().int().min(0).max(127), z.string()]).describe('MIDI number or name; "C4" = 60'),
  start: z.number().min(0).max(10_000).describe("Position from the song start, in quarter notes"),
  duration: z.number().positive().max(10_000).describe("Length in quarter notes"),
  velocity: z.number().int().min(1).max(127).optional(),
});

const track = z.object({
  name: z.string(),
  program: z.number().int().min(0).max(127).optional().describe("General MIDI program, 0-based (0 piano, 33 finger bass)"),
  drums: z.boolean().optional().describe("Drum track: pitches follow the GM drum map (36 kick, 38 snare, 42 hi-hat)"),
  notes: z.array(note).min(1),
});

const program = z.number().int().min(0).max(127).optional().describe("General MIDI program, 0-based");
const steps = z.string().optional().describe('16 steps per bar: "X" accent, "x" hit, "o" ghost, "." rest');

const trackNumber = z.number().int().min(1).describe("Track number from the top, starting at 1 (see set_mix)");
const soundPath = z
  .array(z.string())
  .min(1)
  .describe('Library path from list_sounds, ending with a sound, e.g. ["Mallet", "Vibraphone"]');

const INSTRUCTIONS =
  "To change a song that is open in GarageBand, edit it in place with set_song, set_mix, set_sound, add_track " +
  "and delete_track. Do not make a new MIDI file and reopen it for that. " +
  "For a request about character, such as a sparkling or a soft sound, browse list_sounds, choose a sound that fits, " +
  "apply it with set_sound, and tell the user which one you chose.";

const reply = (text: string) => ({ content: [{ type: "text" as const, text }] });

function createServer(): McpServer {
  const server = new McpServer({ name: "garageband", version: "0.2.0" }, { instructions: INSTRUCTIONS });

  server.registerTool(
    "create_midi",
    {
      description:
        "Compose a song and save it as a MIDI file. Does not touch GarageBand; use open_in_garageband afterwards.",
      inputSchema: z.object({
        title: z.string().describe("Used as the file name"),
        tempo: z.number().min(40).max(240),
        timeSignature: z
          .tuple([z.number().int().min(1).max(32), z.union([z.literal(2), z.literal(4), z.literal(8), z.literal(16)])])
          .optional(),
        tracks: z.array(track).min(1).max(16),
      }),
    },
    async ({ title, ...song }) => reply(`Saved ${await saveMidi(OUTPUT_DIR, title, buildMidi(song))}`),
  );

  server.registerTool(
    "create_bgm",
    {
      description:
        "Make a short 4/4 backing track from a chord progression and a drum pattern, saved as a MIDI file. " +
        "Use open_in_garageband afterwards.",
      inputSchema: z.object({
        title: z.string().describe("Used as the file name"),
        tempo: z.number().min(40).max(240),
        bars: z.number().int().min(1).max(128),
        progression: z
          .array(z.string())
          .min(1)
          .describe('One entry per bar, looped to fill. e.g. ["Fmaj7", "Em7", "Dm7 G7", "Cmaj7"]'),
        swing: z.number().min(0).max(1).optional().describe("Delay of off-beat eighths; lo-fi is around 0.4"),
        chords: z
          .object({ program, style: z.enum(CHORD_STYLES).optional() })
          .optional()
          .describe("Default: electric piano, comp"),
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
    },
    async ({ title, ...options }) =>
      reply(`Saved ${await saveMidi(OUTPUT_DIR, title, buildMidi(buildBgm(options)))}`),
  );

  server.registerTool(
    "list_loop_categories",
    {
      description: "List the genres, instruments and subtypes of the installed Apple Loops and sound effects, with counts.",
      inputSchema: z.object({}),
    },
    async () => reply(JSON.stringify(loopCategories())),
  );

  server.registerTool(
    "search_loops",
    {
      description:
        "Search the installed Apple Loops, including sound effects (instrument \"Sound Effect\"). " +
        "Does not need GarageBand to be running. Loops play at their own tempo and key.",
      inputSchema: z.object({
        text: z.string().optional().describe("Words that must all appear in the loop name"),
        genre: z.string().optional(),
        instrument: z.string().optional(),
        subtype: z.string().optional().describe('e.g. "Impacts & Crashes", "Motions & Transitions"'),
        descriptors: z.array(z.string()).optional().describe("e.g. Cheerful, Dark, Intense, Relaxed, Acoustic, Electric"),
        tempoMin: z.number().optional(),
        tempoMax: z.number().optional(),
        key: z.string().optional().describe("C, C#, D ... B"),
        mode: z.enum(["major", "minor"]).optional(),
        maxSeconds: z.number().positive().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
    },
    async (query) => reply(JSON.stringify(searchLoops(query))),
  );

  server.registerTool(
    "export_loops",
    {
      description:
        "Write loops found by search_loops as 48 kHz WAV files into a folder, with an assets.json manifest. " +
        "Does not need GarageBand to be running. " + LICENSE_NOTE,
      inputSchema: z.object({
        ids: z.array(z.string().regex(/^-?\d+$/)).min(1).max(50),
        folder: z.string().describe("Absolute path of the folder to write into"),
      }),
    },
    async ({ ids, folder }) => reply(JSON.stringify({ folder, license: LICENSE_NOTE, assets: await exportLoops(ids, folder) })),
  );

  server.registerTool(
    "open_in_garageband",
    {
      description:
        "Open a MIDI file in GarageBand, creating a new project. Refuses while another project is open. " +
        "Only for starting a new song: change an open one with add_track, delete_track, set_sound and set_song.",
      inputSchema: z.object({ path: z.string().describe("Absolute path to a .mid file") }),
    },
    async ({ path }) => {
      await withLock(() => openMidi(path));
      return reply("Asked GarageBand to open the file. Check garageband_status to see whether a project appeared.");
    },
  );

  server.registerTool(
    "play",
    { description: "Play the open project from the beginning.", inputSchema: z.object({}) },
    async () => reply(JSON.stringify(await withLock(() => transport("play")))),
  );

  server.registerTool(
    "stop",
    { description: "Stop playback.", inputSchema: z.object({}) },
    async () => reply(JSON.stringify(await withLock(() => transport("stop")))),
  );

  server.registerTool(
    "set_mix",
    {
      description:
        "Set volume and stereo position of tracks in the open project, and return every track's values. " +
        "GarageBand ignores volume and pan inside MIDI files, so use this after opening. " +
        "Pass an empty list to only read. Needs Accessibility permission.",
      inputSchema: z.object({
        tracks: z.array(
          z.object({
            track: z.number().int().min(1).describe("Track number from the top, starting at 1"),
            volume: z.number().int().min(0).max(233).optional().describe("173 is the default"),
            pan: z.number().int().min(0).max(127).optional().describe("0 left, 64 center, 127 right"),
          }),
        ),
      }),
    },
    async ({ tracks }) => reply(JSON.stringify(await withLock(() => setMix(tracks)))),
  );

  server.registerTool(
    "set_song",
    {
      description:
        "Set the tempo and master volume of the open project, and return both. Pass nothing to only read. " +
        "Works while GarageBand is in the background.",
      inputSchema: z.object({
        tempo: z.number().int().min(40).max(240).optional(),
        masterVolume: z.number().int().min(0).max(127).optional(),
      }),
    },
    async (settings) => reply(JSON.stringify(await withLock(() => setSong(settings)))),
  );

  server.registerTool(
    "list_sounds",
    {
      description:
        "List GarageBand's Library for a track of the open project: the categories, or what is inside one. " +
        "Entries marked category can be opened by adding them to path; the rest are sounds. " +
        "Sounds marked needsDownload are not installed. Selects the track.",
      inputSchema: z.object({
        track: trackNumber,
        path: z.array(z.string()).optional().describe('e.g. ["Synthesizer", "Pad"]. Omit for the top level'),
      }),
    },
    async ({ track, path }) => reply(JSON.stringify(await withLock(() => listSounds(track, path ?? [])))),
  );

  server.registerTool(
    "set_sound",
    {
      description: "Change the sound of a track in the open project. The notes are kept.",
      inputSchema: z.object({ track: trackNumber, path: soundPath }),
    },
    async ({ track, path }) => reply(JSON.stringify(await withLock(() => setSound(track, path)))),
  );

  server.registerTool(
    "add_track",
    {
      description:
        "Add a software instrument track to the open project, optionally with a sound and notes. " +
        "For drums, choose a sound under Drum Kit and use GM drum pitches. " +
        "Notes are recorded in real time from the start of the song through a virtual MIDI keyboard, so this takes " +
        "as long as they last and their timing is approximate. Ask the user not to play a MIDI keyboard meanwhile.",
      inputSchema: z.object({ sound: soundPath.optional(), notes: z.array(note).min(1).optional() }),
    },
    async ({ sound, notes }) => reply(JSON.stringify(await withLock(() => addTrack(sound, notes)))),
  );

  server.registerTool(
    "delete_track",
    {
      description: "Delete a track of the open project together with its notes. Only when the user asked for it.",
      inputSchema: z.object({
        track: trackNumber,
        name: z.string().describe("The track's current name, to make sure the right one is deleted"),
      }),
    },
    async ({ track, name }) => reply(JSON.stringify(await withLock(() => deleteTrack(track, name)))),
  );

  server.registerTool(
    "export_song",
    {
      description:
        "Export the open project to an audio file in the output folder. Never overwrites. " +
        "The file includes the reverb tail after the last bar.",
      inputSchema: z.object({
        title: z.string().describe("Used as the file name"),
        format: z.enum(Object.keys(EXPORT_FORMATS) as [ExportFormat, ...ExportFormat[]]).default("wav"),
      }),
    },
    async ({ title, format }) => reply(`Exported ${await withLock(() => exportSong(OUTPUT_DIR, title, format))}`),
  );

  server.registerTool(
    "save_project",
    {
      description: "Save the project open in GarageBand to ~/Music/GarageBand. Needs Accessibility permission.",
      inputSchema: z.object({ title: z.string().optional().describe("Required the first time a project is saved") }),
    },
    async ({ title }) => reply(`Saved ${await withLock(() => saveProject(title))}`),
  );

  server.registerTool(
    "close_project",
    {
      description: "Save and close the open project, so another MIDI file can be opened. " +
        "Refuses a project that was never saved: call save_project first.",
      inputSchema: z.object({}),
    },
    async () => reply(`Saved and closed ${await withLock(closeProject)}`),
  );

  server.registerTool(
    "garageband_status",
    { description: "Report whether GarageBand is running and which project is open.", inputSchema: z.object({}) },
    async () => reply(JSON.stringify(await getStatus())),
  );

  return server;
}

serveStdio(createServer);
