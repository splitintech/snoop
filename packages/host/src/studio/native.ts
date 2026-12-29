import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { lstat, realpath, mkdir, statfs, readFile } from "node:fs/promises";
import { basename, join, resolve, dirname } from "node:path";
import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import * as ax from "@snoop/ax";
import { digest } from "@splitin/spiderman-core";
import { z } from "zod";
import type { Call, Roots } from "../transfers.js";
import {
  sameTarget,
  type Inventory,
  type InstrumentPatch,
  type Peer,
  type Settings,
  type Target,
  type Track,
  type Value,
  type Values,
} from "./model.js";
import { createMpc, mpcChange, readMpc, mpcControlsDisabled } from "./mpc.js";
import { translate, type Command } from "./sync.js";
import { toLive } from "../session-native.js";

import { reserveProduction } from "./repository.js";

export type Plan = { id: string; settings: Settings; title: string };
export interface Adapter {
  timebase?(ppq: number): void;
  reserve?(p: Peer, plan: Plan, request: string): Promise<void>;
  preflight?(p: Peer, plan: Plan): Promise<void>;
  owns?(p: Peer, id: string, target: Target): Promise<boolean>;
  verifyAttachment?(p: Inventory): Promise<void>;
  controlsFree?(inv: Inventory): Promise<boolean>;
  sounds?(query: string): Promise<{ candidates: InstrumentPatch[]; incomplete: boolean }>;
  patch?(inv: Inventory, track: Track, load?: string): Promise<string | undefined>;
  audition?(inv: Inventory, track: Track, measure: boolean): Promise<number | undefined>;
  monitor?(inv: Inventory, track: Track, select: boolean): Promise<void>;
  inspect(p: Peer): Promise<Inventory>;
  launch(p: Peer): Promise<void>;
  create(p: Peer, plan: Plan): Promise<void>;
  change(inv: Inventory, path: string, value: Value): Promise<void>;
  transport(inv: Inventory, action: Command, bar: number): Promise<void>;
}
const exec = promisify(execFile);
const lmms = "/Applications/LMMS.app/Contents/MacOS/lmms";
const safeName = (id: string) =>
  z
    .string()
    .regex(/^[a-z0-9-]{1,55}$/)
    .parse(id);
const num = z.number(),
  str = z.string();
