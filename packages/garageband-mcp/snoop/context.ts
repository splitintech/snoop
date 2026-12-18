// Everything a tool needs from the outside world, gathered in one object so tests can replace it.
// The defaults are yuta-ron's GarageBand modules (src/), which drive GarageBand through JXA and the
// prebuilt Swift helper.
import { addTrack, deleteTrack, listSounds, setSong, setSound } from "../src/edit.js";
import { exportSong } from "../src/export.js";
import { getStatus, openMidi } from "../src/garageband.js";
import { exportLoops, loopCategories, searchLoops } from "../src/loops.js";
import { setMix } from "../src/mixer.js";
import { closeProject, saveProject } from "../src/project.js";
import { transport } from "../src/transport.js";
import { outputRoot } from "./config.js";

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
}

export interface Loops {
  searchLoops: typeof searchLoops;
  loopCategories: typeof loopCategories;
  exportLoops: typeof exportLoops;
}

export interface Context {
  /** Where every file a tool writes goes (GARAGEBAND_MCP_DIR, default ~/Music/Snoop/garageband). */
  root: string;
  env: NodeJS.ProcessEnv;
  gb: GarageBand;
  loops: Loops;
  /** Waits; replaced by a no-op in tests. */
  sleep(ms: number): Promise<void>;
}

export function defaultContext(env: NodeJS.ProcessEnv = process.env): Context {
  return {
    root: outputRoot(env),
    env,
    gb: { getStatus, openMidi, transport, setMix, setSong, listSounds, setSound, addTrack, deleteTrack, exportSong, saveProject, closeProject },
    loops: { searchLoops, loopCategories, exportLoops },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}
