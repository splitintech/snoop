import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { homedir } from "node:os";
import { promisify } from "node:util";
import { locateMpc, readCenter, openCenter } from "./software.js";
import * as z from "zod/v4";
import * as ax from "@snoop/ax";
import { audioInfo, decodeAudio, RATE, tickToSeconds, wave } from "@snoop/song";
import { midiToSong, songToMidi } from "@snoop/midi";
import { parseMidi } from "midi-file";
import { input, bounded, newFolder, title, pathField, tool } from "./common.js";
import { sessionTools, inspectPlacement } from "./session.js";
import { decompress } from "./program.js";

const run = promisify(execFile);
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const bundle = z.object({
  title,
  midi: pathField,
  partIds: z.array(z.string()).min(1).max(8).optional(),
  audio: z
    .array(z.object({ path: pathField, startSeconds: z.number().min(0).max(1200).default(0) }))
    .max(2)
    .default([]),
});
async function exportBundle(root: string, q: z.infer<typeof bundle>) {
  const source = await bounded(input(root, q.midi), 8388608);
  const song = midiToSong(source, { id: "bundle" });
  const wanted = q.partIds ?? song.parts.map((p) => p.id);
  if (
    !wanted.length ||
    wanted.length > 8 ||
    new Set(wanted).size !== wanted.length ||
    wanted.some((id) => !song.parts.some((p) => p.id === id))
  ) {
    throw new Error("Select 1–8 unique MIDI partIds. Available " + song.parts.map((p) => p.id).join(", "));
  }
  // Keep controller changes on whole-file transfers. Explicit part selection
  // uses Snoop's note representation and never silently discards excess tracks.
  const midi = q.partIds ? songToMidi(song, wanted) : source;
  const parsed = parseMidi(midi);
  const physical = parsed.tracks.filter((t) => t.some((e) => "channel" in e)).length;
  if (physical > 8) throw new Error("More than eight MIDI tracks. Choose partIds explicitly.");
  const end = parsed.tracks.reduce(
    (v, track) =>
      Math.max(
        v,
        track.reduce((sum, e) => sum + e.deltaTime, 0),
      ),
    0,
  );
  let frames = Math.max(1, Math.ceil(tickToSeconds(song, end) * RATE));
  const clips = [];
  for (const item of q.audio) {
    const path = input(root, item.path);
    const info = await audioInfo(path);
    const start = Math.round(item.startSeconds * RATE);
    frames = Math.max(frames, start + Math.round(info.seconds * RATE));
    clips.push({ path, start });
  }
  if (frames > RATE * 1200 || frames * clips.length * 4 > 2 ** 31)
    throw new Error("Bundle too long or larger than 2 GiB.");
  const folder = await newFolder(root, q.title);
  const audio = [];
  for (const { path, start } of clips) {
    const data = await decodeAudio(path);
    if (start + data.frames > frames + 1)
      throw new Error("Inexact audio duration. Convert the source to uncompressed WAV before exporting.");
    const pcm = wave(data.pcm, frames, start);
    const file: string = "audio-" + (audio.length + 1) + ".wav";
    await writeFile(join(folder, file), pcm, { flag: "wx" });
    audio.push({ file, source: basename(path), startFrame: start, frames, sha256: hash(pcm) });
  }
  await writeFile(join(folder, "sequence.mid"), midi, { flag: "wx" });
  const manifest = {
    title: q.title,
    midi: "sequence.mid",
    sha256: hash(midi),
    parts: wanted,
    conversion: q.partIds ? "Note tracks only, with tempo, meter, keys and programs" : "Original MIDI bytes",
    rate: RATE,
    frames,
    audio,
    instructions:
      "Import sequence.mid in MPC Beats. Place each stereo WAV at the project start. Leading silence is included.",
  };
  const bytes = Buffer.from(JSON.stringify(manifest, null, 2));
  await writeFile(join(folder, "manifest.json"), bytes, { flag: "wx" });
  return { folder, manifestSha256: hash(bytes), ...manifest };
}

