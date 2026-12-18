// gb.play: notes, chords, sequences, CC and pitch bend played live into GarageBand through Snoop's
// virtual MIDI source, and performances recorded into a new track.
// Ported from visualfart/garageband-mcp src/tools/{compose,import}.ts at
// 832e59fbf7738a69da63c415b8bd77ba874f359f (MIT): easymidi is replaced by @snoop/midi, and recording
// goes through the GarageBand helper, which keeps the notes in time with GarageBand's count-in.
import type { TimedMessage } from "@snoop/midi";
import * as z from "zod/v4";
import { MAX_RECORDING_SECONDS } from "../../src/edit.js";
import type { Context } from "../context.js";
import { eventsOf, midiParts, partAt, readMidiFile, tempoMapOf } from "../gb/midifile.js";
import { compileSequence, mergeLayers, noteValue, parseNote, sequenceEvent, sequenceLengthBeats, songLayer, tempoPoint } from "../gb/music.js";
import type { TrackState } from "./tracks.js";
import { requireNoDialog, requireProject, requireTrusted } from "../gb/state.js";
import { defineTool, type ToolDefinition } from "../registry.js";
import { soundPath } from "../schemas.js";

const MAX_PLAY_SECONDS = 600;
const channel = z.number().int().min(1).max(16).default(1).describe("MIDI channel 1-16");
const velocity = z.number().int().min(1).max(127).default(100);
const SELECTED = "It sounds on the software instrument track selected in GarageBand; nothing is recorded.";

const lengthOf = (messages: TimedMessage[]) => messages.at(-1)?.seconds ?? 0;

