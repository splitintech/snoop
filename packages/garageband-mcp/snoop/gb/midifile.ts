// Reading a MIDI file a client points at, into a Snoop song.
import { readFile, stat } from "node:fs/promises";
import { extname } from "node:path";
import { midiToSong } from "@snoop/midi";
import type { MidiPart, Song } from "@snoop/song";
import { inputFile } from "../config.js";
import type { SequenceEvent, TempoPoint } from "./music.js";

export const MIDI_MAX_BYTES = 5 * 1024 * 1024;

export async function readMidiFile(root: string, path: string): Promise<{ file: string; song: Song }> {
  const file = inputFile(root, path);
  if (![".mid", ".midi"].includes(extname(file).toLowerCase())) throw new Error(`Not a MIDI file: ${path}`);
  if ((await stat(file)).size > MIDI_MAX_BYTES)
    throw new Error(`${path} is larger than ${MIDI_MAX_BYTES / 1024 / 1024} MB.`);
  return { file, song: midiToSong(new Uint8Array(await readFile(file)), { id: "imported", title: "Imported" }) };
}

export const midiParts = (song: Song) => song.parts.filter((p): p is MidiPart => p.kind === "midi");

/** A part by its number from 1, as gb_midi_info lists them. */
export function partAt(song: Song, part: number): MidiPart {
  const parts = midiParts(song);
  const found = parts[part - 1];
  if (!found) throw new Error(`There is no part ${part}; the file has ${parts.length}. gb_midi_info lists them.`);
  return found;
}

/** The song's tempo changes as a tempo map for gb_play_sequence and gb_record_notes_to_new_track. */
export const tempoMapOf = (song: Song): TempoPoint[] =>
  song.tempos.map((t) => ({ beat: t.tick / song.ppq, bpm: t.bpm }));

/** Controllers precede notes on the same tick. Invert bendBytes to retain all 14 bits. */
export const eventsOf = (song: Song, part: MidiPart): SequenceEvent[] => [
  ...(part.expression ?? []).map((event) => ({
    startBeat: event.tick / song.ppq,
    durationBeats: 1 / song.ppq,
    channel: part.channel + 1,
    ...(event.type === "cc"
      ? { cc: { controller: event.controller, value: event.value } }
      : { bend: { value: (event.value + 8192) / 8191.5 - 1 } }),
  })),
  ...part.notes.map((n) => ({
    note: n.pitch,
    startBeat: n.tick / song.ppq,
    durationBeats: Math.max(n.duration, 1) / song.ppq,
    velocity: Math.max(1, n.velocity),
    channel: part.channel + 1,
  })),
];