const status = z.object({
  documents: z.array(z.object({ path: str.nullable().optional(), name: str, modified: z.boolean().optional() })),
});
const gbClock = z.object({
  playing: z.boolean(),
  cycle: z.boolean().optional(),
  recording: z.boolean().optional(),
  bar: num.optional(),
  beat: num.optional(),
});
const mix = z.object({
  tracks: z.array(
    z.object({
      name: str,
      track: num,
      volume: num,
      pan: num,
      muted: z.boolean().optional(),
      soloed: z.boolean().optional(),
    }),
  ),
});
const prefs = z.object({ tempo: num, timeSignature: str.optional(), keySignature: str.optional() });
const beats = z.object({
  installed: z.boolean(),
  running: z.boolean(),
  conflict: z.boolean().optional(),
  version: str.nullish(),
  bundleId: str.nullish(),
  edition: str.optional(),
  instance: z.object({ pid: z.int().positive(), launchedAt: z.number().positive() }).optional(),
  activation: z.enum(["active", "inactive", "unknown"]).optional(),
  activationConflict: z.boolean().optional(),
});
const arrangement = z.object({
  project_token: str.min(1),
  project_path: str.optional(),
  studio_protocol: num.optional(),
  tempo_controlled: z.boolean().optional(),
  controller_mapping_present: z.boolean().optional(),
  bb_tracks: z.array(z.object({ type: str, midi_input_enabled: z.boolean().optional(), midi_inputs: z.array(str).optional() })).optional(),
  name: str,
  tempo: num,
  modified: z.boolean(),
  position: num,
  numerator: num,
  denominator: num,
  ticks_per_bar: num,
  playing: z.boolean(),
  paused: z.boolean(),
  cycle: z.boolean().optional(),
  qt_version: str.optional(),
  recording: z.boolean().optional(),
  tracks: z.array(
    z.object({
      index: num,
      track_id: num,
      type: str.optional(),
      midi_input_enabled: z.boolean().optional(),
      midi_inputs: z.array(str).optional(),
      name: str,
      solo: z.boolean(),
      muted: z.boolean(),
      volume: num.optional(),
      panning: num.optional(),
      clips: z.array(z.object({ index: num, start: num, clip_id: num, length: num })),
    }),
  ),
});
const no = (peer: Peer, state: Inventory["status"], detail: string): Inventory => ({
  peer,
  status: state,
  detail,
  values: {},
});
const flag = (a: boolean[]) => a.some(Boolean);
async function document(path: string, tracks: Track[]): Promise<Target> {
  if (!path.startsWith("/") || resolve(path) !== path || (await realpath(path)) !== path)
    throw Error("Choose a saved, non-aliased document.");
  const f = await lstat(path, { bigint: true });
  if (!f.isDirectory() && !f.isFile()) throw Error("Unsafe document");
  const resource = [String(f.dev), String(f.ino), String(f.birthtimeNs)];
  const identity = digest([path, ...resource]);
  return { name: basename(path), identity, resource: digest(resource), locator: path, tracks };
}
async function fresh(path: string) {
  if (
    await lstat(path).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
    })
  )
    throw Error("Reserved output already exists. Inspect or attach it.");
}
export async function storage(root: string) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  if ((await realpath(root)) !== resolve(root)) throw Error("Choose a direct workspace directory.");
  const st = await statfs(root);
  if (st.bavail * st.bsize < 128 * 1024 * 1024) throw Error("Free at least 128 MiB for project preparation.");
}
export async function verifyBridge(plugin: string) {
  const file = join(plugin, "libsnoopbridge.so");
  for (const p of [plugin, file]) {
    const s = await lstat(p);
    if (s.uid !== process.getuid?.() || s.mode & 0o022 || s.isSymbolicLink() || (await realpath(p)) !== p)
      throw Error("Check bridge ownership and permissions.");
  }
  const [info, qt] = await Promise.all([
    exec("/usr/bin/strings", [lmms], { maxBuffer: 32 * 1024 * 1024 }),
    exec("/usr/bin/otool", ["-L", lmms]),
  ]);
  if (!info.stdout.split("\n").includes("1.3.0-alpha.2") || !qt.stdout.includes("current version 5.15.19"))
    throw Error("Bridge requires LMMS 1.3.0-alpha.2 and Qt 5.15.19.");
  await exec("/usr/bin/codesign", ["--verify", "--strict", file]);
  return createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
}
export class Native implements Adapter {
  private activatedMpc?: string;
  private ppq = 480;
  timebase(ppq: number) {
    this.ppq = ppq;
  }
  constructor(
    private call: Call,
    private roots: Roots,
    private socket: string,
    private plugin: string,
  ) {}
  private path(p: Peer, id: string) {
    safeName(id);
    return p === "lmms"
      ? join(this.roots.lmms, id + ".mmp")
      : p === "garageband"
        ? join(this.roots.garageband, "donors", id + ".band")
        : join(this.roots.akai, id, id + ".xpj");
  }
  async owns(p: Peer, id: string, target: Target) {
    if (this.path(p, id) !== target.locator) return false;
    if (p === "mpc") await this.verifyMpcAssets(target);
    return true;
  }
  private async verifyMpcAssets(target: Target) {
    const path = target.locator;
    if (!path || (await realpath(path)) !== path || !/\.xpj$/i.test(path)) throw Error("Verify the saved MPC document.");
    const xpj = z.object({ checks: z.array(z.object({ name: str, status: str })) })
      .parse(await this.call("akai_check_mpc_project", { path, osVersion: "3.0" }));
    if (!["files", "samples", "media references"].every((n) => xpj.checks.some((c) => c.name === n && c.status === "pass")))
      throw Error("Inspect MPC project data and sample references before linking.");
  }
  async verifyAttachment(inv: Inventory) {
    if (inv.peer !== "mpc" || !inv.document) return;
    await this.guard(inv);
    await this.verifyMpcAssets(inv.document);
    await this.guard(inv);
  }
  async monitor(inv: Inventory, track: Track, select: boolean) {
    if (inv.peer === "garageband") {
      if (select) {
        await this.guard(inv);
        await this.call("gb_select_track", { track: Number(track.id) });
      }
      const result = z
        .object({ tracks: z.array(z.object({ track: num, name: str, selected: z.boolean() })) })
        .parse(await this.call("gb_list_tracks", {}));
      const selected = result.tracks.filter((t) => t.selected);
      if (selected.length !== 1 || String(selected[0]!.track) !== track.id || selected[0]!.name !== track.name)
        throw Error("GarageBand selection changed. Reconfirm monitoring.");
    } else if (inv.peer === "lmms") {
      const l = await this.lm();
      const listeners = l.tracks.filter((t) => t.midi_inputs?.some((name) => /snoop lmms/i.test(name)));
      if (l.project_token !== inv.token || l.tracks.some((t) => t.midi_inputs?.some((name) => /mpk.*mini/i.test(name))))
        throw Error("Disable direct MPK input in LMMS first.");
      if (listeners.length !== 1 || String(listeners[0]!.track_id) !== track.id)
        throw Error("Enable Snoop lmms on the assigned instrument track only.");
    } else {
      const app = await this.mpc();
      if (!app.bundleId || app.edition !== "beats" || app.activation !== "active") throw Error("Verify MPC 3 Beats activation.");
      const s = await readMpc(app.bundleId);
      const selected = s.nodes.filter(
        (n) => n.selected && n.role === "AXRow" && n.identifier && /track/i.test(n.identifier),
      );
      if (s.file !== inv.document?.locator || selected.length !== 1 || selected[0]?.identifier !== track.id)
        throw Error("Select and verify one MPC track.");
    }
  }
  private async starter(layout: "keys" | "beat") {
    const name = layout === "keys" ? "Steinway Grand Piano" : "SoCal";
    const { candidates } = await this.sounds(name);
    const matches = candidates.filter((p) => p.kind === "library" && p.preset.split("/").at(-1) === name);
    if (matches.length !== 1) throw Error("Verify one installed GarageBand starter patch: " + name);
    return matches[0]!.preset.split("/");
  }
  async sounds(query: string) {
    const page = z.object({ total: z.int().nonnegative(), items: z.array(z.object({
      name: str, category: str.optional(), code: str.optional(), manufacturer: str.optional(),
    })), truncated: z.boolean().optional(), unavailable: z.array(str).optional() });
    const candidates: InstrumentPatch[] = [];
    let incomplete = false;
    for (const kind of ["library", "unit"] as const) {
      const tool = kind === "library" ? "gb_sound_palette" : "gb_list_plugins";
      const params = kind === "library" ? {} : { kind: "instrument" };
      try {
        const result = page.parse(await this.call(tool, { ...params, query, offset: 0, limit: 200 }));
        incomplete ||= !!result.truncated || !!result.unavailable?.length || result.total > result.items.length;
        for (const item of result.items) {
          const groups = (item.category ?? "").split("/").filter((x) => x && x !== "Instrument")
            .map((x) => x.replace(/^z\d+\s+/i, ""));
          const preset = kind === "library" ? [...groups, item.name].join("/") :
            [item.manufacturer, item.name, item.code].filter(Boolean).join(" / ");
          if (preset.length <= 200) candidates.push({ app: "garageband", kind, preset });
        }
      } catch {
        incomplete = true;
      }
    }
    const distinct=new Map<string,InstrumentPatch|null>();
    for(const p of candidates){
      const key=p.kind+"/"+p.preset.normalize("NFC").toLowerCase();
      if(distinct.has(key))incomplete=true;
      distinct.set(key,distinct.has(key)?null:p);
    }
    const term=query.trim().normalize("NFC").toLowerCase();
    const rank=(p:InstrumentPatch)=>{
      const name=p.preset.normalize("NFC").toLowerCase();
      const exact=name===term||name.split("/").some(x=>x.trim()===term);
      return (exact?2:0)+(p.kind==="library"?1:0);
    };
    return {candidates:[...distinct.values()].filter((p):p is InstrumentPatch=>p!==null)
      .sort((a,b)=>rank(b)-rank(a)||a.preset.localeCompare(b.preset,"en")),incomplete};
  }
  async patch(inv: Inventory, t: Track, load?: string) {
    if (inv.peer !== "garageband") return;
    await this.guard(inv);
    await this.monitor(inv, t, false);
    if (load) {
      const path = z.array(z.string().trim().min(1)).min(1).max(8).parse(load.split("/"));
      await this.call("gb_set_sound", { track: Number(t.id), path });
    }
    const r = z
      .object({
        tracks: z.array(
          z.object({ track: num, name: str, selected: z.boolean(), libraryPath: z.array(str).optional() }),
        ),
      })
      .parse(await this.call("gb_list_tracks", {}));
    const selected = r.tracks.filter((x) => x.selected);
    if (selected.length !== 1 || String(selected[0]!.track) !== t.id || selected[0]!.name !== t.name)
      throw Error("Confirm the track and its Library selection.");
    return selected[0]!.libraryPath?.join("/");
  }
  async audition(inv: Inventory, t: Track, measure: boolean) {
    if (inv.peer !== "garageband") throw Error("Audition this track in the native app.");
    const play = async () => {
      await this.guard(inv);
      await this.monitor(inv, t, false);
      try {
        await this.call("gb_play_notes", { notes: [60], durationMs: 600, velocity: 28, channel: 1 });
      } finally {
        await this.call("gb_all_notes_off", {});
      }
    };
    if (measure) return (await ax.measurePlayback("com.apple.garageband10", play)).peak;
    await play();
  }
  async controlsFree(inv: Inventory) {
    if (inv.peer === "lmms") {
      const state = await this.lm();
      if (state.project_token !== inv.token || state.controller_mapping_present !== false || !state.bb_tracks) return false;
      return [...state.tracks, ...state.bb_tracks].every((track) =>
        !!track.type && (track.type !== "instrument" || track.midi_input_enabled === false ||
          (track.midi_input_enabled === true && !!track.midi_inputs?.length &&
            track.midi_inputs.every((input) => /^Snoop lmms$/i.test(input)))));
    }
    if (inv.peer === "mpc") {
      const app = await this.mpc();
      if (app.edition !== "beats" || app.activation !== "active" || !app.bundleId) return false;
      const state = await readMpc(app.bundleId);
      return state.file === inv.document?.locator && mpcControlsDisabled(state.nodes);
    }
    const result = (await this.call("gb_midi_controller_status", { openSettings: false })) as {
      mpkMiniIV: boolean | null;
    };
    return result.mpkMiniIV === false;
  }
  async reserve(p: Peer, { id, title, settings }: Plan, request: string) {
    const root = this.roots[p === "mpc" ? "akai" : p];
    await storage(root);
    await reserveProduction(root, id, request, { peer: p, title, settings, output: this.path(p, id) });
  }
  async preflight(p: Peer, { id, settings }: Plan) {
    const path = this.path(p, id);
    await storage(this.roots[p === "mpc" ? "akai" : p]);
    if ((p === "mpc" || (p === "lmms" && settings.layout === "beat")) && settings.meter !== "4/4")
      throw Error("Use 4/4 for this starter or attach matching projects manually.");
    if (p === "mpc") {
      const app = await this.mpc();
      if (!app.installed || !app.running || app.conflict || !app.bundleId || app.edition !== "beats" || app.activation !== "active")
        throw Error("Confirm the running MPC 3 Beats edition and its activation before creation.");
    }
    if (p === "lmms") {
      if (settings.bpm < 45) throw Error("LMMS project creation needs at least 45 BPM.");
      if (settings.layout === "keys") await fresh(join(this.roots.lmms, id + "-empty.mmp"));
    }
    if (p === "garageband") {
      const allowed =
        settings.key.mode === "major"
          ? "C G D A E B F# C# F Bb Eb Ab Db Gb Cb"
          : "A E B F# C# G# D# A# D G C F Bb Eb Ab";
      if (!allowed.split(" ").includes(settings.key.tonic)) throw Error("Choose a key visible in GarageBand.");
      if (settings.layout !== "blank") await this.starter(settings.layout);
      await storage(dirname(path));
    }
    await fresh(p === "mpc" ? dirname(path) : path);
  }
  private async mpc() {
    const app = beats.parse(await this.call("mpc3_detect_edition", {}));
    const instance = app.installed && app.running && !app.conflict && app.bundleId && app.version && app.instance
      ? JSON.stringify([app.bundleId, app.version, app.instance.pid, app.instance.launchedAt])
      : undefined;
    if (app.edition !== "beats" || app.activation === "inactive" || app.activationConflict || this.activatedMpc !== instance)
      this.activatedMpc = undefined;
    if (instance && app.edition === "beats" && !app.activationConflict) {
      if (app.activation === "active") this.activatedMpc = instance;
      else if (this.activatedMpc === instance) app.activation = "active";
    }
    return app;
  }
  private async bridge(action: "studio_open" | "studio_tempo", data: Record<string, unknown>) {
    const entry: string = "@snoop/lmms-mcp/snoop/live.mjs";
    const { bridgeCall } = await import(entry);
    return bridgeCall(action, data, { env: { SNOOP_LMMS_BRIDGE_SOCKET: this.socket }, timeoutMs: 15000 });
  }
  private async lm() {
    return arrangement.parse(await this.call("lmms_live_inspect", { view: "arrangement" }));
  }
  async inspect(peer: Peer): Promise<Inventory> {
    const started = performance.now();
    if (peer === "garageband") {
      const p = z
        .object({
          garageBand: z.object({ installed: z.boolean(), running: z.boolean(), version: str.nullish() }),
          accessibility: z.boolean(),
          helpers: z.object({ ax: z.boolean(), garageBand: z.boolean() }),
        })
        .parse(await this.call("gb_check_permissions", { passive: true }));
      if (!p.garageBand.installed) return no(peer, "missing", "Install GarageBand.");
      if (!p.garageBand.running) return no(peer, "closed", "Open GarageBand.");
      if (!p.accessibility || !p.helpers.ax || !p.helpers.garageBand)
        return no(peer, "denied", "Check Accessibility and native helpers.");
      const docs = status.parse(await this.call("gb_status", {})).documents;
      if (!docs.length) return no(peer, "idle", "Check Automation when the GarageBand project opens.");
      const d = docs[0]!;
      if (docs.length !== 1 || !d.path || /^Untitled( ?\d+)?(\.band)?$/i.test(basename(d.path)))
        return no(peer, "busy", "Save or close the unrelated GarageBand project.");
      const g = prefs.parse(await this.call("gb_get_project_settings", {})),
        state = gbClock.parse(await this.call("gb_transport", { action: "status" }));
      const { tracks } = mix.parse(await this.call("gb_get_mix", {}));
      const values: Values = { tempo: g.tempo, meter: g.timeSignature ?? "", key: g.keySignature ?? "" };
      const doc = await document(
        d.path,
        tracks.map((t) => {
          values[t.track + "/volume"] = t.volume / 233;
          values[t.track + "/pan"] = t.pan / 127;
          if (t.muted !== undefined) values[t.track + "/mute"] = t.muted;
          return { name: t.name, id: String(t.track) };
        }),
      );
      const after = status.parse(await this.call("gb_status", {})).documents;
      if (after.length !== 1 || after[0]?.path !== d.path) throw Error("GarageBand document changed.");
      const duration = 60000 / g.tempo;
      const n = Number(g.timeSignature?.split("/")[0]);
      return {
        peer,
        status: "ready",
        detail: d.modified ? "Unsaved GarageBand changes" : "GarageBand project",
        version: p.garageBand.version ?? "unknown",
        document: doc,
        token: doc.identity,
        values,
        ...state,
        solo: tracks.some((t) => t.soloed === undefined) ? undefined : flag(tracks.map((t) => !!t.soloed)),
        clock:
          state.bar && state.beat && n && g.timeSignature?.endsWith("/4")
            ? { at: ((state.bar - 1) * n + state.beat - 1) * duration, width: duration + performance.now() - started, domain: "GarageBand bar/beat", sampledAt: performance.now() }
            : undefined,
        fields: {
          tempo: "verified",
          meter: "read",
          key: "read",
          volume: "verified",
          pan: "verified",
          transport: "verified",
          playhead: "read",
        },
      };
    }
    if (peer === "mpc") {
      const app = await this.mpc();
      if (app.conflict) return no(peer, "ambiguous", "Identify a single MPC installation.");
      if (!app.installed) return no(peer, "missing", "Install and activate MPC 3 Beats.");
      if (!app.running) return no(peer, "closed", "Open MPC 3 Beats.");
      if (!app.bundleId || app.edition !== "beats")
        return no(peer, "incompatible", "Verify MPC 3 Beats edition and Accessibility.");
      const identity = { edition: "MPC 3 Beats", version: app.version ?? undefined, activation: app.activation ?? "unknown" } as const;
      if (app.activation !== "active") return {
        ...no(peer, app.activation === "inactive" ? "denied" : "unknown",
          app.activation === "inactive" ? "Activate MPC 3 Beats before creating or linking a project."
            : "Show the MPC 3 Beats activation status and retry. Use a reviewed file transfer if activation is unavailable."),
        ...identity,
      };
      const s = await readMpc(app.bundleId);
      if (!s.file)
        return s.w.edited === false && /^MPC 3 Beats$|^Welcome|^Home/i.test(s.w.title ?? "")
          ? { ...no(peer, "idle", "MPC start screen"), ...identity }
          : no(peer, "busy", "Save the project and expose its XPJ identity.");
      if (
        !/\.xpj$/i.test(s.file) ||
        !Number.isFinite(s.bpm) ||
        !s.tracks.length ||
        s.bank == null ||
        s.sequence == null ||
        s.playing == null ||
        s.recording == null
      )
        return no(peer, "unknown", "Expose saved MPC sequence, tempo and transport.");
      const doc = await document(s.file, s.tracks);
      return {
        peer,
        status: "ready",
        document: doc,
        token: digest([doc.identity, s.sequence]),
        detail: "Sequence " + s.sequence + " · bank " + (s.bank ?? "unknown") + " · program " + (s.program ?? "unverified") + " · activation " + (app.activation ?? "unknown"),
        ...identity,
        values: { tempo: s.bpm, meter: s.meter },
        clock:
          Number.isFinite(s.bar) && Number.isFinite(s.beat) && s.meter.endsWith("/4")
            ? {
                at: (((s.bar - 1) * Number(s.meter.split("/")[0]) + s.beat - 1) * 60000) / s.bpm,
                width: 60000 / s.bpm + performance.now() - started,
                domain: "MPC bar/beat", sampledAt: performance.now(),
              }
            : undefined,
        playing: s.playing,
        recording: s.recording,
        cycle: s.cycle,
        solo: s.solo,
        fields: { tempo: "verified", ...(s.meter ? { meter: "read" as const } : {}), transport: "verified", playhead: "read" },
      };
    }
    if (!(await lstat(lmms).catch(() => null))) return no(peer, "missing", "Install matching LMMS in Applications.");
    const processes = (await ax.runningApps()).filter(
      (a) => a.path === "/Applications/LMMS.app" || a.name.toLowerCase() === "lmms",
    );
    if (!processes.length) return no(peer, "closed", "Launch LMMS with the separate bridge.");
    if (processes.length !== 1) return no(peer, "ambiguous", "Use one LMMS instance.");
    const l = await this.lm();
    if (l.qt_version !== "5.15.19" || l.studio_protocol !== 2)
      return no(peer, "incompatible", "Check LMMS and Qt versions.");
    if (!l.name)
      return l.modified || l.playing || l.paused || l.recording !== false
        ? no(peer, "busy", "Save unrelated LMMS work first.")
        : no(peer, "idle", "Blank LMMS project");
    if (!l.project_path) return no(peer, "incompatible", "Rebuild the separate bridge to verify document identity.");
    const values: Values = { tempo: l.tempo, meter: l.numerator + "/" + l.denominator };
    const rows: Track[] = [];
    let notes = false;
    for (const t of l.tracks) {
      const id = String(t.track_id);
      if (t.volume != null) values[id + "/volume"] = t.volume / 200;
      if (t.panning != null) values[id + "/pan"] = (t.panning + 100) / 200;
      values[id + "/mute"] = t.muted;
      const clip = t.clips.length === 1 ? t.clips[0] : undefined;
      rows.push({ id, name: t.name, ...(t.type === "instrument" ? { role: "midi" } : t.type === "sample" ? { role: "audio" } : {}), ...(clip ? { clip: String(clip.clip_id), start: clip.start } : {}) });
      if (clip && l.tracks.length <= 16) {
        const raw = await this.call("lmms_live_inspect", {
          view: "notes",
          track_index: t.index,
          pattern_index: clip.index,
        }).catch(() => null);
        const result = noteData.safeParse(raw);
        if (
          result.success &&
          result.data.project_token === l.project_token &&
          result.data.notes.every((n) => n.simple === true && !n.panning && n.volume > 0 && n.volume <= 100)
        ) {
          values[id + "/notes"] = fromLive(result.data.notes, clip.start, this.ppq);
          notes = true;
        }
      }
    }
    const doc = await document(l.project_path, rows);
    return {
      peer,
      status: "ready",
      detail: l.modified ? "Unsaved LMMS changes" : "LMMS bridge connected",
      document: doc,
      token: l.project_token,
      version: "1.3.0-alpha.2",
      values,
      playing: l.playing || l.paused,
      recording: l.recording,
      cycle: l.cycle,
      solo: l.tracks.some((t) => t.solo),
      clock: { at: (l.position * 60000) / (l.tempo * 48), width: 60000 / (l.tempo * 48) + performance.now() - started,
        domain: "LMMS ticks at 48 PPQ", sampledAt: performance.now() },
      input: l.tracks.some((t) => t.midi_inputs?.some((n) => /mpk.*mini/i.test(n)))
        ? "Direct MPK monitor enabled"
        : "Check Snoop LMMS routing",
      fields: {
        tempo: l.tempo_controlled === false ? "verified" : "read",
        meter: "read",
        volume: "verified",
        pan: "verified",
        transport: "verified",
        playhead: "read",
        ...(notes ? { notes: "verified" as const } : {}),
      },
    };
  }
  async launch(p: Peer) {
    const s = await this.inspect(p);
    if (s.status !== "closed") return;
    if (p === "garageband") {
      await this.call("gb_launch", {});
      return;
    }
    if (p === "mpc") {
      await this.call("mpcbeats_launch", {});
      return;
    }
    await verifyBridge(this.plugin);
    await storage(this.roots.lmms);
    await mkdir(dirname(this.socket), { recursive: true, mode: 0o700 });
    const dir = await lstat(dirname(this.socket));
    if (!dir.isDirectory() || dir.mode & 0o077 || dir.uid !== process.getuid?.())
      throw Error("Unsafe bridge socket folder");
    await fresh(this.socket);
    const proc = spawn(lmms, [], {
      stdio: "ignore",
      detached: true,
      env: {
        HOME: process.env.HOME,
        PATH: "/usr/bin:/bin",
        TMPDIR: process.env.TMPDIR,
        LMMS_PLUGIN_DIR: this.plugin,
        SNOOP_LMMS_BRIDGE_SOCKET: this.socket,
        LMMS_WORKSPACE: this.roots.lmms,
      },
    });
    await new Promise<void>((ok, fail) => {
      proc.once("spawn", ok);
      proc.once("error", fail);
    });
    proc.unref();
  }
  async create(p: Peer, { id, settings: s }: Plan) {
    safeName(id);
    const before = await this.inspect(p);
    if (before.status !== "idle") throw Error("Expected an idle, empty " + p + " window.");
    await storage(this.roots[p === "mpc" ? "akai" : p]);
    if (p === "mpc") {
      const app = await this.mpc();
      if (app.edition !== "beats" || app.activation !== "active" || !app.bundleId || s.meter !== "4/4")
        throw Error("Check MPC edition and 4/4 support.");
      await createMpc(app.bundleId, this.roots.akai, id, s.bpm, s.layout);
    } else if (p === "garageband") {
      const filename = id + ".band";
      await fresh(join(this.roots.garageband, "donors", filename));
      const created = z
        .object({ created: z.object({ name: str, path: str.nullish() }) })
        .parse(await this.call("gb_new_project", {})).created;
      if (!/^Untitled( ?\d+)?(\.band)?$/i.test(basename(created.path ?? created.name)))
        throw Error("Verify the new untitled GarageBand project before continuing.");
      const untitled = async () => {
        const ds = status.parse(await this.call("gb_status", {})).documents;
        if (ds.length !== 1 || ds[0]?.name !== created.name || ds[0]?.path !== created.path)
          throw Error("GarageBand target changed. Inspect before saving.");
        return ds[0]!.name;
      };
      const name = await untitled();
      await this.call("gb_set_project_settings", {
        tempo: s.bpm,
        timeSignature: s.meter,
        keySignature: s.key.tonic + " " + s.key.mode,
      });
      if ((await untitled()) !== name) throw Error("Unexpected GarageBand project.");
      let starterTrack: number | undefined;
      let starter: string[] | undefined;
      if (s.layout !== "blank") {
        starter = await this.starter(s.layout);
        await untitled();
        const state = z.object({ tracks: z.array(z.object({ track: z.int().positive(), selected: z.boolean(), libraryPath: z.array(str).optional() })) });
        const selected = state.parse(await this.call("gb_list_tracks", {})).tracks.filter((t) => t.selected);
        if (selected.length === 1 && selected[0]!.libraryPath) {
          starterTrack = selected[0]!.track;
          await untitled();
          await this.call("gb_set_sound", { track: starterTrack, path: starter });
        } else {
          await untitled();
          const added = z.object({ added: z.int().positive() }).parse(await this.call("gb_add_track", { kind: "software", sound: starter }));
          starterTrack = added.added;
        }
        await untitled();
        const target = state.parse(await this.call("gb_list_tracks", {})).tracks.filter((t) => t.selected);
        if (target.length !== 1 || target[0]!.track !== starterTrack || target[0]!.libraryPath?.join("/") !== starter.join("/"))
          throw Error("Verify the selected starter track and patch before saving.");
      }
      const tracks = mix.parse(await this.call("gb_get_mix", {})).tracks;
      if (!tracks.length || (await untitled()) !== name) throw Error("Verify the software instrument track.");
      const saved = z.object({ path: str, tracks: z.array(z.object({
        number: z.int().positive(), kind: z.enum(["instrument", "audio"]), name: str,
      })) }).parse(await this.call("gb_save_copy", { filename }));
      if (saved.path !== this.path(p, id) || (await realpath(saved.path)) !== saved.path)
        throw Error("GarageBand saved to a different location. Inspect the package.");
      if (s.layout !== "blank" && !saved.tracks.some((lane) => lane.kind === "instrument" && lane.number === starterTrack &&
          tracks.some((native) => lane.number === native.track && native.name === lane.name)))
        throw Error("The saved instrument track does not match the new project's track list.");
      const settings = prefs.parse(await this.call("gb_get_project_settings", {}));
      const after = status.parse(await this.call("gb_status", {})).documents;
      if (after.length !== 1 || after[0]?.path !== saved.path || after[0].modified ||
          settings.tempo !== s.bpm || settings.timeSignature !== s.meter ||
          settings.keySignature !== s.key.tonic + " " + s.key.mode)
        throw Error("Verify the reopened project identity, key, tempo and meter before linking.");
    } else {
      const output = id + ".mmp",
        file = join(this.roots.lmms, output);
      await fresh(file);
      const tracks =
        s.layout === "beat"
          ? [
              {
                name: "Drums",
                voice: "kick",
                volume: 60,
                patterns: Array.from({ length: Math.ceil(s.bars / 64) }, (_, index) => {
                  const bar = index * 64,
                    bars = Math.min(64, s.bars - bar);
                  return {
                    name: "Drums",
                    bar,
                    bars,
                    notes: Array.from({ length: bars * 4 }, (_, i) => ({
                      tick: i * 48,
                      length: 10,
                      midi: i % 2 ? 38 : 36,
                      velocity: 75,
                    })),
                  };
                }),
              },
            ]
          : [];
      const initial = s.layout === "keys" ? id + "-empty.mmp" : output;
      await this.call("lmms_create_project", {
        output: initial,
        bpm: s.bpm,
        timeSignature: s.meter,
        lengthBars: s.bars,
        tracks,
      });
      if (initial !== output) await this.call("lmms_add_instrument_track", { project: initial, output, name: "Keys" });
      await this.call("lmms_inspect_project", { project: output });
      const state = await this.lm();
      if (state.name || state.modified || state.playing)
        throw Error("LMMS changed before Open. Attach the verified file manually.");
      await this.bridge("studio_open", {
        project_token: state.project_token,
        file: output,
        sha256: createHash("sha256")
          .update(await readFile(file))
          .digest("hex"),
      });
    }
  }
  async guard(inv: Inventory) {
    const now = await this.inspect(inv.peer);
    if (!sameTarget(inv.document, now.document) || !now.token || now.token !== inv.token || now.recording !== false)
      throw Error("Project changed or recording. Reinspect.");
    return now;
  }
  async change(inv: Inventory, path: string, v: Value) {
    const current = await this.guard(inv);
    if (
      current.playing !== false ||
      current.values[path] === undefined ||
      digest(current.values[path]) !== digest(inv.values[path])
    )
      throw Error("Destination changed. Review again.");
    const [id, f] = path.split("/");
    if (inv.peer === "mpc") {
      if (path !== "tempo" || typeof v !== "number") throw Error("Unsupported MPC change.");
      const app = await this.mpc();
      if (!app.bundleId || app.edition !== "beats") throw Error("Check MPC edition.");
      return mpcChange(app.bundleId, inv.document!.locator!, "tempo", v);
    }
    if (inv.peer === "garageband") {
      if (path === "tempo") await this.call("gb_set_project_settings", { tempo: v });
      else if (f === "volume" || f === "pan")
        await this.call("gb_set_track", {
          tracks: [{ track: Number(id), [f]: Math.round(Number(v) * (f === "pan" ? 127 : 233)) }],
        });
      else throw Error("Use a reviewed GarageBand transfer.");
      return;
    }
    if (path === "tempo") {
      if (current.fields?.tempo !== "verified" || typeof v !== "number" || !Number.isInteger(v) || v < 45 || v > 240)
        throw Error("LMMS requires an editable, fixed integer tempo.");
      await this.bridge("studio_tempo", { project_token: current.token, expected: current.values.tempo, tempo: v });
      return;
    }
    const l = await this.lm(),
      t = l.tracks.find((x) => String(x.track_id) === id);
    if (l.project_token !== inv.token || !t) throw Error("Reinspect the LMMS track.");
    if (f === "notes" && Array.isArray(v) && t.clips.length === 1) {
      const clip = t.clips[0]!;
      const raw = noteData.parse(
        await this.call("lmms_live_inspect", { view: "notes", track_index: t.index, pattern_index: clip.index }),
      );
      if (
        raw.project_token !== l.project_token ||
        raw.notes.some((n) => n.simple !== true || n.panning || !n.volume || n.volume > 100) ||
        digest(fromLive(raw.notes, clip.start, this.ppq)) !== digest(current.values[path])
      )
        throw Error("Inspect clip expression before replacing notes.");
      translate(v, this.ppq, 48);
      const notes = toLive(v, this.ppq, clip.start);
      if (digest(fromLive(notes, clip.start, this.ppq)) !== digest(v))
        throw Error("Preview LMMS quantization in a reviewed transfer before replacing this clip.");
      if (notes.some((n) => n.pos < 0 || n.pos + n.length > clip.length))
        throw Error("Notes outside clip. Use a transfer.");
      await this.call("lmms_live_replace_notes", {
        project_token: l.project_token,
        track_index: t.index,
        pattern_index: clip.index,
        expected_clip: raw.clip_hash,
        notes,
      });
    } else if (f === "volume" || f === "pan")
      await this.call("lmms_live_update_track", {
        project_token: l.project_token,
        track_index: t.index,
        ...(f === "pan" ? { panning: Math.round(Number(v) * 200) - 100 } : { volume: Math.round(Number(v) * 200) }),
      });
    else throw Error("Unsupported LMMS change.");
  }
  async transport(inv: Inventory, action: Command, bar: number) {
    const state = await this.guard(inv);
    if (action === "stop" && state.playing === false) return;
    if (
      action !== "stop" &&
      (state.playing !== false ||
        state.cycle !== false ||
        state.solo !== false ||
        state.values.tempo !== inv.values.tempo ||
        state.values.meter !== inv.values.meter)
    )
      throw Error("Transport changed. Review all projects before starting.");
    if (inv.peer === "garageband")
      await this.call(
        "gb_transport",
        action === "seek" ? { action: "playhead", bar } : { action: action === "play" ? "continue" : "stop" },
      );
    else if (inv.peer === "lmms") {
      const l = await this.lm();
      await this.call("lmms_live_transport", {
        action,
        project_token: inv.token,
        ...(action === "seek" ? { position: (bar - 1) * l.ticks_per_bar } : {}),
      });
    } else {
      const app = await this.mpc();
      if (!app.bundleId || app.edition !== "beats") throw Error("Check MPC.");
      await mpcChange(app.bundleId, inv.document!.locator!, action, bar);
    }
    await wait(80);
    const after = await this.guard(inv);
    if (after.playing !== (action === "play")) throw Error("Check native transport in " + inv.peer);
    if (action === "seek" && !after.clock) throw Error("Native playhead unavailable.");
    if (action === "seek" && after.clock) {
      const [num, den] = String(after.values.meter).split("/").map(Number);
      const target = ((bar - 1) * num! * 4 * 60000) / (den! * Number(after.values.tempo));
      if (!Number.isFinite(target)) throw Error("Cannot verify native meter.");
      if (Math.abs(after.clock.at - target) > after.clock.width) throw Error("Position not confirmed.");
    }
  }
}
function fromLive(notes: z.infer<typeof noteData>["notes"], start: number, ppq: number) {
  return translate(
    notes.map((n) => ({
      pitch: n.key,
      tick: n.pos + start,
      duration: n.length,
      velocity: Math.max(1, Math.min(127, Math.round((n.volume * 127) / 100))),
    })),
    48,
    ppq,
  );
}
const noteData = z.object({
  project_token: str,
  clip_hash: str,
  notes: z.array(z.object({ pos: num, length: num, key: num, volume: num, panning: num.optional(), simple: z.boolean().optional() })).max(512),
});
