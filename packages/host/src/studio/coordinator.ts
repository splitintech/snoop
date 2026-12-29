import { randomUUID } from "node:crypto";
import { z } from "zod";
import { digest } from "@splitin/spiderman-core";
import { Slug, SongSchema, type Song } from "@snoop/song";
import { masterPlayback } from "./returns.js";
import { checkedBytes } from "../transfers.js";
import type { Spec } from "../tools.js";
import {
  defaults,
  selection,
  link2,
  mapping,
  peer,
  capabilities,
  newSong,
  proposed,
  suggestionsFor,
  sameTarget,
  value,
  type Peer,
  type Settings,
  type Inventory,
  type InstrumentPatch,
  type Links,
  type Mapping,
  type Value,
} from "./model.js";
import { invalidate, playback, readStudio, type Journal, type Library, type Base } from "./repository.js";
import { storage, type Adapter, type Plan } from "./native.js";
import { nativeInput } from "./midi-stream.js";
import {
  changes,
  canonical,
  initialValues,
  mappedValues,
  destination,
  intervals,
  sustained,
  conduct,
  bounded,
  type Readings,
  type Change,
  type Command,
} from "./sync.js";
import { endpoints, routeInput, Router, player } from "./routing.js";
import { soundAction, describe, changeSound, checkSound } from "./sound.js";
import { Recovery, space } from "./recovery.js";
import { Workflows, flowInput } from "./workflow.js";
import type { StudioModels } from "@snoop/models";
import { available, collect, returnInput } from "./returns.js";
import { publish } from "./takes.js";
import { Capture } from "./capture.js";
import { Player } from "./audio.js";

const reviewed = { review: z.string().length(64) };
const fields = z.array(z.string().min(1).max(80)).min(1).max(64);
const rev = z.int().positive();
export const request = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("scanReturns"), ...reviewed }),
  z.strictObject({ action: z.literal("collectReturns"), ...reviewed, selection: returnInput }),
  z.strictObject({
    action: z.literal("previewMaster"),
    song: Slug,
    revision: rev,
    delivery: z.uuid(),
    sha: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  z.strictObject({ action: z.literal("markTake") }),
  z.strictObject({ action: z.literal("stopTransport") }),
  z.strictObject({ action: z.literal("pendingArm"), pending: z.boolean() }),
  z.strictObject({ action: z.literal("publishTake"), ...reviewed, id: z.uuid(), prefix: z.boolean() }),
  z.strictObject({ action: z.literal("keep"), id: z.uuid() }),
  z.strictObject({ action: z.literal("inventory") }),
  z.strictObject({ action: z.literal("cleanup"), ids: z.array(z.uuid()).min(1).max(250) }),
  z.strictObject({ action: z.literal("workflow"), ...reviewed, flow: flowInput }),
  z.strictObject({ action: z.literal("abandon") }),
  z.strictObject({ action: z.literal("sound"), ...reviewed, sound: soundAction }),
  z.strictObject({ action: z.literal("stop") }),
  z.strictObject({ action: z.literal("arm"), ...reviewed, startTick: z.int().nonnegative().default(0), preRollMs: z.int().min(0).max(30000).default(0) }),
  z.strictObject({ action: z.literal("finishTake") }),
  z.strictObject({ action: z.literal("release") }),
  z.strictObject({ action: z.literal("take"), id: z.uuid().optional() }),
  z.strictObject({ action: z.literal("cancel") }),
  z.strictObject({ action: z.literal("skip") }),
  z.strictObject({ action: z.literal("auto") }),
  z.strictObject({ action: z.literal("retry") }),
  z.strictObject({ action: z.literal("inspect") }),
  z.strictObject({ action: z.literal("devices") }),
  z.strictObject({ action: z.literal("recover") }),
  z.strictObject({ action: z.literal("settings"), settings: defaults }),
  z.strictObject({
    action: z.literal("new"),
    settings: defaults,
    title: defaults.shape.pattern.removeDefault().optional(),
  }),
  z.strictObject({ action: z.literal("open"), song: Slug, selected: selection, revision: rev.optional(), copyFrom: rev.optional() }),
  z.strictObject({ action: z.literal("resume") }),
  z.strictObject({ action: z.literal("soundSearch"), ...reviewed, part: Slug, query: z.string().trim().min(1).max(100) }),
  z.strictObject({ action: z.literal("create"), ...reviewed }),
  z.strictObject({
    action: z.literal("attach"),
    ...reviewed,
    links: z.array(mapping).max(128),
    replace: z.boolean().default(false),
  }),
  z.strictObject({ action: z.literal("disconnect"), ...reviewed, peer: peer.optional() }),
  z.strictObject({ action: z.literal("restore"), ...reviewed, revision: rev }),
  z.strictObject({
    action: z.literal("resolve"),
    ...reviewed,
    fields,
    source: peer.or(z.enum(["prior", "current"])).optional(),
  }),
  z.strictObject({
    action: z.literal("alternative"),
    ...reviewed,
    revision: rev,
    field: z.string().max(80),
    source: peer.or(z.enum(["prior", "current"])),
  }),
  z.strictObject({ action: z.literal("edit"), ...reviewed, field: z.string().max(80), value }),
  z.strictObject({
    action: z.literal("rule"),
    ...reviewed,
    fields: z.array(z.string().max(80)).max(32),
    limit: z.int().min(1).max(100),
  }),
  z.strictObject({ action: z.literal("route"), ...reviewed, route: routeInput }),
  z.strictObject({
    action: z.literal("transport"),
    ...reviewed,
    command: z.enum(["play", "seek"]),
    bar: rev,
    isolated: z.literal(true),
  }),
  z.strictObject({
    action: z.literal("listen"),
    ...reviewed,
    parts: z.array(Slug).min(1).max(128),
    voices: z.boolean(),
    start: z.int().nonnegative(),
    loop: z.boolean(),
    isolated: z.literal(true),
  }),
]);
type Input = z.infer<typeof request>;
type Run = Plan & {
  request: string;
  production: string;
  mode: "new" | "open" | "resume";
  automatic: boolean;
  launched: Peer[];
  attempted: Peer[];
  made: Links["peers"];
  songAttempted?: boolean;
  revision?: number;
  failed?: boolean;
  reason?: string;
};
type State = {
  settings: Settings;
  seq: number;
  last?: string;
  failures: number;
  pending?: Run;
  retained?: Run;
  active?: Run;
  rule?: { target: string; fields: string[]; left: number; until: number };
};
type Stage =
  | "Idle"
  | "Preparing"
  | "Waiting for apps"
  | "Review creation"
  | "Creating projects"
  | "Verifying"
  | "Review links"
  | "Ready"
  | "Recovering"
  | "Closed";
