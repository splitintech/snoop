import { AxError, callHelper, type CallOptions } from "./helper.js";
import { keyCode, modifiers as toModifiers } from "./keys.js";
import { launch } from "./apps.js";
import type { AxNode, MenuItem, Target } from "./tree.js";

export * from "./helper.js";
export * from "./keys.js";
export * from "./tree.js";
export * from "./apps.js";

/** An app is named by bundle identifier (preferred) or by its name as the Dock shows it. */
export type App = string;

export interface RunningApp {
  pid: number;
  launchedAt?: number;
  name: string;
  bundleId?: string;
  path?: string;
  active: boolean;
}

export interface Snapshot {
  nodes: AxNode[];
  truncated: boolean;
}

export interface WindowInfo extends Omit<AxNode, "path"> {
  path?: number[];
  document?: string;
  edited?: boolean;
  main: boolean;
  minimized: boolean;
}

export const isTrusted = async (options?: CallOptions) => (await callHelper<{ trusted: boolean }>({ command: "trusted" }, options)).trusted;

export const runningApps = async (options?: CallOptions) => (await callHelper<{ apps: RunningApp[] }>({ command: "apps" }, options)).apps;

export async function isRunning(app: App, options?: CallOptions): Promise<boolean> {
  return (await runningApps(options)).some((a) => a.bundleId === app || a.name === app);
}

export async function isFrontmost(app: App, options?: CallOptions): Promise<boolean> {
  return (await runningApps(options)).some((a) => (a.bundleId === app || a.name === app) && a.active);
}

/**
 * Brings an app to the front and confirms it. macOS often ignores activation requests from a
 * background process, so this falls back to Launch Services (open -b), which it honours.
 */
export async function bringToFront(app: App, options: CallOptions & { waitMs?: number } = {}): Promise<void> {
  const { frontmost } = await callHelper<{ frontmost: boolean }>({ command: "activate", app }, options);
  if (frontmost) return;
  if (app.includes(".")) await launch(app, { activate: true });
  const deadline = Date.now() + (options.waitMs ?? 5000);
  while (Date.now() < deadline) {
    if (await isFrontmost(app, options)) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new AxError("not-frontmost", `${app} did not come to the front.`);
}

export interface SnapshotOptions extends CallOptions {
  /** Start below this path instead of at the application. */
  path?: number[];
  maxDepth?: number;
  maxNodes?: number;
  includeActions?: boolean;
}

export async function snapshot(app: App, options: SnapshotOptions = {}): Promise<Snapshot> {
  const { timeoutMs, env, ...rest } = options;
  return callHelper<Snapshot>({ command: "snapshot", app, ...rest }, { timeoutMs, env });
}

export const press = (app: App, target: Target, options?: CallOptions) =>
  callHelper<{ path: number[] }>({ command: "press", app, ...target }, options);

export const setValue = (app: App, target: Target, value: string | number | boolean, options?: CallOptions) =>
  callHelper<{ path: number[]; value: string | number | boolean | null }>({ command: "setValue", app, ...target, value }, options);

export const performAction = (app: App, target: Target, action: string, options?: CallOptions) =>
  callHelper<{ path: number[]; action: string }>({ command: "action", app, ...target, action }, options);

/** One element in full: every attribute with its value, the attributes that can be set, its actions, and min and max for sliders. */
export interface ElementDetails extends AxNode {
  actions: string[];
  min?: number;
  max?: number;
  attributes: Record<string, unknown>;
  settable: string[];
}

export const inspect = (app: App, target: Target, options?: CallOptions) =>
  callHelper<ElementDetails>({ command: "inspect", app, ...target }, options);

/** A numbered box to draw on a screenshot, in points from the image's top left corner. */
export interface Box {
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Draws numbered boxes, and a grid every gridStep points, on a PNG of an area `width` by `height`
 * points, and writes the result to `output`. Retina captures are scaled to match.
 */
export const annotate = (
  input: string,
  output: string,
  area: { width: number; height: number; boxes: Box[]; gridStep?: number },
  options?: CallOptions,
) => callHelper<{ output: string; width: number; height: number; boxes: number }>({ command: "annotate", input, output, ...area }, options);

export async function menus(app: App, options: CallOptions & { maxDepth?: number; topMenu?: string } = {}): Promise<MenuItem[]> {
  const { timeoutMs, env, ...rest } = options;
  return (await callHelper<{ menus: MenuItem[] }>({ command: "menus", app, ...rest }, { timeoutMs, env })).menus;
}

/** Presses a menu item by its titles, for example ["File", "Save"]. "…" and "..." are treated alike. */
export const clickMenu = (app: App, path: string[], options?: CallOptions) =>
  callHelper<{ pressed: string[] }>({ command: "clickMenu", app, path }, options);

export const windows = async (app: App, options?: CallOptions) =>
  (await callHelper<{ windows: WindowInfo[] }>({ command: "windows", app }, options)).windows;

/** Mouse and key events go to the frontmost app. Pass `app` to refuse unless it is in front. */
export interface EventOptions extends CallOptions {
  app?: App;
}

export const click = (x: number, y: number, options: EventOptions & { button?: "left" | "right"; count?: number } = {}) => {
  const { timeoutMs, env, ...rest } = options;
  return callHelper({ command: "click", x, y, ...rest }, { timeoutMs, env });
};

export const drag = (from: { x: number; y: number }, to: { x: number; y: number }, options: EventOptions & { steps?: number; seconds?: number } = {}) => {
  const { timeoutMs, env, ...rest } = options;
  return callHelper({ command: "drag", fromX: from.x, fromY: from.y, toX: to.x, toY: to.y, ...rest }, { timeoutMs, env });
};

export const typeText = (text: string, options: EventOptions = {}) => {
  const { timeoutMs, env, ...rest } = options;
  return callHelper({ command: "type", text, ...rest }, { timeoutMs, env });
};

/** Presses a key with modifiers, for example pressKey("s", ["cmd"]). Keys are named, not typed characters. */
export const pressKey = (key: string, mods: string[] = [], options: EventOptions = {}) => {
  const { timeoutMs, env, ...rest } = options;
  return callHelper({ command: "key", keyCode: keyCode(key), modifiers: toModifiers(mods), ...rest }, { timeoutMs, env });
};
export * from "./measurement.js";
