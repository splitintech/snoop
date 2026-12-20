import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { join, resolve, basename, extname } from "node:path";
import * as z from "zod/v4";
import {
  below,
  choosePopup,
  flattenMenus,
  labelMatches,
  noDialogs,
  normalizeLabel,
  onlyNode,
  targetOf,
  type AxNode,
} from "@snoop/ax";
import { parseMidi } from "midi-file";
import { midiToSong } from "@snoop/midi";
import { decodeAudio, RATE } from "@snoop/song";
import type { system } from "./beats.js";
import { tool, input, bounded, pathField } from "./common.js";

type System = ReturnType<typeof system>;
const label = z.string().trim().min(1).max(256);
const session = {
  windowTitle: label.describe("Exact foreground MPC Beats project window title from mpcbeats_ax_probe"),
};
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const manifest = z.object({
  midi: z.literal("sequence.mid"),
  sha256: digest,
  rate: z.literal(RATE),
  frames: z
    .int()
    .positive()
    .max(RATE * 1200),
  parts: z.array(label).min(1).max(8),
  audio: z
    .array(
      z.object({ file: z.string(), sha256: digest, frames: z.int().positive(), startFrame: z.int().nonnegative() }),
    )
    .max(2),
});

async function checkedFile(path: string, limit: number, expected?: string) {
  if (!(await lstat(path)).isFile() || /[\r\n\0]/.test(path)) throw Error("Expected a regular, unlinked file.");
  const bytes = await bounded(path, limit);
  if (expected && sha(bytes) !== expected) throw Error("Source hash mismatch for " + basename(path));
  return bytes;
}
async function bundleFiles(root: string, folder: string, manifestSha256: string) {
  const parent = await realpath(root);
  const requested = resolve(root, folder);
  if (!(await lstat(requested)).isDirectory()) throw Error("Expected an unlinked bundle directory.");
  const directory = await realpath(requested);
  if (directory !== join(parent, basename(requested)))
    throw Error("Only a direct child of the Akai workspace can be imported.");
  const path = join(directory, "manifest.json");
  const b = manifest.parse(JSON.parse((await checkedFile(path, 1048576, manifestSha256)).toString()));
  const files = [
    { name: b.midi, hash: b.sha256 },
    ...b.audio.map((a, i) => {
      if (a.file !== "audio-" + (i + 1) + ".wav" || a.frames !== b.frames || a.startFrame >= b.frames)
        throw Error("Invalid bundle audio metadata.");
      return { name: a.file, hash: a.sha256 };
    }),
  ];
  const verify = async () => {
    await checkedFile(path, 1048576, manifestSha256);
    for (const f of files) await checkedFile(join(directory, f.name), 256 * 1024 * 1024, f.hash);
  };
  await verify();
  const bytes = await checkedFile(join(directory, b.midi), 8388608, b.sha256);
  const parts = midiToSong(bytes, { id: "import" }).parts;
  if (parts.length !== b.parts.length || new Set(b.parts).size !== parts.length)
    throw Error("MIDI part count changed.");
  const tracks = parseMidi(bytes).tracks.filter((t) => t.some((e) => e.type === "noteOn" && e.velocity > 0));
  if (!tracks.length || tracks.length > 8) throw Error("Expected one to eight MIDI tracks.");
  for (const a of b.audio) {
    const audio = await decodeAudio(join(directory, a.file));
    if (audio.frames !== b.frames || audio.pcm.subarray(0, a.startFrame * 4).some((v) => v !== 0))
      throw Error("Audio is not aligned to the manifest.");
  }
  return { directory, files, verify, parts: b.parts.length, frames: b.frames };
}