const suffix = { garageband: ".band", lmms: ".mmp", mpc: ".xpj" };
const message = (e: unknown) =>
  e instanceof z.ZodError
    ? "Invalid project or incomplete app response. Check the application version and permissions."
    : e instanceof Error
      ? e.message.replace(/\/[\w .-]+\//g, "…/").slice(0, 250)
      : "Inspect the project before retrying.";
// A portable link contains a fingerprint. Keep absolute locators in the encrypted owner journal.
const target = (peers: Inventory[]) =>
  Object.fromEntries(
    peers.map((p) => {
      const { identity, name, tracks } = p.document!;
      return [p.peer, { identity, name, tracks }];
    }),
  );
const day = () => new Date().toISOString().slice(0, 10);
const equal = (a: unknown, b: unknown) => digest(a ?? null) === digest(b ?? null);
const clean = <T>(v: T): T => JSON.parse(JSON.stringify(v));
function meter(song: Song) {
  const m = song.meters[0]!;
  return m.numerator + "/" + m.denominator;
}
function revise(song: Song, l: Links, path: string, v: Value) {
  if (path === "tempo" && typeof v === "number" && song.tempos.length === 1) song.tempos[0]!.bpm = v;
  else {
    const [part, field] = path.split("/");
    const p = song.parts.find((p) => p.id === part);
    if (!l.links.some((x) => x.part === part) || !p) throw Error("Use a reviewed transfer for this field.");
    if (field === "notes" && p.kind === "midi" && Array.isArray(v) && !p.expression?.length) p.notes = v;
    else if (!(field === "volume" || field === "pan") || typeof v !== "number" || v < 0 || v > 1)
      throw Error("Use a reviewed MIDI, audio or project transfer.");
  }
  if (!equal(l.base[path], v) && /\/(volume|pan)$/.test(path)) {
    const id = path.split("/")[0]!;
    if (!l.invalidated.includes(id)) l.invalidated.push(id);
    const sound = l.sounds?.find((s) => s.part === id);
    if (sound) delete sound.printed;
  }
  l.base[path] = v;
}
function match(p: Inventory, expected: Inventory) {
  if (p.status !== "ready" || !sameTarget(p.document, expected.document) || !p.token || p.token !== expected.token)
    throw Error("Reconfirm " + p.peer + " project and tracks.");
}
function stopped(p: Inventory) {
  return p.playing === false && p.recording === false;
}
const evidence = "session/alternatives.json";

export type ReadyObservation = {
  production: string;
  song: string;
  revision: number;
  binding: string;
  projects: Partial<Record<Peer, string>>;
};

export class Studio {
  private state: State = { settings: defaults.parse({}), seq: 0, failures: 0 };
  private stage: Stage = "Idle";
  private run?: Run;
  private generation = randomUUID();
  private observedAt = 0;
  private starting = true;
  private timer?: NodeJS.Timeout;
  private flight?: Promise<void>;
  private since = 0;
  private epoch = 0;
  private shutdown = false;
  private base?: Base;
  private links?: Links;
  private prior?: Awaited<ReturnType<typeof readStudio>>;
  private suggestions: Mapping[] = [];
  private apps: Inventory[] = [];
  private pending = new Set<string>();
  private history: Readings[] = [];
  private delta: Change[] = [];
  private receipt = "";
  private playing: Inventory[] = [];
  private playEpoch?: number;
  private ports: Awaited<ReturnType<typeof endpoints>> = [];
  private router = new Router();
  private audio = new Player();
  private capture: Capture;
  private workflows: Workflows;
  private recovery: Recovery;
  private disk?: Awaited<ReturnType<Recovery["inventory"]>>;
  private folder?: Awaited<ReturnType<typeof available>>;
  private catalogue?: { review:string; production: string; part: string; query: string; candidates: InstrumentPatch[]; incomplete: boolean };
  private pendingArm = false;
  private take?: { id: string; count: number; closed: boolean; revision: number };
  private eventCount = 0;
  private interruptions = 0;
  private reason = "";
  private warnings: string[] = [];
  private stopping?: Promise<void>;
  constructor(
    private lib: Library,
    private journal: Journal,
    private adapter: Adapter,
    models?: StudioModels,
    private onReady?: (observation: ReadyObservation) => Promise<void>,
    statePath?: string,
    musicStatus?: import("./workflow.js").MusicJobStatus,
    captureSource?: typeof nativeInput,
  ) {
    this.recovery = new Recovery(journal, lib, this.generation, statePath);
    this.workflows = new Workflows(journal, models, musicStatus);
    this.capture = new Capture(journal, undefined, async () => {
      const storage = await this.recovery.storage();
      if (storage.stateLow || storage.stateBytes >= 20 * 1024 ** 3)
        throw Error("Host storage is low. Preserve this take and free space before continuing.");
    }, captureSource);
  }
  async init() {
    await this.workflows.init();
    await this.recovery.init();
    if (this.recovery.view().unresolved.length) this.starting = false;
    const saved = await this.journal.read<State>("owner");
    if (saved) this.state = { ...saved, settings: defaults.parse(saved.settings) };
    if (this.state.active && !this.state.pending) {
      this.state.pending = {
        ...this.state.active,
        mode: "resume",
        automatic: false,
        made: {},
        reason:
          "Previous production ended unexpectedly. Inspect the take list and reopen the same projects. Capture is disarmed.",
      };
      delete this.state.rule;
    }
    if (this.state.pending) {
      this.run = this.state.pending;
      this.stage = "Recovering";
      this.reason = this.run.reason ?? "Interrupted session. Review the open projects before retrying.";
      this.starting = false;
    }
  }
  private save() {
    return this.journal.save("owner", clean(this.state));
  }
  private preview() {
    return this.state.settings.pattern + " " + day() + " " + String(this.state.seq + 1).padStart(3, "0");
  }
  guard(t: Spec) {
    if (!this.run || (t.risk === "read" && !t.escalate)) return;
    if (
      t.provider !== "song" ||
      t.name.startsWith("snoop_session_") ||
      t.name === "snoop_send_to_garageband" ||
      t.name.startsWith("snoop_collect") ||
      this.capture.pending ||
      this.router.active ||
      this.stage !== "Ready" ||
      this.playing.length ||
      this.audio.child
    )
      throw Error("Finish or close the unified session before running independent operations.");
  }
  private ruleKey() {
    return digest(clean([this.links?.id ?? null, this.links?.peers ?? null, this.links?.links ?? null,
      this.apps.map(({peer,version,edition,activation,fields})=>({peer,version,edition,activation,fields}))]));
  }
  private signature() {
    return digest(
      clean([
        this.stage,
        this.generation,
        this.run?.request,this.run?.settings,this.run?.title,
        this.base?.manifest,
        this.apps.map(({ document, token, status, values, playing, recording, solo, cycle, fields,version,edition,activation,input }) => ({
          version,edition,activation,input,
          document,
          token,
          status,
          values,
          playing,
          recording,
          solo,
          cycle,
          fields,
        })),
        this.delta,
      ]),
    );
  }
  async view() {
    const r = this.run;
    const exposed = this.apps.map((p) => ({
      ...p,
      token: undefined,
      document: p.document && { ...p.document, locator: undefined },
      fields: capabilities(p),
      edition: p.edition ?? (p.peer === "mpc" ? "Unverified MPC edition" : p.peer === "lmms" ? "LMMS" : "GarageBand"),
      location: p.document && (r?.made[p.peer]?.identity === p.document.identity
        ? "Snoop " + p.peer + " workspace / " + p.document.name : "Attached document / " + p.document.name),
      relocation: this.prior?.version === 2 && this.prior.peers[p.peer] &&
        this.prior.peers[p.peer]!.identity !== p.document?.identity && p.document
        ? this.prior.peers[p.peer]!.resource && this.prior.peers[p.peer]!.resource === p.document.resource
          ? "Same filesystem object at a new location. Confirm the move." : "Different filesystem identity. Reconfirm the project."
        : undefined,
      access: p.status==="denied"?"Access denied":p.status==="ready"?"Project readable":"Project access unverified",
      monitor: p.input??"Verify direct MIDI monitoring",
      linked: !!this.links?.peers[p.peer],
    }));
    return clean({
      stage: this.stage,
      busy: !!this.flight || !!this.stopping,
      settings: this.state.settings,
      last: this.state.last,
      preview: this.preview(),
      auto: this.starting && this.state.settings.automatic && !this.state.retained,
      canRecover: !!this.state.retained,
      reason: this.reason,
      warnings: this.warnings,
      run: r && {
        id: r.id,
        title: r.title,
        request: r.request,
        mode: r.mode,
        selected: r.settings.selected,
        settings: r.settings,
        outputs: r.settings.selected.map((x) => r.id + suffix[x]),
        verified: Object.keys(r.made),
      },
      review: this.receipt || undefined,
      apps: exposed,
      expected:
        this.prior &&
        Object.keys(this.prior.peers).map((p) => ({
          peer: p,
          name: this.prior?.version === 2 ? this.prior.peers[p as Peer]?.name : "Legacy project — review required",
        })),
      migration: this.prior?.version === 1,
      songs: !r ? await this.lib.list() : undefined,
      revision: this.base?.revision,
      catalogue: this.links && this.catalogue?.production === this.links.id && this.catalogue.review===this.receipt ? this.catalogue : undefined,
      instruments: this.links && this.base ? describe(this.base.song, this.links) : [],
      parts: this.base?.song.parts.map(({ id, name, kind }) => ({ id, name, kind })),
      matches: this.stage==="Review links" && this.base ? suggestionsFor(this.base.song,this.apps,this.prior?.version===2?this.prior:undefined) : [],
      links: this.links?.links ?? this.suggestions,
      values: this.links && this.base ? canonical(this.base.song, this.links) : undefined,
      handoffs: this.links?.handoffs?.filter((h) => {
        const p = this.apps.find((a) => a.peer === h.peer && a.document?.identity === h.project);
        const value = p && mappedValues(p, this.links!).values[h.field];
        return value === undefined || digest(value) !== h.expected;
      }),
      changes: this.delta,
      rule: this.links && this.state.rule?.target === this.ruleKey() ? this.state.rule : undefined,
      clock: this.history.at(-1),
      drift: sustained(this.history),
      started: this.playEpoch,
      playback: this.playing.length ? "Native" : this.audio.status,
      recovery: this.recovery.view(),
      disk: this.disk,
      workflow: await this.workflows.view(
        this.stage === "Ready" && this.links && this.base
          ? { b: this.base, l: this.links, apps: this.apps }
          : undefined,
      ),
      capture: this.capture.status,
      folder: this.folder,
      returns: this.links?.returns,
      pendingArm: this.pendingArm,
      takes: this.base ? await this.capture.list(this.base.song.id) : [],
      take: this.take,
      route: this.router.active,
      destination: this.router.destination,
      routeError: this.router.error,
      events: this.eventCount,
      interruptions: this.interruptions,
      ports: this.ports,
    });
  }
  private ensure(e: number) {
    if (e !== this.epoch || this.shutdown) throw Error("Session operation cancelled. Inspect any open documents.");
  }
  private async inspect(p: Peer, e: number) {
    let item: Inventory;
    try {
      item = await bounded(this.adapter.inspect(p), 12000);
    } catch (err) {
      item = {
        peer: p,
        status: "unknown",
        values: {},
        detail:
          p === "lmms" ? "Check the private bridge and restart LMMS after saving work. " + message(err) : message(err),
      };
    }
    this.ensure(e);
    if (item.peer !== p || (item.observed !== undefined && Math.abs(Date.now() - item.observed) > 15000))
      throw Error("Stale app response. Retry.");
    return { ...item, observed: Date.now() };
  }
  private async scan(e: number) {
    const out: Inventory[] = [];
    for (const p of this.run!.settings.selected) out.push(await this.inspect(p, e));
    if (out.some((p) => Date.now() - p.observed! > 15000)) throw Error("App responses too far apart. Retry.");
    return out;
  }
  private async begin(q: Extract<Input, { action: "new" | "open" | "resume" }> | { action: "auto" }) {
    if (this.run) throw Error("Close this session first.");
    this.base = undefined;
    this.prior = undefined;
    this.links = undefined;
    const automatic = q.action === "auto";
    if (automatic && this.state.retained) throw Error("Review unfinished setup before starting automatically.");
    if (automatic && (!this.starting || !this.state.settings.automatic))
      throw Error("Automatic startup is disabled or already handled.");
    this.starting = false;
    const request = randomUUID(),
      production = randomUUID();
    const settings = q.action === "new" ? q.settings : structuredClone(this.state.settings);
    let id = "studio-" + day() + "-" + production.replaceAll("-", "").slice(0, 12),
      title = q.action === "new" && q.title ? q.title : this.preview();
    const mode = automatic ? "new" : q.action;
    if (q.action === "open" || q.action === "resume") {
      const song = q.action === "resume" ? this.state.last : q.song;
      const b = song && (await this.lib.latest(song));
      if (!b) throw Error("Song or volume missing. Select a saved song.");
      if (q.action === "open" && q.revision && q.revision !== b.revision)
        throw Error("Song changed. Review the current revision.");
      if (q.action==="open" && q.copyFrom!==undefined) {
        if(!q.revision || q.copyFrom>=b.revision) throw Error("Confirm the latest and historical revisions before copying.");
        this.base=await this.lib.restore(b,q.copyFrom);
      } else this.base=b;
      this.prior = await readStudio(this.base);
      id = b.song.id;
      title = this.base.song.title;
      settings.selected = q.action === "open" ? q.selected : selection.parse(Object.keys(this.prior?.peers ?? {}));
    } else {
      if (automatic || (q.action === "new" && !q.title))
        title = settings.pattern + " " + day() + " " + String(this.state.seq + 1).padStart(3, "0");
      title=title.normalize("NFC");
      newSong(settings, id, title);
      await this.lib.reserve(id,request,{production,title,settings,outputs:settings.selected.map(p=>id+suffix[p])});
      this.state.seq++;
    }
    this.generation = randomUUID();
    this.run = this.state.pending = {
      request,
      production: this.prior?.version === 2 ? this.prior.id : production,
      mode,
      automatic,
      settings,
      id,
      title,
      attempted: [],
      launched: [],
      made: {},
      revision: this.base?.revision,
    };
    this.stage = "Preparing";
    this.since = Date.now();
    await this.save();
  }
  private async prepare(e: number, retry = false) {
    const r = this.run!;
    if (retry) {
      this.since = Date.now();
      this.generation = randomUUID();
      r.automatic = false;
      this.state.pending = r;
      await this.save();
    }
    this.ensure(e);
    if (r.revision) {
      this.base = (await this.lib.latest(r.id)) ?? undefined;
      if (!this.base) throw Error("Missing song or volume. Choose Open to reconnect.");
      this.prior = await readStudio(this.base);
      if (this.base.revision !== r.revision) {
        if (this.prior?.version !== 2 || this.prior.id !== r.production)
          throw Error("Newer revision detected. Close and select Open.");
        r.revision = this.base.revision;
      }
    }
    this.stage = "Preparing";
    this.adapter.timebase?.(this.base?.song.ppq ?? 480);
    this.apps = await this.scan(e);
    let wait = false;
    for (const p of this.apps) {
      const a = p.peer;
      if (r.mode === "new" && !r.made[a]) {
        if (p.status === "closed" && !r.launched.includes(a) && !r.attempted.includes(a)) {
          r.launched.push(a);
          await this.save();
          this.ensure(e);
          await bounded(this.adapter.launch(a), 20000);
          this.ensure(e);
          p.detail = "Launching. Wait for the start screen.";
        }
        if (r.attempted.includes(a)) {
          if (
            p.status !== "ready" ||
            !p.document ||
            p.document.name !== r.id + suffix[a] ||
            !(await this.adapter.owns?.(a, r.id, p.document))
          )
            throw Error(
              "Inspect " + a + " for the attempted save. Open the reserved file, or cancel and attach manually.",
            );
          this.checkSettings(p);
          r.made[a] = p.document;
          await this.save();
        } else if (p.status !== "idle") wait = true;
      } else if (
        p.status !== "ready" ||
        !p.document ||
        !p.token ||
        !stopped(p) ||
        (r.made[a] && !sameTarget(r.made[a], p.document))
      )
        wait = true;
    }
    if (wait) {
      this.stage = "Waiting for apps";
      this.receipt = "";
      this.reason =
        "Open the expected saved projects for attachment. New requires an idle start screen in every selected app.";
      if (Date.now() - this.since > 90000) throw Error("Timed out. Save unrelated work and retry this request.");
      return;
    }
    this.reason = "";
    if (r.mode === "new" && (!r.revision || r.settings.selected.some((p) => !r.made[p]))) {
      await storage(this.lib.root);
      for (const p of r.settings.selected) if (!r.made[p]) await this.adapter.preflight?.(p, r);
      this.ensure(e);
      this.stage = "Review creation";
      this.receipt = this.signature();
      if (r.automatic) await this.create(e);
    } else await this.reviewLinks(e);
  }
  private checkSettings(p: Inventory) {
    const s = this.run!.settings;
    if (!p.document || !p.token || !stopped(p) || p.values.tempo !== s.bpm || p.values.meter !== s.meter)
      throw Error("Confirm saved document, tempo, meter and stopped transport in " + p.peer);
    if (p.values.key && p.values.key !== s.key.tonic + " " + s.key.mode) throw Error("Check native key signature.");
  }
  private async create(e: number) {
    const r = this.run!;
    if (this.stage !== "Review creation") throw Error("Check all apps before creating.");
    const review = this.receipt;
    this.apps = await this.scan(e);
    if (this.signature() !== review) throw Error("Readiness changed. Retry.");
    this.stage = "Creating projects";
    this.receipt = "";
    for (const p of r.settings.selected) {
      await this.adapter.reserve?.(p, r, r.request);
      this.ensure(e);
    }
    const attempted = !!r.songAttempted;
    r.songAttempted = true;
    await this.save();
    this.ensure(e);
    const song = newSong(r.settings, r.id, r.title);
    this.base = r.revision ? await this.lib.access.inspect(r.id, r.revision) : await this.lib.create(song, attempted);
    r.revision = this.base.revision;
    await this.save();
    for (const p of r.settings.selected) {
      if (r.made[p]) continue;
      this.ensure(e);
      const scan = await this.scan(e);
      if (
        scan.some((x) =>
          r.made[x.peer] ? !sameTarget(r.made[x.peer], x.document) || !stopped(x) : x.status !== "idle",
        )
      )
        throw Error("An app changed. Check all documents.");
      if (r.attempted.includes(p)) throw Error("Inspect the previous save before retrying.");
      r.attempted.push(p);
      await this.save();
      this.ensure(e);
      await bounded(this.adapter.create(p, r), 60000);
      this.ensure(e);
      const result = await this.inspect(p, e);
      if (
        result.status !== "ready" ||
        !result.document ||
        result.document.name !== r.id + suffix[p] ||
        (this.adapter.owns && !(await this.adapter.owns(p, r.id, result.document)))
      )
        throw Error("Inspect the new project in " + p + ".");
      this.checkSettings(result);
      r.made[p] = result.document;
      await this.save();
    }
    this.apps = await this.scan(e);
    await this.reviewLinks(e);
  }
  private async reviewLinks(e: number) {
    const r = this.run!,
      base = this.base!;
    this.ensure(e);
    if (
      this.apps.some(
        (p) =>
          p.status !== "ready" ||
          !p.document ||
          !p.token ||
          !stopped(p) ||
          (r.made[p.peer] && !sameTarget(r.made[p.peer], p.document)),
      )
    )
      throw Error("Check project identity in every app.");
    const docs = target(this.apps),
      prior = this.prior;
    const changed = prior && (prior.version === 1 || !equal(prior.peers, docs));
    this.warnings = changed ? ["Participants, project identities or tracks changed. Confirm the new mapping."] : [];
    for (const p of this.apps) {
      if (p.values.tempo !== base.song.tempos[0]!.bpm || p.values.meter !== meter(base.song))
        this.warnings.push(p.peer + " timing differs. Native playback is blocked.");
      if (!p.values.key) this.warnings.push(p.peer + " key unverified. Keep the Snoop signature.");
    }
    if(r.mode==="new" && r.settings.layout!=="blank"){
      for(const p of this.apps){
        if(!p.document?.tracks.length) throw Error("Create and save the requested instrument track in "+p.peer+" before linking.");
        if(!p.document.tracks.some(t=>t.name===base.song.parts[0]?.name))
          this.warnings.push("Confirm the "+r.settings.layout+" instrument assignment in "+p.peer+".");
      }
    }
    this.suggestions = prior?.version === 2 && !changed ? prior.links : proposed(base.song, docs,this.apps,prior?.version===2?prior:undefined);
    this.stage = "Review links";
    this.receipt = this.signature();
    if ((!this.apps.length && !changed) || (r.automatic && r.settings.layout === "blank"))
      await this.attach(e, this.suggestions, false);
  }
  private async attach(e: number, rows: Mapping[], replace: boolean) {
    if (this.stage !== "Review links") throw Error("Review the selected projects first.");
    const r = this.run!,
      b = this.base!,
      previous = this.prior;
    const fresh = await this.scan(e);
    fresh.forEach((p, i) => match(p, this.apps[i]!));
    for (const p of fresh) { await this.adapter.verifyAttachment?.(p); this.ensure(e); }
    this.apps = fresh;
    if (this.signature() !== this.receipt || fresh.some((p) => !stopped(p)))
      throw Error("Project changed after review.");
    const peers = target(fresh);
    if (previous && (!equal(previous.peers, peers) || previous.version === 1) && !replace)
      throw Error("Confirm the changed participants or legacy migration.");
    if (rows.some((x) => !b.song.parts.some((p) => p.id === x.part))) throw Error("Unknown Snoop part.");
    const same = previous?.version === 2 && equal(previous.peers, peers) && equal(previous.links, rows);
    let links = same
      ? previous
      : link2.parse({
          version: 2,
          id: r.production,
          peers,
          links: rows,
          media:
            previous?.version === 1
              ? { links: previous.source.links, prints: previous.source.prints }
              : previous?.media,
          invalidated: previous?.version === 2 ? previous.invalidated : [],
          migration: previous ? "Reviewed v" + previous.version + " from revision " + b.revision : undefined,
        });
    if (!same) links.base = initialValues(b.song, links, fresh);
    this.stage = "Verifying";
    await this.verifyBase();
    this.ensure(e);
    if (!same) this.base = await this.lib.save(b, links, "Verified Studio participants and track mapping");
    this.ensure(e);
    r.revision = this.base!.revision;
    this.links = links;
    this.state.active = structuredClone(r);
    this.state.last = r.id;
    this.state.failures = 0;
    delete this.state.pending;
    await this.save();
    this.pending.clear();
    const interrupted = await this.journal.read<{ revision: number; fields: string[] }>("outbox-" + links.id);
    if (interrupted?.revision === this.base!.revision && interrupted.fields.length) {
      for (const key of interrupted.fields) this.pending.add(key);
      this.warnings.push(
        "A previous change did not finish. Check every destination before applying the saved Snoop version again.",
      );
    }
    if (this.onReady) {
      const binding = this.base!.manifest.files.find((file) => file.path === "session/link.json");
      if (!binding) throw Error("Verified binding missing from the committed revision.");
      await this.onReady({
        production: links.id, song: b.song.id, revision: this.base!.revision, binding: binding.sha256,
        projects: Object.fromEntries(fresh.map((p) => [p.peer, p.document!.identity])),
      });
      this.ensure(e);
    }
    this.stage = "Ready";
    this.reason = "";
    this.observedAt = Date.now();
    this.observe();
  }
  private async verifyBase() {
    const b = this.base!,
      latest = await this.lib.latest(b.song.id);
    if (!latest || !equal(latest.manifest, b.manifest)) throw Error("Song revision changed. Recheck the mapping.");
  }
  private observe() {
    const b = this.base!,
      l = this.links!;
    this.delta = changes(
      l.base,
      canonical(b.song, l),
      this.apps.map((p) => {
        const mapped = mappedValues(p, l);
        for (const h of l.handoffs ?? []) {
          const observed = mapped.values[h.field];
          if (h.peer === p.peer && h.project === p.document?.identity && observed !== undefined &&
              h.observed === digest(observed) && l.base[h.field] !== undefined && digest(l.base[h.field]) === h.expected)
            delete mapped.values[h.field];
        }
        return mapped;
      }),
    );
    for (const change of this.delta)
      if (this.pending.has(change.field)) {
        change.conflict = true;
        change.winner = change.current;
      }
    this.history = [...this.history.slice(-2), intervals(this.apps)];
    this.receipt = this.signature();
  }

  private async refresh(e: number, requireSame = false) {
    if (Date.now() - this.observedAt > 45000 && this.apps.length)
      throw Error("Observation gap. Recheck all projects after waking.");
    const old = this.receipt,
      b = this.base!,
      latest = await this.lib.latest(b.song.id);
    if (!latest) throw Error("Song volume unavailable.");
    if (!equal(latest.manifest, b.manifest)) {
      const next = await readStudio(latest);
      if (
        next?.version !== 2 ||
        next.id !== this.links!.id ||
        !equal(next.peers, this.links!.peers) ||
        !equal(next.links, this.links!.links) ||
        !equal(next.base, this.links!.base)
      )
        throw Error("Link revision changed. Reopen the song.");
      this.audio.stop();
      this.base = latest;
      this.links = next;
      this.run!.revision = latest.revision;
    }
    const apps = await this.scan(e);
    const previous = this.apps;
    apps.forEach((p, i) => match(p, previous[i]!));
    this.apps = apps;
    this.observedAt = Date.now();
    if (this.capture.armed && apps.some((p, i) => p.values.tempo !== previous[i]?.values.tempo || p.values.meter !== previous[i]?.values.meter)) {
      this.capture.mark("native tempo or meter changed");
      await this.capture.finish("timing map changed");
      this.router.stop();
      throw Error("Timing changed during capture. Inspect the retained prefix and rearm.");
    }
    if (this.audio.child && !apps.every(stopped)) this.audio.stop();
    const active = this.router.active;
    if(active && apps.some(p=>p.input==="Direct MPK monitor enabled")){
      this.router.stop();
      await this.capture.finish("duplicate native input");
      throw Error("A native MPK input was enabled. Disable direct monitoring and recheck the route.");
    }
    if (active?.control !== undefined) {
      for (const app of apps)
        if (!(await this.adapter.controlsFree?.(app))) {
          this.router.stop();
          await this.capture.finish("controller ownership changed");
          throw Error("Controller ownership changed. Recheck the MPK route.");
        }
    }
    if (active && this.adapter.monitor) {
      const dest = player(active, this.links!);
      await this.adapter.monitor(
        apps.find((p) => p.peer === dest)!,
        this.links!.links.find((x) => x.part === active.part)!.tracks[dest]!,
        false,
      );
    }
    if (active) {
      const destination = player(active, this.links!);
      await checkSound(
        this.links!,
        active.part,
        this.adapter,
        apps.find((p) => p.peer === destination)!,
        this.links!.links.find((x) => x.part === active.part)!.tracks[destination]!,
      );
    }
    await this.router.verify();
    if (active && !this.router.active) {
      this.capture.tap(active, undefined, "unplugged");
      this.interruptions++;
      await this.capture.finish("device removed");
      throw Error("Device disconnected. Reconnect and rearm.");
    }
    if (this.capture.pending && (!this.router.active || this.capture.error))
      throw Error(this.capture.error ?? "MIDI route lost");
    this.ensure(e);
    this.observe();
    if (requireSame && old !== this.receipt) throw Error("Review the latest changes before continuing.");
  }
  private async resolve(e: number, q: Extract<Input, { action: "resolve" }>) {
    const b = this.base!,
      l = structuredClone(this.links!),
      song = structuredClone(b.song);
    const chosen = this.delta.filter((c) => q.fields.includes(c.field));
    if (!chosen.length || chosen.length !== q.fields.length) throw Error("Selection changed.");
    if (!this.apps.every(stopped) || this.audio.child || this.router.active || this.capture.armed)
      throw Error("Finish capture, stop playback and release MIDI before applying changes.");
    const writes: { p: Inventory; field: string; path: string; v: Value }[] = [];
    for (const c of chosen) {
      const v = !q.source
        ? c.winner
        : q.source === "current"
          ? c.current
          : q.source === "prior"
            ? c.prior
            : c.edits[q.source];
      if (v === undefined) throw Error("No alternative from this source.");
      revise(song, l, c.field, v);
      for (const p of this.apps) {
        const path = destination(c.field, p, l);
        const observed = mappedValues(p, l).values[c.field];
        l.handoffs = l.handoffs?.filter((h) => h.field !== c.field || h.peer !== p.peer);
        const defer = (reason: "unavailable" | "quantization") => {
          if (!c.field.includes("/") || l.links.some((m) => m.part === c.field.split("/")[0] && m.tracks[p.peer]))
            (l.handoffs ??= []).push({ peer: p.peer, project: p.document!.identity, field: c.field, expected: digest(v),
              ...(observed === undefined ? {} : { observed: digest(observed) }), reason });
        };
        if (!path || p.values[path] === undefined) {
          if (observed === undefined || !equal(observed, v)) defer("unavailable");
          continue;
        }
        if (
          path.endsWith("/notes") &&
          p.peer === "lmms" &&
          Array.isArray(v) &&
          v.some(
            (n) =>
              (n.tick * 48) % b.song.ppq ||
              (n.duration * 48) % b.song.ppq ||
              Math.round((Math.round((n.velocity * 100) / 127) * 127) / 100) !== n.velocity,
          )
        ) {
          defer("quantization");
          continue;
        }
        if (!equal(p.values[path], v)) writes.push({ p, field: c.field, path, v });
      }
    }
    const origin = randomUUID(),
      snapshot = clean({
        origin,
        production: l.id,
        from: b.revision,
        changes: chosen,
        sources: this.apps.map((p) => ({ peer: p.peer, identity: p.document!.identity, values: p.values })),
      });
    this.ensure(e);
    const outbox = "outbox-" + l.id;
    // Persist the intended fan-out before a revision can become visible. A stale destination
    // after a partial write is not a new edit that should overwrite the committed song.
    const retained = [...this.pending].filter((k) => !q.fields.includes(k));
    const sending = [...new Set([...retained, ...writes.map((w) => w.field)])];
    await this.journal.save(outbox, { revision: b.revision + 1, fields: sending });
    this.ensure(e);
    const next = await this.lib.save(
      b,
      invalidate(b, song, l),
      "Reconciled studio edits " + origin,
      SongSchema.parse(song),
      [{ path: evidence, data: JSON.stringify(snapshot) }],
    );
    const record = next.manifest.files.find((f) => f.path === evidence)!;
    if (!equal(snapshot, JSON.parse((await checkedBytes(next.dir, evidence, record.sha256)).toString())))
      throw Error("Alternative recovery failed.");
    this.base = next;
    this.links = invalidate(b, song, l);
    this.run!.revision = next.revision;
    this.pending = new Set(sending);
    const receipts: { peer: Peer; field: string; status: string }[] = [];
    const checkpoint = () => this.journal.save("dispatch-" + origin, { origin, revision: next.revision, receipts });
    const expected = structuredClone(this.apps);
    for (const { p, field, path, v } of writes) {
      const receipt = { peer: p.peer, field, status: "pending" };
      receipts.push(receipt);
      await checkpoint();
      const before = await this.inspect(p.peer, e),
        row = expected.find((x) => x.peer === p.peer)!;
      match(before, row);
      if (!stopped(before) || !equal(before.values, row.values))
        throw Error("New destination edit. Compare the saved alternatives before retrying.");
      await this.verifyBase();
      this.ensure(e);
      await bounded(this.adapter.change(before, path, v), 20000);
      const readback = await this.inspect(p.peer, e);
      match(readback, row);
      const actual = readback.values[path];
      if (!equal(actual, v))
        throw Error("Unexpected " + p.peer + " readback. Review revision " + next.revision + " before retry.");
      row.values[path] = actual!;
      receipt.status = "verified";
      await checkpoint();
    }
    await this.refresh(e);
    if (chosen.some((x) => this.delta.some((c) => x.field === c.field)))
      throw Error("A destination changed during readback. Compare all alternatives.");
    await this.journal.save(outbox, { revision: next.revision, fields: retained });
    this.pending = new Set(retained);
  }
  private async edit(e: number, path: string, v: Value) {
    const b = this.base!,
      song = structuredClone(b.song),
      links = structuredClone(this.links!);
    if (this.pending.size && this.delta.some((c) => this.pending.has(c.field)))
      throw Error("Review incomplete destinations first.");
    if (!this.apps.every(stopped) || this.audio.child || this.router.active)
      throw Error("Stop all playback and monitoring before editing.");
    revise(song, links, path, v);
    if (!["tempo", "notes"].includes(path.split("/").at(-1)!)) throw Error("Use a native mixer for this change.");
    this.ensure(e);
    this.base = await this.lib.save(
      b,
      invalidate(b, song, this.links!),
      "Edited " + path + " in Snoop",
      SongSchema.parse(song),
    );
    this.links = invalidate(b, song, this.links!);
    this.run!.revision = this.base.revision;
    this.observe();
  }
  private async transport(e: number, command: Command, bar: number) {
    const s = this.base!.song;
    if (
      !this.links?.links.length ||
      this.links.links.some((row) => row.tracks[row.player] === undefined) ||
      !this.apps.length ||
      s.tempos.length !== 1 ||
      s.meters.length !== 1 ||
      this.audio.child ||
      this.playing.length ||
      this.delta.length ||
      this.apps.some(
        (p) =>
          p.fields?.transport !== "verified" ||
          !p.clock ||
          p.values.tempo !== s.tempos[0]!.bpm ||
          p.values.meter !== meter(s),
      )
    )
      throw Error("Verify constant, matching timing, native transport, playhead and edits first.");
    if (((bar - 1) * s.ppq * 4 * s.meters[0]!.numerator) / s.meters[0]!.denominator >= s.lengthTicks)
      throw Error("Bar outside song.");
    this.playEpoch = performance.now();
    const apps = (this.playing = this.apps);
    this.history = [];
    await conduct(
      apps,
      command,
      bar,
      (p, a, b) => this.adapter.transport(p, a, b),
      () => e === this.epoch && !this.shutdown,
    );
    if (command === "seek") this.playing = [];
    this.ensure(e);
  }
  private releaseRoute() {
    if (this.router.active) {
      this.capture.tap(this.router.active, undefined, "interrupted");
      this.interruptions++;
    }
    this.router.stop();
  }
  private async stop() {
    ++this.epoch;
    this.workflows.stop();
    this.releaseRoute();
    this.audio.stop();
    this.pendingArm = false;
    const active = this.playing;
    try {
      if (active.length) {
        await conduct(
          active,
          "stop",
          1,
          (p, a, b) => this.adapter.transport(p, a, b),
          () => true,
        );
        if (active === this.playing) this.playing = [];
      }
    } finally {
      this.playEpoch = undefined;
      await this.capture.finish("emergency stop");
    }
  }
  private async freeze(err: unknown) {
    this.reason = message(err);
    this.receipt = "";
    const r = this.run;
    if (!r) return;
    this.stage = "Recovering";
    if (!this.state.pending && this.base) {
      r.mode = "resume";
      r.revision = this.base.revision;
      r.made = {};
      r.automatic = false;
    }
    try {
      await this.stop();
    } catch (e) {
      this.reason = message(e);
    }
    if (r.automatic && !r.failed && ++this.state.failures >= 2) this.state.settings.automatic = false;
    r.failed = true;
    r.reason = this.reason;
    this.state.pending = r;
    delete this.state.rule;
    await this.save();
  }
  private async perform(q: Input, e: number) {
    if (q.action === "keep") {
      await this.recovery.keep(q.id);
      return;
    }
    if (q.action === "inventory" || q.action === "cleanup") {
      const song = this.run?.id ?? this.state.last;
      if (!song) throw Error("Select a song first.");
      if (q.action === "cleanup") await this.recovery.clean(q.ids, song);
      this.disk = await this.recovery.inventory(song);
      return;
    }
    if (q.action === "previewMaster") {
      if (this.capture.pending || this.router.active || this.playing.length || !this.apps.every(stopped))
        throw Error("Stop other playback first.");
      const b = await this.lib.access.inspect(q.song, q.revision);
      const preview = await masterPlayback(b, q.delivery, q.sha);
      await this.audio.play(preview, ["master"], false, 0, false, async () => {
        this.ensure(e);
      });
      return;
    }
    if (q.action === "skip") {
      this.starting = false;
      return;
    }
    if (q.action === "settings") {
      if (this.run) throw Error("Close the session to change startup settings.");
      this.starting = false;
      this.state.settings = q.settings;
      await this.save();
      return;
    }
    if (q.action === "auto" || q.action === "new" || q.action === "open" || q.action === "resume") {
      await this.begin(q);
      await this.prepare(e);
      return;
    }
    if (q.action === "recover" && this.state.retained && !this.run) {
      this.run = this.state.retained;
      delete this.state.retained;
      this.starting = false;
      await this.prepare(e, true);
      return;
    }
    if (!this.run) throw Error("Start or open a production first.");
    if (q.action === "inspect" && this.stage === "Recovering") throw Error("Retry checks explicitly.");
    if (q.action === "retry" || q.action === "inspect") {
      if (this.stage === "Ready") {
        await this.refresh(e);
        const rule = this.state.rule;
        if (
          rule &&
          rule.until > Date.now() &&
          rule.target === this.ruleKey() &&
          rule.left > 0 &&
          this.apps.every(stopped) &&
          !this.audio.child &&
          !this.router.active &&
          this.delta.length &&
          !this.delta.some((c) => c.conflict || !rule.fields.includes(c.field))
        ) {
          rule.left--;
          await this.save();
          await this.resolve(e, { action: "resolve", fields: this.delta.map((c) => c.field), review: this.receipt });
        }
      } else await this.prepare(e, q.action === "retry");
      return;
    }
    if (q.action === "pendingArm") {
      this.pendingArm = q.pending;
      return;
    }
    if (q.action === "markTake") {
      if (!this.capture.armed) throw Error("Arm first.");
      this.capture.mark("take");
      return;
    }
    if (q.action === "stopTransport") {
      if (this.playing.length)
        await conduct(
          this.playing,
          "stop",
          1,
          (p, a, b) => this.adapter.transport(p, a, b),
          () => e === this.epoch,
        );
      this.audio.stop();
      this.playing = [];
      this.playEpoch = undefined;
      this.capture.mark("stop transport");
      return;
    }
    if (q.action === "release") {
      if (this.capture.pending) await this.capture.finish("monitor disconnected");
      this.releaseRoute();
      return;
    }
    if (q.action === "finishTake") {
      await this.capture.finish();
      if (this.base && this.links && this.stage === "Ready") {
        const t = await this.capture.recover(this.base.song.id);
        if (t) this.take = { id: t.head.id, count: t.head.count, closed: t.head.closed, revision: t.head.revision };
      }
      return;
    }
    if (q.action === "take" && this.base) {
      const saved = await this.capture.recover(this.base.song.id, q.id);
      this.take = saved
        ? { id: saved.head.id, count: saved.head.count, closed: saved.head.closed, revision: saved.head.revision }
        : undefined;
      return;
    }
    if (!("review" in q)) {
      if (q.action === "devices" && this.stage === "Ready") {
        this.ports = await endpoints();
        return;
      }
      throw Error("Review this session first.");
    }
    if (!this.receipt || q.review !== this.receipt) throw Error("Expired review. Inspect the latest state.");
    if (q.action === "create") {
      await this.create(e);
      return;
    }
    if (q.action === "attach") {
      await this.attach(e, q.links, q.replace);
      return;
    }
    if (this.stage !== "Ready") throw Error("Wait for every selected app.");
    await this.refresh(e, true);
    const b = this.base!,
      l = this.links!;
    switch (q.action) {
      case "workflow": {
        if (
          this.router.active ||
          this.audio.child ||
          this.capture.armed ||
          this.delta.length ||
          !this.apps.every(stopped)
        )
          throw Error("Stop playback and resolve pending edits before starting a plan.");
        const context = {
          b,
          l,
          apps: this.apps,
          revision: (n: number) => this.lib.access.inspect(b.song.id, n),
          inspect: (p: Inventory) => this.inspect(p.peer, e),
          ensure: () => this.ensure(e),
          save: async (song: Song, id: string, deadline: number) => {
            await this.refresh(e, true);
            this.ensure(e);
            if (Date.now() >= deadline) throw Error("Workflow step expired before saving.");
            const updated = invalidate(this.base!, song, this.links!);
            this.base = await this.lib.save(this.base!, updated, "Studio plan " + id, song);
            this.links = updated;
            this.run!.revision = this.base.revision;
            this.observe();
            return this.base;
          },
        };
        await this.workflows.perform(q.flow, context);
        break;
      }
      case "soundSearch": {
        if (!this.apps.every(stopped) || this.router.active || this.audio.child || this.capture.armed)
          throw Error("Stop monitoring, playback and capture before a sound search.");
        const assignment = l.links.find((row) => row.part === q.part);
        if (!assignment?.tracks.garageband || !this.adapter.sounds) throw Error("Link a GarageBand instrument first.");
        const found = await this.adapter.sounds(q.query);
        await this.refresh(e,true);
        this.catalogue = { ...found, review:q.review, production: l.id, part: q.part, query: q.query };
        break;
      }
      case "sound": {
        if (!this.apps.every(stopped) || this.router.active || this.audio.child || this.capture.armed)
          throw Error("Stop monitoring, playback and capture first.");
        const candidates = this.catalogue?.production === l.id && this.catalogue.review===q.review && this.catalogue.part === q.sound.part
          ? this.catalogue.candidates : [];
        const updated = await changeSound(b.song, structuredClone(l), this.apps, this.adapter, q.sound,
          () => this.ensure(e), candidates);
        this.base = await this.lib.save(b, updated, "Sound review · " + q.sound.operation);
        this.links = updated;
        this.run.revision = this.base.revision;
        this.observe();
        break;
      }
      case "scanReturns": {
        this.folder = await available(this.lib.root, b.song.id);
        break;
      }
      case "collectReturns": {
        if (
          this.router.active ||
          this.capture.pending ||
          this.audio.child ||
          !this.apps.every(stopped) ||
          this.delta.length
        )
          throw Error("Resolve edits and stop monitoring first.");
        const result = await collect(this.lib.root, b, l, q.selection);
        await this.refresh(e, true);
        this.ensure(e);
        this.base = await this.lib.save(b, result.links, "Verified additive native returns", result.song, result.files);
        this.links = result.links;
        this.run.revision = this.base.revision;
        this.observe();
        this.folder = undefined;
        break;
      }
      case "publishTake": {
        if (
          this.capture.pending ||
          this.router.active ||
          this.audio.child ||
          this.playing.length ||
          !this.apps.every(stopped)
        )
          throw Error("Disarm and stop monitoring first.");
        const take = await this.capture.recover(b.song.id, q.id);
        if (!take || this.take?.id !== q.id) throw Error("Inspect the take first.");
        this.ensure(e);
        this.base = await publish(this.lib, b, l, take, q.prefix);
        this.run.revision = this.base.revision;
        this.observe();
        this.take = undefined;
        break;
      }
      case "arm": {
        if (!this.router.active || !this.apps.every(stopped) || this.audio.child)
          throw Error("Confirm the MPK route and stop playback before arming.");
        if ((await space(b.dir)).low) throw Error("Less than 512 MiB free. Make space before arming.");
        this.ensure(e);
        this.pendingArm = false;
        this.take = undefined;
        if (q.startTick > b.song.lengthTicks) throw Error("Choose a start tick inside the arrangement.");
        await this.capture.arm(b.song.id, b.revision, this.router.active, { startTick: q.startTick, preRollMs: q.preRollMs });
        this.ensure(e);
        break;
      }
      case "disconnect": {
        await this.stop();
        if (q.peer) {
          if (!l.peers[q.peer]) throw Error("Unknown participant.");
          const next = structuredClone(l);
          delete next.peers[q.peer];
          next.links = next.links.filter((x) => {
            delete x.tracks[q.peer!];
            if (x.player === q.peer) x.player = peer.options.find((p) => x.tracks[p])!;
            return !!x.player;
          });
          next.base = {};
          next.base = initialValues(
            b.song,
            next,
            this.apps.filter((x) => x.peer !== q.peer),
          );
          await this.lib.save(b, next, "Disconnected " + q.peer);
        } else await this.lib.save(b, null, "Disconnected Studio");
        await this.clear();
        break;
      }
      case "restore":
        await this.stop();
        await this.lib.restore(b, q.revision);
        await this.clear();
        break;
      case "edit":
        await this.edit(e, q.field, q.value);
        break;
      case "alternative": {
        const old = await this.lib.access.inspect(b.song.id, q.revision);
        const file = old.manifest.files.find((f) => f.path === evidence);
        if (!file) throw Error("Choose a revision with saved alternatives.");
        const record = JSON.parse((await checkedBytes(old.dir, evidence, file.sha256)).toString());
        if (record.production !== l.id) throw Error("Alternative belongs to another production.");
        const c = (record.changes as Change[]).find((x) => x.field === q.field);
        if (!c) throw Error("Choose a saved field.");
        const v = q.source === "prior" ? c.prior : q.source === "current" ? c.current : c.edits[q.source];
        await this.edit(e, c.field, value.parse(v));
        break;
      }
      case "resolve":
        await this.resolve(e, q);
        break;
      case "rule": {
        if (q.fields.some((x) => !/^([a-z0-9-]+)\/(pan|volume)$/.test(x) || typeof l.base[x] !== "number"))
          throw Error("Rules require mapped mixer fields.");
        this.state.rule = {
          target: this.ruleKey(),
          fields: q.fields,
          left: q.fields.length ? q.limit : 0,
          until: Date.now() + 86400000,
        };
        await this.save();
        break;
      }
      case "listen":
        if (this.playing.length || !this.apps.every(stopped) || this.router.active)
          throw Error("Stop native playback and monitoring first.");
        const tracks = playback(
          b.song,
          l,
          q.parts.length === b.song.parts.length && b.song.parts.every((p) => q.parts.includes(p.id))
            ? undefined
            : q.parts,
        );
        await this.audio.play(b, tracks, q.voices, q.start, q.loop, async () => {
          await this.refresh(e, true);
          this.ensure(e);
        });
        break;
      case "transport":
        await this.transport(e, q.command, q.bar);
        this.capture.mark(q.command + " bar " + q.bar);
        break;
      case "route": {
        if (!this.apps.every(stopped) || this.audio.child) throw Error("Stop playback before switching routes.");
        const previousRoute = this.router.active;
        if (this.capture.armed && previousRoute && (previousRoute.source !== q.route.source || previousRoute.device !== q.route.device))
          throw Error("Disarm and save before changing the physical capture source.");
        if (q.route.control !== undefined) {
          for (const p of this.apps)
            if (!(await this.adapter.controlsFree?.(p)))
              throw Error("Native controller ownership is unknown or active. Use native controls.");
        }
        const ports = await endpoints();
        this.ensure(e);
        if (!equal(ports, this.ports)) throw Error("USB ports changed. Recheck inputs.");
        if (this.router.active) {
          this.capture.mark("switch route");
          this.router.stop();
        }
        const dest = player(q.route, l);
        const inv = this.apps.find((p) => p.peer === dest)!;
        const track = l.links.find((x) => x.part === q.route.part)!.tracks[dest]!;
        if (this.apps.some((p) => p.input === "Direct MPK monitor enabled"))
          throw Error("Disable direct MPK monitoring before forwarding.");
        if (this.adapter.monitor && dest !== "lmms") await this.adapter.monitor(inv, track, true);
        this.ensure(e);
        this.router.connect(
          q.route,
          l,
          ports,
          (time, data, delta) => {
            this.eventCount++;
            this.capture.tap(q.route, data, undefined, time, delta);
          },
          (cmd) => {
            if (cmd === "record") {
              if (this.capture.armed) this.capture.mark("record button");
              return;
            }
            void this.command(
              cmd === "stop"
                ? { action: "stopTransport" }
                : { action: "transport", command: "play", review: this.receipt, bar: 1, isolated: true },
            ).catch((err) => {
              this.reason = message(err);
            });
          },
          false,
          () => this.capture.armed,
        );
        if (this.adapter.monitor) await this.adapter.monitor(inv, track, false);
        this.ensure(e);
        await checkSound(l, q.route.part, this.adapter, inv, track);
        this.ensure(e);
        this.router.enable();
        this.capture.tap(q.route, undefined, "route " + dest);
        break;
      }
    }
  }
  private async clear() {
    await this.capture.finish();
    this.pendingArm = false;
    this.folder = undefined;
    this.disk = undefined;
    this.take = undefined;
    if (this.state.pending?.mode === "new" && this.state.pending.songAttempted)
      this.state.retained = this.state.pending;
    delete this.state.pending;
    this.starting = false;
    delete this.state.active;
    this.stage = "Closed";
    this.run = undefined;
    this.apps = [];
    this.ports = [];
    this.history = [];
    this.pending.clear();
    this.base = undefined;
    this.prior = undefined;
    this.links = undefined;
    this.suggestions = [];
    this.delta = [];
    this.reason = "";
    this.receipt = "";
    this.warnings = [];
    await this.save();
  }
  private poll() {
    clearTimeout(this.timer);
    if (this.shutdown || this.stopping || !["Ready", "Waiting for apps"].includes(this.stage) || !this.apps.length)
      return;
    const tick = () => {
      void this.command({ action: "inspect" }).catch(() => {});
    };
    const delay =
      this.stage === "Waiting for apps"
        ? 2500
        : this.playing.length || this.router.active
          ? 550
          : this.delta.length
            ? 2400
            : 1400;
    this.timer = setTimeout(tick, delay);
    this.timer.unref();
  }
  async command(raw: unknown) {
    const q = request.parse(raw);
    if (this.shutdown) throw Error("Host closing.");
    clearTimeout(this.timer);
    if (q.action === "abandon") {
      this.workflows.stop();
      await this.flight?.catch(() => {});
      await this.workflows.abandon();
      this.poll();
      return this.view();
    }
    if (q.action === "stop" || q.action === "cancel") {
      const cancel = q.action === "cancel";
      this.stopping ??= this.stop()
        .finally(async () => {
          // An explicit owner Stop revokes standing authority even if a peer
          // loses its stop acknowledgement. Closing the app is a separate path.
          await this.flight?.catch(() => {});
          delete this.state.rule;
          await this.workflows.revoke();
          await this.save();
        })
        .then(async () => {
          if (cancel) await this.clear();
        })
        .catch(async (err) => {
          this.reason = message(err);
          this.stage = "Recovering";
          throw err;
        })
        .finally(() => {
          this.stopping = undefined;
          this.poll();
        });
      await this.stopping;
    } else {
      if (this.flight || this.stopping) throw Error("Studio is already checking. Wait or press Stop.");
      const e = this.epoch;
      const run = () => this.perform(q, e);
      const track =
        !(q.action === "auto" && !this.starting) &&
        !["skip", "devices", "take", "inventory", "keep", "cleanup"].includes(q.action) &&
        (q.action !== "inspect" || !!this.state.rule);
      this.flight = (
        track
          ? this.recovery.track(
              q.action,
              q,
              () => this.base,
              run,
              () => this.ensure(e),
            )
          : run()
      )
        .catch(async (err) => {
          if (
            this.run &&
            (!["new", "auto", "resume", "open"].includes(q.action) ||
              ["Preparing", "Creating projects", "Verifying"].includes(this.stage))
          ) {
            if (q.action === "inspect" && this.stage === "Recovering") throw Error(message(err));
            await this.freeze(err);
          }
          throw Error(message(err));
        })
        .finally(() => {
          this.flight = undefined;
          this.poll();
        });
      await this.flight;
    }
    return this.view();
  }
  async close() {
    this.shutdown = true;
    clearTimeout(this.timer);
    await this.stop().catch((err) => {
      this.reason = message(err);
    });
    await this.flight?.catch(() => {});
    await this.stopping?.catch(() => {});
    await this.capture.finish();
    if (this.state.active) {
      delete this.state.active;
      await this.save();
    }
  }
}
