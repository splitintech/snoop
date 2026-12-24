// A fake GarageBand for tests. yuta-ron's modules, the GarageBand helper and @snoop/ax are replaced by
// a small model of GarageBand's state that records every call; live MIDI goes to a virtual port on a
// fake clock; fetch answers from a table. Loop search and export stay real (they read GarageBand's
// loop database and never drive the app).
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { AxError, type Target, type AxNode, type MenuItem } from "@snoop/ax";
import type { MidiBackend } from "@snoop/midi";
import { GARAGEBAND_BUNDLE } from "../config.js";
import type { Ax, Context, GarageBand } from "../context.js";
import { defaultContext } from "../context.js";
import type { Helper } from "../gb/helper.js";
import { liveMidi } from "../gb/live.js";

export interface Call {
  name: string;
  args: unknown[];
}

export interface FakeTrack {
  track: number;
  name: string;
  selected: boolean;
  muted: boolean;
  soloed: boolean;
  volume: number;
  pan: number;
}

export interface FakeState {
  trusted: boolean;
  running: boolean;
  chooser: boolean;
  documents: { name: string; modified: boolean; path: string | null }[];
  tracks: FakeTrack[];
  transport: { playing: boolean; recording: boolean; cycle: boolean; metronome: boolean; countIn: boolean; bar: number; beat: number };
  undo: string[];
  redo: string[];
  smartControls: boolean;
  nodes: AxNode[];
}

export interface FakeOptions {
  gb?: Partial<GarageBand>;
  helper?: Record<string, (payload: Record<string, unknown>) => unknown>;
  ax?: Partial<Ax>;
  fetch?: (url: string, init: RequestInit) => Response | Promise<Response>;
  state?: Partial<FakeState>;
  /** Added to the context's environment. */
  env?: NodeJS.ProcessEnv;
}