// The WAV offset is baked into its PCM. All imported clips must start at
// bar 1, beat 1, tick 0. Never use a browser row or the global playhead.
export function inspectPlacement(nodes: AxNode[], names: string[]) {
  const timeline = onlyNode(
    nodes.filter(
      (n) =>
        ["AXGroup", "AXOutline", "AXTable", "AXScrollArea"].includes(n.role) &&
        ["Arrangement", "Timeline", "Track View", "Arrange"].some((s) => labelMatches(n, s)),
    ),
    "arrangement timeline",
  );
  const rows = nodes.filter((n) => n.role === "AXRow" && below(timeline, n));
  const used = new Set<AxNode>();
  return names.map((name) => {
    const matches = (n: AxNode) => labelMatches(n, name) || labelMatches(n, name + ".wav");
    const row = onlyNode(
      rows.filter(
        (r) =>
          matches(r) ||
          nodes.some((n) => below(r, n) && ["AXTextField", "AXStaticText", "AXCell"].includes(n.role) && matches(n)),
      ),
      "arrangement row for " + name,
    );
    if (used.has(row) || rows.some((r) => below(row, r))) throw Error("Ambiguous arrangement row.");
    used.add(row);
    const start = onlyNode(
      nodes.filter((n) => below(row, n) && ["Start", "Clip Start", "Start Position"].some((s) => labelMatches(n, s))),
      "clip start for " + name,
    );
    if (typeof start.value !== "string" || !/^0*1([.:|])0*1\1(?:0*1\1)?0+$/.test(start.value.trim()))
      throw Error("Clip must start at bar one for " + name);
    return { name, start: start.value };
  });
}

async function connection(sys: System, windowTitle: string) {
  const status = await sys.status(),
    app = status.bundleId;
  if (!status.installed || !status.running || !app || !(await sys.trusted()))
    throw Error("Launch MPC Beats and grant Accessibility first.");
  const active = async () => {
    const matches = (await sys.runningApps()).filter((a) => a.bundleId === app);
    if (matches.length !== 1 || !matches[0]!.active)
      throw Error("Bring only the intended MPC Beats instance to the front.");
    return matches[0]!.pid;
  };
  const pid = await active();
  const read = async (dialog = false, title = windowTitle) => {
    if ((await active()) !== pid) throw Error("MPC Beats process changed.");
    const windows = (await sys.windows(app)).filter((w) => w.main && !w.minimized);
    if (windows.length !== 1 || windows[0]!.title !== title) throw Error("MPC Beats project changed.");
    const { nodes, truncated } = await sys.snapshot(app, { maxDepth: 32, maxNodes: 5000, includeActions: true });
    if (truncated) throw Error("Incomplete MPC Beats snapshot.");
    if (!dialog) noDialogs(nodes);
    return nodes;
  };
  const waitFor = async <T>(fn: () => Promise<T | undefined>, what: string) => {
    for (let i = 0; i < 20; i++) {
      const x = await fn();
      if (x !== undefined) return x;
      await sys.sleep(100);
    }
    throw Error("Cannot confirm " + what);
  };
  const press = (n: AxNode) => sys.press(app, targetOf(n));
  await read();
  return { app, pid, active, read, press, waitFor };
}
type Link = Awaited<ReturnType<typeof connection>>;
const buttons = (nodes: AxNode[], label: string) =>
  nodes.filter((n) => n.role === "AXButton" && labelMatches(n, label));
const textOf = (n: AxNode) => [n.title, n.description, n.value].filter((x) => typeof x === "string").join(" ");
const pressed = (n: AxNode) => n.value === true || n.value === 1 || n.value === "1" || n.selected === true;

