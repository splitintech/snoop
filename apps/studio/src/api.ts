import { invoke } from "@tauri-apps/api/core";

export type Args = Record<string, unknown>;
export type Tool = {
  name: string;
  toolset: string;
  provider: string;
  description: string;
  risk: string;
  escalate?: { when: string; risk: string };
  inputSchema: Args;
};
export type Action = {
  id: string;
  state: string;
  operation: string;
  inputDigest: string;
  risk: string;
  createdAt: number;
  updatedAt: number;
  message?: string;
  error?: unknown;
  result?: unknown;
  input?: Args;
  resultUnavailable?: boolean;
};
export type Chat = {
  mode: string;
  result?: unknown;
  text?: string;
  conversationId?: string;
  receipts?: Action[];
  stop?: string;
};
export type Profile = {
  id: string;
  provider: string;
  model: string;
  mode: string;
  hasKey: boolean;
  baseUrl: string;
  local: boolean;
  shareResults: boolean;
};
export type Models = { presets: Record<string, string>; profiles: Profile[]; active: string | null };
export type SongRow = { songId: string; latest: number; revisions: number[] };
export type Part = {
  name: string;
  id: string;
  kind: string;
  startTick?: number;
  notes?: { tick: number; duration: number; pitch: number }[];
};
export type Song = {
  id: string;
  title: string;
  parts: Part[];
  tempos: { tick: number; bpm: number }[];
  ppq: number;
  lengthTicks: number;
  keys?: { tick: number; tonic: string; mode: string }[];
  meters: { tick?: number; numerator: number; denominator: number }[];
};
export type Revision = { song: Song; revision: number; manifest: Args };
export type Permissions = { accessibility: boolean; screenCapture: boolean; garageBand: string; systemEvents: string };
export type Device = { label: string; status: string; ready: boolean; detail: string };
export type GBCheck = {
  accessibility: boolean;
  automation: string;
  garageBand: { installed: boolean; running: boolean };
  helpers: { ax: boolean; garageBand: boolean };
  fix: string[];
};
export const explain = (error: unknown) =>
  error instanceof Error ? error.message : typeof error === "string" ? error : JSON.stringify(error);
export function request<T>(path: string, body?: Args, method = body ? "POST" : "GET"): Promise<T> {
  if (!("__TAURI_INTERNALS__" in window))
    return Promise.reject(new Error("Open Snoop.app to connect to the local host."));
  return invoke<T>("host_request", { path: "/v1/" + path, method, body });
}
export const call = (name: string, args: Args = {}) => request<Action>("call", { name, arguments: args });
export function result<T>(a: Action): T {
  if (a.state !== "succeeded" || a.resultUnavailable) throw new Error(a.message || explain(a.error) || a.state);
  return a.result as T;
}
export const read = async <T>(name: string, args: Args = {}) => result<T>(await call(name, args));
export const permissions = (request = false) => invoke<Permissions>("permissions", { request });
export const openSettings = (pane: string) => invoke<void>("settings", { pane });
export async function openManual() {
  if ("__TAURI_INTERNALS__" in window) {
    await invoke<void>("open_manual");
    return;
  }
  // Browser previews have no native file opener. Keep the Studio draft in this tab.
  const link = document.createElement("a");
  link.href = "/Snoop-Manual.pdf";
  link.download = "Snoop-Manual.pdf";
  link.click();
}
export const ready = (tools: number) => invoke<void>("studio_ready", { tools });
export const label = (s: string) => s.replaceAll("_", " ");
export const pending = (a: Action) => a.state === "awaiting_approval";
export const inFlight = (a: Action) => ["queued", "running"].includes(a.state);
export const reference = (r: Revision) => ({ songId: r.song.id, revision: r.revision });
export const commandDefaults = (tool: Tool, rev?: Revision) => {
  const fields = tool.inputSchema.properties as Args | undefined;
  const args: Args = {};
  if (fields && rev) {
    if ("songId" in fields) args.songId = rev.song.id;
    if ("revision" in fields) args.revision = rev.revision;
  }
  return args;
};
export const command = (tool: Tool, rev?: Revision, args = commandDefaults(tool, rev)) =>
  "/call " + tool.name + " " + JSON.stringify(args);
export async function checkDevices(permission: Permissions | undefined): Promise<Device[]> {
  const device = async (label: string, fn: () => Promise<[boolean, string, string]>): Promise<Device> => {
    try {
      const [ready, status, detail] = await fn();
      return { label, ready, status, detail };
    } catch (error) {
      return { label, ready: false, status: "Unavailable", detail: explain(error) };
    }
  };
  return Promise.all([
    device("GarageBand", async () => {
      const gb = await read<{
        garageBand: { installed: boolean; running: boolean };
        accessibility: boolean;
        automation: string;
        helpers: { ax: boolean; garageBand: boolean };
      }>("gb_check_permissions", { passive: true });
      const ok = !!(
        permission?.accessibility &&
        gb.accessibility &&
        gb.garageBand.running &&
        gb.helpers.ax &&
        gb.helpers.garageBand &&
        permission.garageBand === "granted" &&
        permission.systemEvents === "granted"
      );
      return [
        ok,
        !gb.garageBand.installed ? "Missing" : ok ? "Ready" : !gb.garageBand.running ? "Closed" : "Check access",
        !gb.garageBand.installed
          ? "Install GarageBand first."
          : !gb.garageBand.running
            ? "Open GarageBand to check Automation."
            : ok
              ? "Accessibility and Automation are available."
              : "Check access for Snoop and its helpers.",
      ];
    }),
    device("LMMS", async () => {
      const r = await read<{ lmmsFound: boolean; lmmsVersion: string; liveBridge?: { configured: boolean } }>(
        "lmms_environment",
      );
      return [
        r.lmmsFound,
        r.lmmsFound ? "Ready" : "Missing",
        r.lmmsFound
          ? "Version " +
            r.lmmsVersion +
            " · Saved projects" +
            (r.liveBridge?.configured ? " · Live socket configured" : "")
          : "Install LMMS or configure its executable.",
      ];
    }),
    device("MPK mini", async () => {
      const r = await read<{ found: boolean; musicReady: boolean; service?: "available" | "unavailable" }>(
        "akai_detect_mpk",
      );
      if (r.service === "unavailable") {
        return [false, "MIDI unavailable", "Snoop could not open CoreMIDI. Check Audio MIDI Setup and refresh devices."];
      }
      return [
        !!r.musicReady,
        r.musicReady ? "Ready" : r.found ? "Check ports" : "Offline",
        r.musicReady
          ? "One musical MIDI input is available."
          : "Connect one MPK mini IV music input over USB and refresh.",
      ];
    }),
    device("MPC 3 Beats", async () => {
      const r = await read<{ installed: boolean; running: boolean; mpc3?: boolean }>("mpcbeats_status");
      return [
        false,
        r.running ? "Check mapping" : r.installed ? "Closed" : "Missing",
        r.running
          ? "Verify the active edition, MPK mapping and playback in Akai."
          : r.installed
            ? "Open the app for live controls."
            : "You can still prepare a bundle to import later.",
      ];
    }),
  ]);
}