export function system(env: NodeJS.ProcessEnv) {
  const path = resolve(env.MPC_BEATS_APP || "/Applications/MPC Beats.app");
  return {
    async status() {
      const { selected, conflict } = await locateMpc(env);
      const matches = selected ? (await ax.runningApps()).filter((a) => a.bundleId === selected.id) : [];
      const ambiguous = conflict || matches.length > 1 || !!(matches[0]?.path && matches[0].path !== selected?.path);
      return {
        installed: !!selected && !ambiguous,
        conflict: ambiguous,
        version: selected?.version ?? null,
        bundleId: ambiguous ? null : (selected?.id ?? null),
        running: !ambiguous && matches.length === 1,
        ...(!ambiguous && matches[0]?.launchedAt ? { instance: { pid: matches[0].pid, launchedAt: matches[0].launchedAt } } : {}),
      };
    },
    openCenter,
    readCenter,
    runningApps: ax.runningApps,
    setValue: ax.setValue,
    inspect: ax.inspect,
    endpoints: async () =>
      (
        await ax.callHelper<{
          inputs: {
            id: number;
            deviceId: number;
            deviceBacked: boolean;
            device: string;
            online: boolean;
            name: string;
          }[];
        }>({ command: "midiEndpoints" })
      ).inputs,
    clickMenu: ax.clickMenu,
    press: ax.press,
    pressKey: ax.pressKey,
    typeText: ax.typeText,
    measurePlayback: ax.measurePlayback,
    sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    launch: async (id: string, opts?: { activate?: boolean }) => {
      const { selected } = await locateMpc(env);
      if (!selected || selected.id !== id) throw Error("MPC selection changed.");
      await run("/usr/bin/open", [...(opts?.activate ? [] : ["-g"]), selected.path], { timeout: 30000 });
    },
    quit: ax.quit,
    windows: ax.windows,
    snapshot: ax.snapshot,
    menus: ax.menus,
    trusted: ax.isTrusted,
    audioUnits: ax.audioUnits,
    maps: [
      join(path, "Contents/Resources"),
      join(homedir(), "Library/Application Support/Akai/MPC Beats"),
      "/Library/Application Support/Akai/MPC Beats",
      "/Library/Application Support/Akai/MPC",
    ],
  };
}
async function maps(roots: string[]) {
  const found: { name: string; mpkMiniIV: boolean }[] = [];
  let visited = 0;
  async function walk(dir: string, depth: number) {
    const files = await readdir(dir, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return [];
      throw e;
    });
    for (const f of files) {
      if (++visited > 25000 || found.length >= 500) break;
      if (f.isSymbolicLink() || f.name.startsWith(".")) continue;
      const full = join(dir, f.name);
      if (f.isDirectory() && depth < 8) await walk(full, depth + 1);
      else if (
        f.isFile() &&
        (/\.(xmm|midimap|xmc)$/i.test(f.name) || (/controller|midi.?map/i.test(dir) && /\.(xml|json)$/i.test(f.name)))
      ) {
        const text = decompress(await bounded(full, 4194304)).toString();
        found.push({ name: f.name, mpkMiniIV: /mpk[\W_]*mini[\W_]*(?:iv|4)\b/i.test(f.name + " " + text) });
      }
    }
  }
  for (const dir of roots) await walk(dir, 0);
  return {
    maps: found,
    mpkMiniIV: found.some((f) => f.mpkMiniIV),
    truncated: visited > 25000 || found.length >= 500,
    activeMapping: "Verify in MPC Beats MIDI Learn.",
  };
}
export function beatsTools(root: string, sys: ReturnType<typeof system>) {
  const empty = z.object({});
  let busy = false;
  async function change(start: boolean) {
    if (busy) throw new Error("An MPC Beats operation is already in progress.");
    busy = true;
    try {
      const before = await sys.status();
      if (!before.installed || !before.bundleId) throw new Error("MPC Beats is not installed at MPC_BEATS_APP.");
      if (before.running === start) return before;
      if (start) await sys.launch(before.bundleId, { activate: true });
      else await sys.quit(before.bundleId);
      for (let attempt = 0; attempt < 60; attempt++) {
        const after = await sys.status();
        if (after.running === start) return after;
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error("Uncertain outcome. Inspect MPC Beats for a dialog before retrying.");
    } finally {
      busy = false;
    }
  }
  return [
    ...sessionTools(root, sys, async (fn) => {
      if (busy) throw Error("An MPC Beats operation is already in progress.");
      busy = true;
      try {
        return await fn();
      } finally {
        busy = false;
      }
    }),
    tool(
      "mpcbeats_status",
      "Read MPC Beats installation and running status without launching it.",
      empty,
      "read",
      sys.status,
    ),
    tool(
      "mpcbeats_launch",
      "Start the configured MPC Beats app and verify that it is running.",
      empty,
      "write",
      async () => change(true),
    ),
    tool("mpcbeats_quit", "Request a normal quit. Never dismiss a save prompt.", empty, "destructive", async () =>
      change(false),
    ),
    tool(
      "mpcbeats_export_bundle",
      "Write a new directory with at most eight MIDI parts, up to two aligned stereo WAVs and a checksummed manifest. Explicit part selection exports notes without CC or bends.",
      bundle,
      "draft",
      async (q) => exportBundle(root, q),
    ),
    tool(
      "mpcbeats_controller_map",
      "Scan local MPC mapping files for MPK mini IV support. Cannot infer the active mapping.",
      empty,
      "read",
      async () =>
        /^3\./.test((await sys.status()).version ?? "")
          ? {
              maps: [],
              mpkMiniIV: false,
              automatic: true,
              activeMapping: "Verify physical DAW preset responses in MPC 3.",
            }
          : maps(sys.maps),
    ),
    tool(
      "mpcbeats_ax_probe",
      "Measure accessible windows, menus, roles and actions in a running MPC Beats instance. Does not click or return text field contents.",
      z.strictObject({ expectedTracks: z.array(z.string().trim().min(1).max(256)).min(1).max(10).optional() }),
      "read",
      async ({ expectedTracks }) => {
        const status = await sys.status();
        const trusted = await sys.trusted();
        if (!status.running || !trusted || !status.bundleId) return { ...status, trusted, measured: false };
        const id = status.bundleId;
        const windows = await sys.windows(id);
        const menus = await sys.menus(id, { maxDepth: 1 });
        const { nodes, truncated } = await sys.snapshot(id, { maxDepth: 14, maxNodes: 5000, includeActions: true });
        const roles: Record<string, number> = Object.create(null);
        for (const n of nodes) roles[n.role] = (roles[n.role] ?? 0) + 1;
        return {
          measured: true,
          ...(expectedTracks ? { placement: truncated ? null : inspectPlacement(nodes, expectedTracks) } : {}),
          mainTitle: windows.find((w) => w.main)?.title,
          controls: nodes
            .filter((n) => ["AXPopUpButton", "AXComboBox", "AXMenuButton", "AXButton"].includes(n.role))
            .slice(0, 100)
            .map((n) => ({ path: n.path, title: n.title, description: n.description, value: n.value })),
          windows: windows.length,
          menus: menus.length,
          nodes: nodes.length,
          roles,
          truncated,
          actionable: nodes.filter((n) => n.actions?.length).length,
        };
      },
    ),
    tool(
      "akai_studio_instruments",
      "Find registered Studio Instrument Collection Audio Units and related AIR/Akai instrument candidates.",
      empty,
      "read",
      async () => {
        const units = (await sys.audioUnits()).filter((u) => u.kind === "instrument");
        const matches = units.filter((u) => /studio instrument collection/i.test(u.name + " " + u.manufacturer));
        return {
          registered: matches.length > 0,
          matches,
          candidates: units.filter((u) => /air music|akai|inmusic/i.test(u.manufacturer)),
        };
      },
    ),
  ];
}