// Standard macOS panels only. Never accept replacement, save or unrelated dialogs.
async function openFile(sys: System, link: Link, file: string, native: boolean) {
  const { app, read, waitFor, press } = link;
  const names = native
    ? ["open", "open project"]
    : file.endsWith(".mid")
      ? ["import midi", "import midi file", "import"]
      : ["import audio", "import sample", "import"];
  const entries = flattenMenus(await sys.menus(app, { topMenu: "File" })).filter(
    (m) => m.enabled && m.path[0] === "File",
  );
  const candidates = names
    .map((s) => entries.filter((m) => normalizeLabel(m.path.at(-1)!).replace(/\.\.\.$/, "") === s))
    .find((ms) => ms.length);
  if (!candidates || candidates.length !== 1) throw Error("No unambiguous File menu operation. Use supervised import.");
  await read();
  await sys.clickMenu(app, candidates[0]!.path);
  const panel = async () => {
    const nodes = await read(true);
    const sheets = nodes.filter((n) => n.role === "AXSheet" || n.subrole === "AXDialog");
    if (!sheets.length) return;
    const sheet = onlyNode(sheets, "file sheet");
    const controls = nodes.filter((n) => below(sheet, n));
    if (buttons(controls, "Save").length || buttons(controls, "Replace").length)
      throw Error("Refusing a save or replace dialog.");
    const confirm = [...buttons(controls, "Open"), ...buttons(controls, "Import")];
    if (confirm.length !== 1 || !buttons(controls, "Cancel").length) throw Error("Unexpected file panel.");
    return { sheet, controls };
  };
  const initial = await waitFor(panel, "open panel");
  await sys.pressKey("g", ["cmd", "shift"], { app });
  const field = () =>
    read(true).then((nodes) => {
      const focused = nodes.filter((n) => n.role === "AXTextField" && n.focused);
      const go = nodes.filter((n) => /go to (the )?folder/i.test(textOf(n)) || labelMatches(n, "Go"));
      if (!go.length || !focused.length) return;
      if (nodes.some((n) => n.role === "AXButton" && ["Save", "Replace"].some((s) => labelMatches(n, s))))
        throw Error("Unexpected file dialog.");
      const f = onlyNode(focused, "Go to Folder field");
      if (!below(initial.sheet, f) && !nodes.some((n) => n.role === "AXSheet" && below(n, f)))
        throw Error("Unrelated input field.");
      return f;
    });
  await waitFor(field, "Go to Folder field");
  await sys.pressKey("a", ["cmd"], { app });
  if (!(await field())) throw Error("File field changed.");
  await sys.typeText(file, { app });
  await waitFor(async () => ((await field())?.value === file ? true : undefined), "exact file path");
  await sys.pressKey("return", [], { app });
  const selected = await waitFor(async () => {
    const p = await panel();
    if (!p) return;
    const chosen = p.controls.some(
      (n) =>
        n.selected &&
        (labelMatches(n, basename(file)) || p.controls.some((c) => below(n, c) && labelMatches(c, basename(file)))),
    );
    if (!chosen) return;
    return onlyNode([...buttons(p.controls, "Open"), ...buttons(p.controls, "Import")], "file confirmation");
  }, "the selected file");
  await press(selected);
}
async function mutate<T>(fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (e) {
    throw Error("Uncertain MPC Beats action. Inspect the project before retrying. " + (e as Error).message);
  }
}
export function sessionTools(root: string, sys: System, exclusive: (run: () => Promise<unknown>) => Promise<unknown>) {
  return [
    tool(
      "mpcbeats_activate_mapping",
      "Select an exact MPK mini IV preset on the exposed MIDI Learn mapping popup and verify the selection.",
      z.strictObject({ ...session, mapping: label.regex(/mpk[ _-]*mini[ _-]*(iv|4)\b/i), expected: label }),
      "write",
      (q) =>
        exclusive(async () => {
          const link = await connection(sys, q.windowTitle);
          const slot = async () =>
            onlyNode(
              (await link.read()).filter(
                (n) =>
                  ["AXPopUpButton", "AXComboBox", "AXMenuButton"].includes(n.role) &&
                  /midi learn|controller map|midi map|midi preset/i.test(textOf(n)),
              ),
              "MIDI Learn preset selector",
            );
          const current = await slot();
          if (current.value !== q.expected) throw Error("Current mapping changed.");
          if (current.value === q.mapping) return { mapping: q.mapping, alreadySelected: true };
          return mutate(async () => {
            await choosePopup(
              {
                read: () => link.read(),
                wait: sys.sleep,
                press: async (target) => {
                  if (target.expect?.role !== "AXMenuItem" && (await slot()).value !== q.expected)
                    throw Error("Mapping changed.");
                  return sys.press(link.app, target);
                },
              },
              current,
              [q.mapping],
            );
            await link.waitFor(async () => ((await slot()).value === q.mapping ? true : undefined), "active mapping");
            return { mapping: q.mapping, verified: true };
          });
        }),
    ),
    tool(
      "mpcbeats_import_bundle",
      "Import a verified MIDI and WAV bundle through native File dialogs in a fresh visible session. Require new visible track names and rehash sources.",
      z.strictObject({
        ...session,
        folder: pathField,
        manifestSha256: digest,
        confirmFreshProject: z.literal(true),
        verifyPlacement: z.boolean().default(false),
        midiTracks: z.array(label).min(1).max(8),
      }),
      "destructive",
      (q) =>
        exclusive(async () => {
          const b = await bundleFiles(root, q.folder, q.manifestSha256);
          if (q.midiTracks.length !== b.parts || new Set(q.midiTracks.map(normalizeLabel)).size !== b.parts)
            throw Error("Identify every MIDI part by its unique visible track name.");
          const link = await connection(sys, q.windowTitle);
          const steps = b.files.map((f, i) => ({
            file: join(b.directory, f.name),
            names: i ? [basename(f.name, ".wav")] : q.midiTracks,
          }));
          const visible = (rows: AxNode[], name: string) =>
            rows.some(
              (n) =>
                ["AXStaticText", "AXTextField", "AXRow", "AXCell"].includes(n.role) &&
                (labelMatches(n, name) || labelMatches(n, name + ".wav")),
            );
          const before = await link.read();
          const all = steps.flatMap((s) => s.names);
          if (
            new Set(all.map((s) => normalizeLabel(s).replace(/[.]wav$/, ""))).size !== all.length ||
            all.some((s) => visible(before, s))
          )
            throw Error("Use an empty project with unique track names.");
          if (q.verifyPlacement) inspectPlacement(before, []);
          return mutate(async () => {
            for (const step of steps) {
              await b.verify();
              await openFile(sys, link, step.file, false);
              await link.waitFor(async () => {
                const rows = await link.read(true);
                if (rows.some((n) => n.role === "AXSheet" || n.subrole === "AXDialog")) return;
                noDialogs(rows);
                return step.names.every((s) => visible(rows, s)) ? true : undefined;
              }, "new import rows");
            }
            const final = await link.read();
            if (!all.every((n) => visible(final, n))) throw Error("Imported items changed.");
            await b.verify();
            return {
              visibleItems: all,
              frames: b.frames,
              originalsVerified: true,
              placementVerified: q.verifyPlacement,
              placement: q.verifyPlacement ? inspectPlacement(final, all) : "Check clip starts in the MPC arrangement",
            };
          });
        }),
    ),
    tool(
      "mpcbeats_open_project",
      "Open a hash-checked native XPJ through File > Open. Verify the project window and source bytes.",
      z.strictObject({ ...session, file: pathField, sha256: digest, openedTitle: label }),
      "write",
      (q) =>
        exclusive(async () => {
          const file = input(root, q.file);
          if (
            extname(file).toLowerCase() !== ".xpj" ||
            q.openedTitle === q.windowTitle ||
            !q.openedTitle.toLowerCase().includes(basename(file, extname(file)).toLowerCase())
          )
            throw Error("Specify the expected XPJ project title.");
          await checkedFile(file, 32 * 1024 * 1024, q.sha256);
          const link = await connection(sys, q.windowTitle);
          return mutate(async () => {
            await openFile(sys, link, file, true);
            await link.waitFor(async () => {
              const windows = await sys.windows(link.app);
              return windows.some((w) => w.main && w.title === q.openedTitle) ? true : undefined;
            }, "the new XPJ window");
            await link.read(false, q.openedTitle);
            await checkedFile(file, 32 * 1024 * 1024, q.sha256);
            return { windowTitle: q.openedTitle, originalVerified: true };
          });
        }),
    ),
    tool(
      "mpcbeats_verify_playback",
      "Start the idle project, measure only MPC Beats output, stop and verify idle state. Requires system audio capture permission.",
      z.strictObject({ ...session, ms: z.int().min(500).max(8000).default(3000) }),
      "write",
      (q) =>
        exclusive(async () => {
          const link = await connection(sys, q.windowTitle);
          const transport = async () => {
            const nodes = await link.read();
            const plays = buttons(nodes, "Play"),
              stops = buttons(nodes, "Stop");
            if (plays.length !== 1 || stops.length !== 1) throw Error("Expected one Play and Stop control.");
            const play = plays[0]!,
              stop = stops[0]!;
            if (![0, 1, "0", "1", true, false].includes(play.value ?? "") && play.selected === undefined)
              throw Error("Play state unavailable.");
            return { play, stop };
          };
          if (pressed((await transport()).play)) throw Error("Stop playback first.");
          return mutate(async () => {
            let played = false;
            const levels = await sys.measurePlayback(link.app, async () => {
              const { play } = await transport();
              if (play.enabled === false || pressed(play)) throw Error("Playback changed.");
              try {
                await link.press(play);
                await link.waitFor(async () => (pressed((await transport()).play) ? true : undefined), "playing state");
                await sys.sleep(q.ms);
                played = true;
              } finally {
                const { stop, play: current } = await transport();
                if (pressed(current)) await link.press(stop);
                await link.waitFor(async () => (pressed((await transport()).play) ? undefined : true), "stopped state");
              }
            });
            if (!played || levels.pid !== link.pid) throw Error("MPC Beats output was not verified.");
            return { levels, stopped: true };
          });
        }),
    ),
  ];
}
