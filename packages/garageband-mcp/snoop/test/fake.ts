// A fake GarageBand for tests: it records each call and answers the way yuta-ron's modules do.
// Loop search and export stay real (they read GarageBand's loop database and never drive the app).
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context, GarageBand } from "../context.js";
import { defaultContext } from "../context.js";

export interface Call {
  name: keyof GarageBand;
  args: unknown[];
}

export interface Fake {
  ctx: Context;
  calls: Call[];
  root: string;
  /** Names of the GarageBand calls, in order. */
  names(): string[];
}

export async function fakeGarageBand(overrides: Partial<GarageBand> = {}): Promise<Fake> {
  const root = await mkdtemp(join(tmpdir(), "snoop-gb-test-"));
  const calls: Call[] = [];
  const tracks = [
    { track: 1, name: "Drums", volume: 173, pan: 64 },
    { track: 2, name: "Bass", volume: 173, pan: 64 },
  ];
  let documents: { name: string; modified: boolean; path: string | null }[] = [];

  const answers: GarageBand = {
    getStatus: async () => ({ running: true, documents }),
    openMidi: async () => {
      documents = [{ name: "song", modified: false, path: null }];
    },
    transport: async (action) => ({ action, playing: action === "play" }) as never,
    setMix: async (changes) => {
      for (const change of changes) Object.assign(tracks[change.track - 1] ?? {}, change);
      return tracks.map((t) => ({ ...t }));
    },
    setSong: async (settings) => ({ tempo: settings.tempo ?? 120, masterVolume: settings.masterVolume ?? 100 }),
    listSounds: async (track, path) => ({ track, path, entries: [{ name: "Bass", category: true }] }),
    setSound: async (track, path) => ({ track, sound: path.at(-1) }),
    addTrack: async () => ({ track: 3 }),
    deleteTrack: async (track, name) => ({ deleted: track, name }),
    exportSong: async (folder, title, format) => join(folder, `${title}.${format}`),
    saveProject: async (title) => join(root, `${title ?? "song"}.band`),
    closeProject: async () => join(root, "song.band"),
    ...overrides,
  };

  const gb = Object.fromEntries(
    Object.entries(answers).map(([name, answer]) => [
      name,
      (...args: unknown[]) => {
        calls.push({ name: name as keyof GarageBand, args });
        return (answer as (...a: unknown[]) => unknown)(...args);
      },
    ]),
  ) as unknown as GarageBand;

  const real = defaultContext({ GARAGEBAND_MCP_DIR: root });
  return {
    ctx: { ...real, root, gb, sleep: async () => {} },
    calls,
    root,
    names: () => calls.map((c) => c.name),
  };
}