export function playTools(ctx: Context): ToolDefinition[] {
  const checkTarget = async () => {
    await requireTrusted(ctx);
    const read = async () => {
      const project = await requireProject(ctx);
      await requireNoDialog(ctx);
      const selected = (await ctx.helper.call<TrackState[]>("snoop.tracks")).filter(t=>t.selected);
      if (selected.length !== 1) throw new Error("Select exactly one software instrument track before playing MIDI.");
      const {track, name} = selected[0]!;
      return JSON.stringify([project.name, project.path, track, name]);
    };
    if (await read() !== await read()) throw new Error("GarageBand project or selected track changed. Read gb_list_tracks again.");
  };
  const playAll = async (messages: TimedMessage[]) => {
    if (lengthOf(messages) > MAX_PLAY_SECONDS) throw new Error(`That plays for ${Math.ceil(lengthOf(messages))} s; the limit is ${MAX_PLAY_SECONDS} s. Play one part, or fewer bars.`);
    await checkTarget();
    const ending = await ctx.midi.play(messages);
    return { ending, seconds: Math.round(lengthOf(messages) * 100) / 100, notes: messages.filter((m) => (m.bytes[0]! & 0xf0) === 0x90).length };
  };

  return [
    defineTool({
      name: "gb_play_notes",
      description: `Play notes one after another into GarageBand, to audition a sound or a phrase. ${SELECTED} Stop early with gb_all_notes_off.`,
      input: z.object({
        notes: z.array(noteValue).min(1).max(64),
        durationMs: z.number().int().min(20).max(10_000).default(500).describe("Length of each note"),
        gapMs: z.number().int().min(0).max(10_000).default(0).describe("Silence between notes"),
        velocity,
        channel,
      }),
      risk: "write", ui: true,
      handler: async ({ notes, durationMs, gapMs, velocity: v, channel: ch }) => {
        const messages: TimedMessage[] = [];
        notes.map(parseNote).forEach((pitch, i) => {
          const start = (i * (durationMs + gapMs)) / 1000;
          messages.push({ seconds: start, bytes: [0x90 | (ch - 1), pitch, v] }, { seconds: start + durationMs / 1000, bytes: [0x80 | (ch - 1), pitch, 0] });
        });
        return playAll(messages.sort((a, b) => a.seconds - b.seconds || (a.bytes[0]! & 0xf0) - (b.bytes[0]! & 0xf0)));
      },
    }),

    defineTool({
      name: "gb_play_chord",
      description: `Play several notes at once into GarageBand. ${SELECTED}`,
      input: z.object({
        notes: z.array(noteValue).min(1).max(16).describe('Such as ["C4", "E4", "G4"]'),
        durationMs: z.number().int().min(20).max(10_000).default(800),
        velocity,
        channel,
      }),
      risk: "write", ui: true,
      handler: async ({ notes, durationMs, velocity: v, channel: ch }) => {
        const pitches = notes.map(parseNote);
        return playAll([
          ...pitches.map((p) => ({ seconds: 0, bytes: [0x90 | (ch - 1), p, v] })),
          ...pitches.map((p) => ({ seconds: durationMs / 1000, bytes: [0x80 | (ch - 1), p, 0] })),
        ]);
      },
    }),

    defineTool({
      name: "gb_play_sequence",
      description:
        "Play a beat-grid sequence live into GarageBand: notes, chords, CC and pitch-bend ramps, with tempo changes. Give events, or layers " +
        `(drums, bass, …) that are merged. GarageBand plays all live MIDI on the one selected track, so layers are heard on one sound; to ` +
        `keep them apart, record each with gb_record_notes_to_new_track. ${SELECTED}`,
      input: z.object({
        tempo: z.number().min(40).max(240).default(120),
        tempoMap: z.array(tempoPoint).optional().describe("Tempo changes and ramps"),
        events: z.array(sequenceEvent).min(1).optional(),
        layers: z.array(songLayer).min(1).optional(),
      }),
      risk: "write", ui: true,
      handler: async ({ tempo, tempoMap, events, layers }) => {
        if (!events === !layers) throw new Error("Give either events or layers.");
        const all = events ?? mergeLayers(layers!);
        return { ...(await playAll(compileSequence(all, tempo, tempoMap))), beats: sequenceLengthBeats(all) };
      },
    }),

    defineTool({
      name: "gb_play_midi_file",
      description: `Play a MIDI file live into GarageBand, all parts or one (numbers from gb_midi_info), at the file's own tempo. ${SELECTED}`,
      input: z.object({
        path: z.string().describe("A .mid file: a name inside the output folder or an absolute path"),
        part: z.number().int().min(1).optional(),
      }),
      risk: "write", ui: true,
      handler: async ({ path, part }) => {
        const { file, song } = await readMidiFile(ctx.root, path);
        const events = part ? eventsOf(song, partAt(song, part)) : midiParts(song).flatMap((p) => eventsOf(song, p));
        if (!events.length) throw new Error(`${path} has no notes${part ? ` in part ${part}` : ""}.`);
        return { file, ...(await playAll(compileSequence(events, song.tempos[0]!.bpm, tempoMapOf(song)))) };
      },
    }),

    defineTool({
      name: "gb_send_cc",
      description:
        "Send one control change to GarageBand's selected track: 1 mod wheel, 64 sustain (127 on, 0 off), 74 filter cutoff on some synths. For " +
        "ramps over time, put cc events in gb_play_sequence.",
      input: z.object({ controller: z.number().int().min(0).max(127), value: z.number().int().min(0).max(127), channel }),
      risk: "write", ui: true,
      handler: async ({ controller, value, channel: ch }) => {
        await checkTarget();
        ctx.midi.output().controlChange(ch - 1, controller, value);
        return { sent: { controller, value, channel: ch } };
      },
    }),

    defineTool({
      name: "gb_pitch_bend",
      description: "Set the pitch bend of GarageBand's selected track: -1 full down, 0 centre, 1 full up (the sound sets the range, usually ±2 semitones). Return it to 0 afterwards.",
      input: z.object({ value: z.number().min(-1).max(1), channel }),
      risk: "write", ui: true,
      handler: async ({ value, channel: ch }) => {
        await checkTarget();
        ctx.midi.output().pitchBend(ch - 1, value);
        return { sent: { bend: value, channel: ch } };
      },
    }),

    defineTool({
      name: "gb_record_notes_to_new_track",
      description:
        "Record a performance into a new software instrument track of the open project, in time with GarageBand's count-in: beat-grid events " +
        "(notes, chords, CC and pitch-bend ramps, with an optional tempo map for expressive timing), or one part of a MIDI file. Events are " +
        "placed at the project's tempo; set it first with gb_set_project_settings. Takes as long as the performance (at most 180 seconds). " +
        "Ask the user not to play a MIDI keyboard meanwhile.",
      input: z.object({
        events: z.array(sequenceEvent).min(1).optional(),
        tempoMap: z.array(tempoPoint).optional().describe("Expressive tempo changes; GarageBand's grid stays at the project tempo"),
        file: z.string().optional().describe("Instead of events: a .mid file inside the output folder or an absolute path"),
        part: z.number().int().min(1).optional().describe("With file: the part to record (numbers from gb_midi_info)"),
        sound: soundPath.optional().describe("A Library path for the new track, from gb_list_sounds"),
      }),
      risk: "write",
      ui: true,
      handler: async ({ events, tempoMap, file, part, sound }) => {
        if (!events === !file) throw new Error("Give either events or a MIDI file.");
        await requireProject(ctx);
        const { tempo } = (await ctx.gb.setSong({})) as { tempo: number };
        let timed: TimedMessage[];
        let warning: string | undefined;
        if (events) {
          timed = compileSequence(events, tempo, tempoMap);
        } else {
          if (part === undefined) throw new Error("Give the part of the MIDI file to record (gb_midi_info lists them).");
          const { song } = await readMidiFile(ctx.root, file!);
          timed = compileSequence(eventsOf(song, partAt(song, part)), song.tempos[0]!.bpm, tempoMapOf(song));
          if (Math.round(song.tempos[0]!.bpm) !== tempo) {
            warning = `The file is at ${song.tempos[0]!.bpm} BPM and the project at ${tempo} BPM, so the notes will not sit on GarageBand's grid.`;
          }
        }
        const seconds = lengthOf(timed);
        if (seconds > MAX_RECORDING_SECONDS) throw new Error(`This lasts ${Math.ceil(seconds)} s. The limit is ${MAX_RECORDING_SECONDS} s.`);
        const result = await ctx.helper.call<Record<string, unknown>>(
          "snoop.addTrack",
          { kind: "software", timed, ...(sound ? { path: sound } : {}) },
          (seconds + 120) * 1000,
        );
        return { ...result, seconds: Math.round(seconds * 100) / 100, ...(warning ? { warning } : {}) };
      },
    }),
  ];
}
