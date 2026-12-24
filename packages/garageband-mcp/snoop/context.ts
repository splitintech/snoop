// Everything a tool needs from the outside world, gathered in one object so tests can replace it.
// The defaults are yuta-ron's GarageBand modules (src/), the GarageBand helper with Snoop's actions,
// @snoop/ax for menus, windows, screenshots and pointer events, and @snoop/midi for live MIDI.
import { publicDownload } from "./gb/download.js";
import { recognize } from "./gb/tab.js";
import * as ax from "@snoop/ax";
import { addTrack, deleteTrack, listSounds, setSong, setSound } from "../src/edit.js";
import { exportSong } from "../src/export.js";
import { getStatus, openMidi } from "../src/garageband.js";
import { exportLoops, loopCategories, searchLoops } from "../src/loops.js";
import { setMix } from "../src/mixer.js";
import { closeProject, saveProject } from "../src/project.js";
import { transport } from "../src/transport.js";
import { outputRoot } from "./config.js";
import { closeDiscarding, openFile } from "./gb/app.js";
import { gbHelper, type Helper } from "./gb/helper.js";
import { type LiveMidi, liveMidi } from "./gb/live.js";

export interface GarageBand {
  getStatus: typeof getStatus;
  openMidi: typeof openMidi;
  transport: typeof transport;
  setMix: typeof setMix;
  setSong: typeof setSong;
  listSounds: typeof listSounds;
  setSound: typeof setSound;
  addTrack: typeof addTrack;
  deleteTrack: typeof deleteTrack;
  exportSong: typeof exportSong;
  saveProject: typeof saveProject;
  closeProject: typeof closeProject;
  openFile: typeof openFile;
  closeDiscarding: typeof closeDiscarding;
}

export interface Loops {
  searchLoops: typeof searchLoops;
  loopCategories: typeof loopCategories;
  exportLoops: typeof exportLoops;
}

/** The parts of @snoop/ax the GarageBand tools use. */
export type Ax = Pick<
  typeof ax,
  | "audioUnits"
  | "measurePlayback"
  | "isTrusted"
  | "runningApps"
  | "launch"
  | "quit"
  | "appVersion"
  | "bringToFront"
  | "menus"
  | "clickMenu"
  | "windows"
  | "snapshot"
  | "inspect"
  | "annotate"
  | "press"
  | "setValue"
  | "performAction"
  | "click"
  | "drag"
  | "typeText"
  | "pressKey"
  | "screenshot"
  | "runAppleScript"
>;

export interface Context {
  /** Where every file a tool writes goes (GARAGEBAND_MCP_DIR, default ~/Music/Snoop/garageband). */
  root: string;
  env: NodeJS.ProcessEnv;
  gb: GarageBand;
  loops: Loops;
  /** The GarageBand helper, for Snoop's actions (snoop/native/actions.swift). */
  helper: Helper;
  ax: Ax;
  midi: LiveMidi;
  ocr: typeof recognize;
  fetch: typeof publicDownload;
  /** Waits; replaced by a no-op in tests. */
  sleep(ms: number): Promise<void>;
}

export function defaultContext(env: NodeJS.ProcessEnv = process.env): Context {
  return {
    root: outputRoot(env),
    env,
    gb: { getStatus, openMidi, transport, setMix, setSong, listSounds, setSound, addTrack, deleteTrack, exportSong, saveProject, closeProject, openFile, closeDiscarding },
    loops: { searchLoops, loopCategories, exportLoops },
    helper: gbHelper(env),
    ax,
    ocr: recognize,
    midi: liveMidi(),
    fetch: publicDownload,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}