/** A real 32x32 PNG with a comment, so sips can scale it and it passes the empty-picture check. */
export function testPng(): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(32, 0);
  header.writeUInt32BE(32, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc(32 * (1 + 32 * 3), 0x80);
  for (let y = 0; y < 32; y++) rows[y * (1 + 32 * 3)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("tEXt", Buffer.from("Comment\0" + "Snoop test picture ".repeat(8), "latin1")),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export interface Fake {
  ctx: Context;
  root: string;
  state: FakeState;
  /** yuta-ron module calls (ctx.gb). */
  calls: Call[];
  /** GarageBand helper calls: action and payload. */
  helperCalls: { action: string; payload: Record<string, unknown>; timeoutMs?: number }[];
  /** @snoop/ax calls. */
  axCalls: Call[];
  /** MIDI bytes sent to the virtual port, with the fake clock's time in ms. */
  sent: { ms: number; bytes: number[] }[];
  fetches: { url: string; headers: Record<string, string> }[];
  /** Names of the ctx.gb calls, in order. */
  names(): string[];
}

const track = (n: number, name: string, selected = false): FakeTrack => ({ track: n, name, selected, muted: false, soloed: false, volume: 173, pan: 64 });

export async function fakeGarageBand(options: FakeOptions = {}): Promise<Fake> {
  const root = await mkdtemp(join(tmpdir(), "snoop-gb-test-"));
  const state: FakeState = {
    trusted: true,
    running: true,
    chooser: false,
    documents: [],
    tracks: [track(1, "Drums", true), track(2, "Bass")],
    transport: { playing: false, recording: false, cycle: false, metronome: false, countIn: true, bar: 1, beat: 1 },
    undo: ["Undo Add Track"],
    redo: [],
    smartControls: false,
    nodes: [],
    ...options.state,
  };
  const calls: Call[] = [];
  const helperCalls: Fake["helperCalls"] = [];
  const axCalls: Call[] = [];
  const sent: Fake["sent"] = [];
  const fetches: Fake["fetches"] = [];
  const states = () => state.tracks.map(({ track, name, selected, muted, soloed }) => ({ track, name, selected, muted, soloed }));
  const select = (n: number) => {
    if (!state.tracks[n - 1]) throw new Error(`There is no track ${n}.`);
    for (const t of state.tracks) t.selected = t.track === n;
  };
  const addTrack = (name: string) => {
    state.tracks.push(track(state.tracks.length + 1, name));
    select(state.tracks.length);
    state.undo.unshift("Undo New Track");
    return state.tracks.length;
  };

  const record = <T extends object>(log: Call[], answers: T): T =>
    Object.fromEntries(
      Object.entries(answers).map(([name, answer]) => [
        name,
        (...args: unknown[]) => {
          log.push({ name, args });
          return (answer as (...a: unknown[]) => unknown)(...args);
        },
      ]),
    ) as T;

  const gb = record<GarageBand>(calls, {
    getStatus: async () => ({ running: state.running, documents: state.documents }),
    openMidi: async (path: string) => {
      state.documents = [{ name: "song", modified: false, path: null }];
      return path as never;
    },
    transport: async (action) => {
      if (action === "play") state.transport = { ...state.transport, playing: true, bar: 1, beat: 1 };
      if (action === "stop") state.transport.playing = false;
      return { playing: state.transport.playing, bar: state.transport.bar, beat: state.transport.beat };
    },
    setMix: async (changes) => {
      for (const change of changes) {
        const t = state.tracks[change.track - 1];
        if (!t) throw new Error(`There is no track ${change.track}.`);
        if (change.volume !== undefined) t.volume = change.volume;
        if (change.pan !== undefined) t.pan = change.pan;
      }
      return state.tracks.map(({ track, name, volume, pan }) => ({ track, name, volume, pan }));
    },
    setSong: async (settings) => ({ tempo: settings.tempo ?? 120, masterVolume: settings.masterVolume ?? 100 }),
    listSounds: async (track, path) => ({ track, path, entries: [{ name: "Bass", category: true }] }),
    setSound: async (track, path) => ({ track, sound: path.at(-1) }),
    addTrack: async () => ({ added: addTrack("Classic Electric Piano"), tracks: states() }),
    deleteTrack: async (track, name) => ({ deleted: track, name }),
    exportSong: async (folder, title, format) => join(folder, `${title}.${format}`),
    saveProject: async (title) => join(root, `${title ?? "song"}.band`),
    closeProject: async () => {
      const path = state.documents[0]?.path ?? join(root, "song.band");
      state.documents = [];
      return path;
    },
    openFile: async (path: string) => {
      state.running = true;
      state.documents = [{ name: path.split("/").pop()!, modified: false, path }];
    },
    closeDiscarding: async () => {
      state.documents = [];
    },
    ...options.gb,
  });

  const actions: Record<string, (p: Record<string, unknown>) => unknown> = {
    "snoop.transport": (p) => {
      const t = state.transport;
      if (p.command === "continue") t.playing = true;
      if (p.command === "record") t.recording = t.playing = true;
      if (p.command === "rewind") Object.assign(t, { playing: false, recording: false, bar: 1, beat: 1 });
      if (p.command === "playhead") Object.assign(t, { playing: false, bar: p.bar, beat: 1 });
      for (const key of ["cycle", "metronome", "countIn"] as const) if (typeof p[key] === "boolean") t[key] = p[key];
      return { ...t };
    },
    "snoop.tracks": (p) => {
      if (typeof p.track === "number") select(p.track);
      for (const change of (p.changes as { track: number; mute?: boolean; solo?: boolean }[] | undefined) ?? []) {
        const t = state.tracks[change.track - 1];
        if (!t) throw new Error(`There is no track ${change.track}.`);
        if (change.mute !== undefined) t.muted = change.mute;
        if (change.solo !== undefined) t.soloed = change.solo;
      }
      return states();
    },
    "snoop.addTrack": (p) => ({ added: addTrack(p.kind === "drummer" ? "Kyle" : p.kind === "audio" ? "Audio 1" : "Classic Electric Piano"), tracks: states() }),
    "snoop.findSound": (p) => {
      if (typeof p.track === "number") select(p.track);
      return { ...(p.choose ? { chose: "Fingerstyle Bass" } : {}), results: [{ name: "Fingerstyle Bass" }, { name: "Muted Bass" }], tracks: states() };
    },
    "snoop.smartControls": (p) => {
      if (typeof p.track === "number") select(p.track);
      if (p.visible === false) {
        state.smartControls = false;
        return { visible: false };
      }
      state.smartControls = true;
      const controls = [{ name: "Cutoff", kind: "Slider", value: 0.5, min: 0, max: 1 }];
      if (typeof p.control === "string") return { visible: true, changed: { ...controls[0], value: p.value }, controls };
      return { visible: true, controls };
    },
    ...options.helper,
  };
  const helper: Helper = {
    call: async <T>(action: string, payload: Record<string, unknown> = {}, timeoutMs?: number) => {
      helperCalls.push({ action, payload, ...(timeoutMs ? { timeoutMs } : {}) });
      const answer = actions[action];
      if (!answer) throw new Error(`The fake helper has no ${action}`);
      return answer(payload) as T;
    },
  };

  const editMenu = (): MenuItem[] => [
    {
      title: "Edit",
      enabled: true,
      items: [
        { title: state.undo[0] ?? "Undo", enabled: state.undo.length > 0 },
        { title: state.redo[0] ?? "Redo", enabled: state.redo.length > 0 },
        { title: "Cut", enabled: true },
      ],
    },
  ];
  const ax = record<Ax>(axCalls, {
    isTrusted: async () => state.trusted,
    runningApps: async () => (state.running ? [{ pid: 1, name: "GarageBand", bundleId: GARAGEBAND_BUNDLE, active: true }] : []),
    launch: async () => {
      state.running = true;
    },
    quit: async () => {
      state.running = false;
    },
    appVersion: async () => "10.4.15",
    bringToFront: async () => {},
    menus: async () => [{ title: "GarageBand", enabled: true, items: [] }, ...editMenu()],
    clickMenu: async (_app: string, path: string[]) => {
      const item = path[1] ?? "";
      if (item.startsWith("Undo")) { state.redo.unshift(item.replace("Undo", "Redo")); state.undo.shift(); }
      if (item.startsWith("Redo")) { state.undo.unshift(item.replace("Redo", "Undo")); state.redo.shift(); }
      return { pressed: path };
    },
    windows: async () => [
      state.chooser
        ? { role: "AXWindow", title: "Choose a Project", childCount: 3, main: true, minimized: false, position: { x: 0, y: 0 }, size: { width: 800, height: 600 } }
        : { role: "AXWindow", title: "song - Tracks", childCount: 5, main: true, minimized: false, position: { x: 10, y: 20 }, size: { width: 1200, height: 800 } },
    ],
    snapshot: async (_app: string, opts: { path?: number[] } = {}) => {
      const prefix = opts.path ?? [];
      return { nodes: state.nodes.filter((n) => prefix.every((v, i) => n.path[i] === v)), truncated: false };
    },
    inspect: async (_app: string, target: Target) => {
      const node = state.nodes.find(n => n.path.join(".") === target.path.join("."));
      if (!node || Object.entries(target.expect ?? {}).some(([k,v]) => node[k as keyof AxNode] !== v)) throw new AxError("stale", "Element changed.");
      return { ...node, actions: node.actions ?? [], attributes: {}, settable: [] };
    },
    annotate: async (_input: string, output: string, area: { boxes: unknown[] }) => {
      await writeFile(output, testPng());
      return { output, width: 32, height: 32, boxes: area.boxes.length };
    },
    press: async (_app: string, target: { path: number[] }) => ({ path: target.path }),
    setValue: async (_app: string, target: { path: number[] }, value: string | number | boolean) => ({ path: target.path, value }),
    performAction: async (_app: string, target: { path: number[] }, action: string) => ({ path: target.path, action }),
    click: async () => ({}),
    drag: async () => {
      addTrack("Loop");
      return {};
    },
    typeText: async () => ({}),
    pressKey: async (key: string, mods: string[] = []) => {
      if (key === "n" && mods.includes("command")) state.chooser = true;
      else if (key === "return" && state.chooser) {
        state.chooser = false;
        state.documents = [{ name: "Untitled.band", modified: false, path: null }];
      }
      return {};
    },
    screenshot: async (file: string) => {
      await writeFile(file, testPng());
      return file;
    },
    runAppleScript: async () => "",
    ...options.ax,
  } as unknown as Ax);

  let clock = 0;
  const backend: MidiBackend = {
    inputs: () => [],
    outputs: () => [],
    openOutput: () => {
      throw new Error("no outputs");
    },
    openVirtualOutput: () => ({ send: (bytes) => void sent.push({ ms: clock, bytes: [...bytes] }), close: () => {} }),
    openInput: () => {
      throw new Error("no inputs");
    },
    openVirtualInput: () => {
      throw new Error("no inputs");
    },
  };
  const midi = liveMidi({ backend, now: () => clock, wait: async (ms) => void (clock += ms) });

  const fetchFake = (async (url: string | URL | Request, init: RequestInit = {}) => {
    const href = String(url);
    fetches.push({ url: href, headers: Object.fromEntries(new Headers(init.headers).entries()) });
    if (!options.fetch) throw new Error(`The fake fetch has no answer for ${href}`);
    const res = await options.fetch(href, init);
    Object.defineProperty(res, "url", { value: href });
    return res;
  }) as typeof fetch;

  const real = defaultContext({ GARAGEBAND_MCP_DIR: root, ...options.env });
  return {
    ctx: { ...real, root, gb, helper, ax, midi, fetch: fetchFake, sleep: async () => {} },
    root,
    state,
    calls,
    helperCalls,
    axCalls,
    sent,
    fetches,
    names: () => calls.map((c) => c.name),
  };
}
