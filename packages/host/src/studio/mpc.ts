import * as ax from "@snoop/ax";
import type { AxNode, WindowInfo } from "@snoop/ax";
import { fileURLToPath } from "node:url";
import { join, basename } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { lstat, mkdir } from "node:fs/promises";
import type { Command } from "./sync.js";

export async function mainWindow(app: string) {
  const result = await ax.callHelper<{ windows: WindowInfo[] }>({ command: "windows", app, document: true });
  const windows = result.windows.filter((w) => w.main && !w.minimized);
  if (windows.length !== 1 || result.windows.filter((w) => w.document).length > 1)
    throw Error("Show exactly one main project window.");
  return windows[0]!;
}
export function locationOf(w: WindowInfo) {
  if (!w.document) return undefined;
  return w.document.startsWith("file:") ? fileURLToPath(w.document) : w.document;
}
function matching(nodes: AxNode[], label: string) {
  return nodes.filter((n) => ax.labelMatches(n, label) && n.enabled !== false);
}
function control(nodes: AxNode[], label: string) {
  return ax.onlyNode(matching(nodes, label), label);
}
function pressed(nodes: AxNode[], label: string) {
  const a = matching(nodes, label);
  if (a.length !== 1) return undefined;
  const n = a[0]!;
  if (n.value === true || n.value === 1 || n.value === "1") return true;
  if (n.value === false || n.value === 0 || n.value === "0") return false;
  return n.selected;
}
async function tree(app: string, dialog = false) {
  const result = await ax.snapshot(app, { maxNodes: 5000, maxDepth: 32, includeActions: true });
  if (result.truncated) throw Error("MPC snapshot is incomplete.");
  if (!dialog) ax.noDialogs(result.nodes);
  return result.nodes;
}
export function mpcControlsDisabled(nodes: AxNode[]) {
  return ["MPK mini IV Control Surface", "MPK mini IV MIDI Control"].every((name) => {
    const rows = matching(nodes, name);
    if (rows.length !== 1) return false;
    const node = rows[0]!;
    if (node.role === "AXCheckBox") return [false, 0, "0"].includes(node.value ?? "");
    return ["AXPopUpButton", "AXComboBox"].includes(node.role) && /^(off|none|disabled)$/i.test(String(node.value));
  });
}
export function mpcState(nodes: AxNode[]) {
  const num = (label: string) => {
    const match = matching(nodes, label);
    return match.length === 1 ? Number(match[0]!.value) : NaN;
  };
  const unique=(label:string)=>{
    const nodesForLabel=matching(nodes,label);
    const value=nodesForLabel.length===1?nodesForLabel[0]!.value:undefined;
    return (typeof value==="string" && value.trim())||(typeof value==="number" && Number.isFinite(value))?value:undefined;
  };
  const bpm = num("Tempo"),
    bar = num("Bar"),
    beat = num("Beat");
  const tracks = nodes.filter((n) => n.role === "AXRow" && n.identifier && n.title && /track/i.test(n.identifier));
  const signature = matching(nodes, "Time Signature");
  const meter = signature.length === 1 ? String(signature[0]!.value ?? "") : "";
  return {
    bpm,
    bar,
    beat,
    meter,
    playing: pressed(nodes, "Play"),
    recording: pressed(nodes, "Record"),
    cycle: pressed(nodes, "Loop"),
    solo: pressed(nodes, "Solo"),
    tracks: tracks.map((n) => ({ name: n.title!, id: n.identifier! })),
    sequence: unique("Sequence"),
    bank: unique("Pad Bank"),
    program: unique("Program"),
  };
}
export async function readMpc(app: string) {
  const w = await mainWindow(app),
    nodes = await tree(app);
  return { ...mpcState(nodes), w, file: locationOf(w), nodes };
}
async function foreground(app: string) {
  await ax.bringToFront(app);
  if (!(await ax.isFrontmost(app))) throw Error("Bring MPC Beats to the front.");
}
async function menu(app: string, label: RegExp) {
  const options = ax
    .flattenMenus(await ax.menus(app, { topMenu: "File" }))
    .filter(
      (m) =>
        m.enabled && m.path[0] === "File" && label.test(ax.normalizeLabel(m.path.at(-1)!).replace(/(\.\.\.|…)$/, "")),
    );
  if (options.length !== 1) throw Error("Expected a unique enabled MPC File menu action.");
  await ax.clickMenu(app, options[0]!.path);
}
async function until<T>(fn: () => Promise<T | undefined>) {
  for (let n = 0; n < 30; n++) {
    const value = await fn();
    if (value !== undefined) return value;
    await wait(150);
  }
  throw Error("Could not confirm MPC action. Inspect the open project before continuing.");
}
export async function mpcChange(app: string, file: string, op: Command | "tempo", v: number) {
  await foreground(app);
  const state = await readMpc(app);
  if (state.file !== file || state.recording !== false) throw Error("Check the MPC project and stop recording.");
  if (op === "stop" && state.playing === false) return;
  if (op !== "stop" && state.playing !== false) throw Error("Stop MPC first.");
  if (op === "tempo" || op === "seek") {
    const field = control(state.nodes, op === "tempo" ? "Tempo" : "Bar");
    if (!["AXTextField", "AXSlider", "AXIncrementor"].includes(field.role)) throw Error("No editable MPC control.");
    await ax.setValue(app, ax.targetOf(field), typeof field.value === "string" ? String(v) : v);
  } else await ax.press(app, ax.targetOf(control(state.nodes, op === "stop" ? "Stop" : "Play")));
  await until(async () => {
    const s = await readMpc(app);
    if (s.file !== file) throw Error("MPC project changed.");
    return (op === "seek" ? s.bar === v && s.beat === 1 : op === "tempo" ? s.bpm === v : s.playing === (op === "play"))
      ? true
      : undefined;
  });
}
// Only use a newly created empty directory, a confirmed New window and a standard Save sheet.
export async function createMpc(app: string, root: string, id: string, bpm: number, layout: "keys" | "beat" | "blank" = "blank") {
  const dir = join(root, id),
    file = join(dir, id + ".xpj");
  await mkdir(root, { recursive: true });
  await mkdir(dir, { mode: 0o700 });
  await foreground(app);
  const initial = await readMpc(app);
  if (initial.file || initial.w.edited !== false || !/^MPC 3 Beats$|^Welcome|^Home/i.test(initial.w.title ?? ""))
    throw Error("Close unrelated work and show the Beats start screen.");
  await menu(app, /^new( project)?$/);
  const fresh = await until(async () => {
    const s = await readMpc(app);
    return !s.file && /untitled|new project/i.test(s.w.title ?? "") ? s : undefined;
  });
  if (fresh.playing !== false || fresh.recording !== false) throw Error("Check the new project transport.");
  if (fresh.bpm !== bpm) await ax.setValue(app, ax.targetOf(control(fresh.nodes, "Tempo")), String(bpm));
  const current = await readMpc(app);
  if (current.file || current.bpm !== bpm || current.w.title !== fresh.w.title)
    throw Error("Check MPC title and tempo.");
  const expectedType = layout === "beat" ? "Drum" : "Keygroup";
  const readType = (nodes: AxNode[]) => String(control(nodes, "Track Type").value ?? "");
  if (layout !== "blank" && readType(current.nodes).toLowerCase() !== expectedType.toLowerCase()) {
    const selector = control(current.nodes, "Track Type");
    if (!["AXPopUpButton", "AXComboBox"].includes(selector.role)) throw Error("Choose the starter track type in MPC.");
    await ax.press(app, ax.targetOf(selector));
    const choices = (await tree(app, true)).filter((n) => n.role === "AXMenuItem" && n.enabled !== false && ax.labelMatches(n, expectedType));
    await ax.press(app, ax.targetOf(ax.onlyNode(choices, expectedType)));
  }
  const verifyStarter = (s: Awaited<ReturnType<typeof readMpc>>) => {
    if (s.bpm !== bpm || s.meter !== "4/4" || s.playing !== false || s.recording !== false)
      throw Error("Confirm the starter tempo, meter and stopped transport in MPC.");
    if (layout !== "blank" && (readType(s.nodes).toLowerCase() !== expectedType.toLowerCase() || !s.tracks.length ||
        !String(s.program ?? "").trim() || s.sequence == null || (layout === "beat" && s.bank == null)))
      throw Error("Expose the starter program, sequence and pad bank in MPC before linking.");
  };
  const configured = await readMpc(app);
  if (configured.file || configured.w.title !== fresh.w.title) throw Error("MPC target changed during starter setup.");
  verifyStarter(configured);
  await menu(app, /^save (project )?as$/);
  async function panel() {
    const nodes = await tree(app, true);
    if (matching(nodes, "Replace").length) throw Error("Refusing to replace an existing project.");
    const sheet = ax.onlyNode(
      nodes.filter((n) => n.role === "AXSheet" || n.subrole === "AXDialog"),
      "Save sheet",
    );
    const items = nodes.filter((n) => ax.below(sheet, n));
    control(items, "Cancel");
    control(items, "Save");
    return items;
  }
  await wait(300);
  const form = await panel();
  const title = ax.onlyNode(
    form.filter((n) => n.role === "AXTextField" && n.focused),
    "Focused filename",
  );
  await ax.setValue(app, ax.targetOf(title), basename(file));
  await ax.pressKey("g", ["cmd", "shift"], { app });
  const path = async () => {
    const nodes = await tree(app, true);
    if (!nodes.some((n) => /go to (the )?folder/i.test(String(n.title ?? n.description)))) return;
    return nodes.find((n) => n.focused && n.role === "AXTextField");
  };
  const field = await until(path);
  await ax.setValue(app, ax.targetOf(field), dir);
  if ((await path())?.value !== dir) throw Error("Check Save destination.");
  await ax.pressKey("return", [], { app });
  await wait(350);
  const controls = await panel();
  if (
    !controls.some((n) => n.role === "AXTextField" && n.value === basename(file)) ||
    !controls.some((n) => n.role === "AXPopUpButton" && ax.labelMatches(n, id))
  )
    throw Error("Confirm the reserved MPC folder and title manually.");
  await ax.press(app, ax.targetOf(control(controls, "Save")));
  await until(async () => (locationOf(await mainWindow(app)) === file ? true : undefined));
  if (!(await lstat(file)).isFile()) throw Error("MPC project was not saved.");
  const saved = await readMpc(app);
  if (saved.file !== file || saved.program !== configured.program || saved.sequence !== configured.sequence ||
      saved.bank !== configured.bank) throw Error("MPC starter identity changed after the save.");
  verifyStarter(saved);
  return file;
}
