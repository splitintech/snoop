import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { explain } from "./jxa.js";
import { type Note, toNoteNumber } from "./midi.js";
import { UI } from "./ui.js";

const run = promisify(execFile);

// Snoop: the helper is built ahead of time by `npm run build:helper` (scripts/build-helper.mjs) and is
// never compiled on the user's machine. Upstream compiled native/helper.swift with xcrun on first use.
const BINARY = process.env.SNOOP_GB_HELPER ?? fileURLToPath(new URL("../../bin/gb-helper", import.meta.url));

/** Recording is real time, so this bounds how long one call can take. */
export const MAX_RECORDING_SECONDS = 180;

async function helper(): Promise<string> {
  if (await access(BINARY).then(() => true, () => false)) return BINARY;
  throw new Error(`The GarageBand helper is missing at ${BINARY}. Run npm run build:helper (needs Xcode Command Line Tools).`);
}

async function call(request: Record<string, unknown>, timeout = 90_000): Promise<unknown> {
  const binary = await helper();
  const { tracksWindow, ...ui } = UI;
  const json = JSON.stringify({ ...request, ui, tracksWindow });
  try {
    const { stdout } = await run(binary, [json], { timeout });
    return JSON.parse(stdout);
  } catch (error) {
    const { stderr, killed } = error as { stderr?: string; killed?: boolean };
    throw new Error(killed ? "GarageBand did not respond in time. Check it for a dialog." : explain(stderr ?? String(error)));
  }
}

export interface RecordedNote {
  pitch: number;
  start: number;
  duration: number;
  velocity: number;
}

export const toRecordedNotes = (notes: Note[]): RecordedNote[] =>
  notes.map((n) => ({ pitch: toNoteNumber(n.pitch), start: n.start, duration: n.duration, velocity: n.velocity ?? 90 }));

export const setSong = (settings: { tempo?: number; masterVolume?: number }) => call({ action: "setSong", ...settings });

export const listSounds = (track: number, path: string[]) => call({ action: "listSounds", track, path });

export const setSound = (track: number, path: string[]) => call({ action: "setSound", track, path });

export const deleteTrack = (track: number, name: string) => call({ action: "deleteTrack", track, name });

export async function addTrack(sound?: string[], notes?: Note[]) {
  const recorded = notes && toRecordedNotes(notes);
  const beats = Math.max(0, ...(recorded ?? []).map((n) => n.start + n.duration));
  // Checked against the tempo before anything is added to the project.
  if (beats > 0) {
    const { tempo } = (await setSong({})) as { tempo: number };
    const seconds = (beats * 60) / tempo;
    if (seconds > MAX_RECORDING_SECONDS) {
      throw new Error(`These notes last ${Math.ceil(seconds)} s. The limit is ${MAX_RECORDING_SECONDS} s.`);
    }
  }
  return call({ action: "addTrack", path: sound, notes: recorded }, (MAX_RECORDING_SECONDS + 90) * 1000);
}
