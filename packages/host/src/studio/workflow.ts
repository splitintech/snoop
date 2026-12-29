import { randomUUID } from "node:crypto";
import { digest } from "@splitin/spiderman-core";
import { SongSchema, Slug, Sha256, type Song } from "@snoop/song";
import { z } from "zod";
import type { StudioModels } from "@snoop/models";
import type { Journal, Base } from "./repository.js";
import type { Links, Inventory } from "./model.js";
import { peer } from "./model.js";
import { bounded } from "./sync.js";
const maxStepMs = 45000;
const common = {
  id: Slug,
  after: z.array(Slug).max(4),
  optional: z.boolean(),
  timeoutMs: z.int().min(250).max(maxStepMs).optional(),
};
const step = z.discriminatedUnion("op", [
  z.strictObject({ ...common, op: z.literal("velocity"), part: Slug, value: z.int().min(1).max(127) }),
  z.strictObject({ ...common, op: z.literal("transpose"), part: Slug, value: z.int().min(-12).max(12) }),
  z.strictObject({ ...common, op: z.literal("tempo"), value: z.int().min(30).max(240) }),
  z.strictObject({ ...common, op: z.literal("inspect"), app: peer }),
  z.strictObject({ ...common, op: z.literal("wait"), app: peer }),
  z.strictObject({ ...common, op: z.literal("musicStatus"), job: z.uuid(), requestDigest: Sha256,
    destination: z.string().min(1).max(300), costLimitCents: z.int().nonnegative() }),
]);
export const graph = z.strictObject({ steps: z.array(step).min(1).max(12) });
type Step = z.infer<typeof step>;
const rule = z.strictObject({
  name: z.string().trim().min(1).max(60),
  part: Slug,
  min: z.int().min(1).max(127),
  max: z.int().min(1).max(127),
  minutes: z.int().min(1).max(120),
  uses: z.int().min(1).max(20),
});
export const flowInput = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("draft"),
    intent: z.string().trim().min(1).max(1500),
    manual: graph.optional(),
    profile: Sha256.optional(),
    consent: z.boolean().default(false),
  }),
  z.strictObject({ mode: z.literal("remove"), id: Slug, approval: Sha256 }),
  z.strictObject({ mode: z.literal("approve"), approval: Sha256 }),
  z.strictObject({ mode: z.literal("rule"), rule }),
  z.strictObject({ mode: z.literal("revoke") }),
  z.strictObject({ mode: z.literal("continue"), approval: Sha256 }),
  z.strictObject({ mode: z.literal("reconcile"), approval: Sha256 }),
]);
export type MusicJobStatus = (id: string) => Promise<{
  state: string; requestDigest: string; costLimitCents: number; destination?: string; sha256?: string;
}>;
type FlowInput = z.infer<typeof flowInput>;
type Context = {
  b: Base;
  l: Links;
  apps: Inventory[];
  ensure: () => void;
  save: (s: Song, id: string, deadline: number) => Promise<Base>;
  revision: (n: number) => Promise<Base>;
  inspect: (p: Inventory) => Promise<Inventory>;
};
type Status =
  | "queued"
  | "waiting for user"
  | "waiting for peer"
  | "waiting for job"
  | "running"
  | "verifying"
  | "blocked"
  | "cancelled"
  | "unknown"
  | "complete";
type Plan = {
  id: string;
  intent: string;
  steps: Step[];
  index: number;
  status: Status;
  revision: number;
  expected: string;
  profile?: string;
  scope: string;
  approval: string;
  receipts: { id: string; revision: number; manifest: string; at: number; readback?: string }[];
  dispatch?: { step: string; parent: number; manifest: string; song: string; deadline: number };
  created: number;
  reason?: string;
  rule?: string;
};
type Rule = z.infer<typeof rule> & { scope: string; id: string; expires: number; last?: number };
const json = (v: unknown) => digest(JSON.parse(JSON.stringify(v)));
type Session = Pick<Context, "l" | "b" | "apps">;
const scope = (c: Session) =>
  json([c.l.id, c.b.song.id, c.l.links, c.l.peers, c.apps.map((x) => [x.peer, x.version, x.edition,x.activation, x.fields])]);
const fingerprint = (c: Context) =>
  json([scope(c), c.b.manifest, c.apps.map((p) => [p.document?.identity, p.values, p.playing, p.recording,p.cycle,p.solo,p.input])]);
function apply(song: Song, s: Step) {
  const out = structuredClone(song);
  if ("part" in s) {
    const part = out.parts.find((p) => p.id === s.part);
    if (part?.kind !== "midi" || !part.notes.length) throw Error("Choose an existing non-empty MIDI part.");
    for (const n of part.notes)
      if (s.op === "velocity") n.velocity = s.value;
      else n.pitch += s.value;
  } else if (s.op === "tempo") {
    if (out.tempos.length !== 1) throw Error("Keep the existing tempo map.");
    out.tempos[0]!.bpm = s.value;
  }
  return SongSchema.parse(out);
}
export function validateGraph(raw: unknown, song: Song, peers: string[]) {
  const { steps } = graph.parse(raw),
    seen = new Set<string>(),
    fan = new Map<string, number>();
  let result = song;
  for (const s of steps) {
    if (seen.has(s.id) || new Set(s.after).size !== s.after.length) throw Error("Repeated dependency or step");
    for (const id of s.after) {
      const count = (fan.get(id) ?? 0) + 1;
      if (!seen.has(id) || count > 4) throw Error("Invalid dependency order or fan-out");
      fan.set(id, count);
    }
    if ("app" in s && !peers.includes(s.app)) throw Error("Application outside selection");
    result = apply(result, s);
    seen.add(s.id);
  }
  return steps;
}
export class Workflows {
  private active?: Plan;
  private history: Plan[] = [];
  private rule?: Rule;
  private abort?: AbortController;
  private cancelled = false;
  constructor(
    private journal: Journal,
    private models?: StudioModels,
    private musicStatus?: MusicJobStatus,
  ) {}
  async init() {
    const data = await this.journal.read<{ active?: Plan; history: Plan[]; rule?: Rule }>("workflows");
    this.history = data?.history ?? [];
    if (data?.rule && data.rule.expires > Date.now() && data.rule.uses > 0) this.rule = data.rule;
    this.active = data?.active;
    if (this.active && !["cancelled", "complete"].includes(this.active.status)) {
      const unfinished = this.active.steps[this.active.index];
      const uncertain = ["running", "verifying", "unknown"].includes(this.active.status) &&
        (!unfinished || "value" in unfinished);
      this.active.status = uncertain ? "unknown" : "blocked";
      this.active.reason = uncertain
        ? "Inspect the last revision before abandoning this plan. No automatic retry."
        : "Reconnect and review the remaining steps.";
      await this.persist();
    }
  }
  private async persist() {
    await this.journal.save(
      "workflows",
      JSON.parse(JSON.stringify({ active: this.active, history: this.history, rule: this.rule })),
    );
  }
  async view(c?: Session) {
    const m = await this.models?.planner();
    return {
      profile: m ? { ...m, key: json(m) } : null,
      rule: c && this.rule?.scope === scope(c) && this.rule.expires > Date.now() ? this.rule : undefined,
      active: this.active,
      history: this.history.slice(-10),
      timeout: maxStepMs,
      limits: { localEditCostCents: 0, stepTimeoutMs: maxStepMs, nativeReadTimeoutMs: 12000 },
    };
  }
  stop() {
    this.cancelled = true;
    this.abort?.abort();
  }
  async revoke() {
    this.rule = undefined;
    await this.persist();
  }
  async abandon() {
    this.stop();
    if (this.active && !["complete", "cancelled"].includes(this.active.status)) {
      if (this.active.status === "unknown") this.active.reason = "Abandoned. The last edit may already exist.";
      this.active.status = "cancelled";
      await this.persist();
    }
  }
  async perform(q: FlowInput, c: Context) {
    this.cancelled = false;
    const p = this.active,
      apps = Object.keys(c.l.peers);
    if (q.mode === "reconcile") {
      const d = p?.dispatch, s = p?.steps[p.index];
      if (!p || p.approval !== q.approval || p.status !== "unknown" || !d || !s || d.step !== s.id ||
          !("value" in s) || p.scope !== scope(c)) throw Error("Review the interrupted step and its target.");
      const parent = await c.revision(d.parent);
      if (json(parent.manifest) !== d.manifest || c.b.revision !== d.parent + 1 || c.b.manifest.parent !== d.parent ||
          c.b.manifest.note !== "Studio plan " + p.id + "/" + s.id || json(c.b.song) !== d.song)
        throw Error("The exact published edit could not be verified. Keep the outcome unknown.");
      c.ensure();
      p.receipts.push({ id: s.id, revision: c.b.revision, manifest: json(c.b.manifest), at: Date.now() });
      p.index++;
      p.revision = c.b.revision;
      p.expected = fingerprint(c);
      p.status = p.index === p.steps.length ? "complete" : "waiting for user";
      p.approval = json([p.id, p.index, p.expected, p.steps]);
      delete p.dispatch;
      delete p.reason;
      await this.persist();
      return;
    }
    if (q.mode === "revoke") {
      await this.revoke();
      return;
    }
    if (q.mode === "rule") {
      if (
        q.rule.min > q.rule.max ||
        !c.l.links.some((x) => x.part === q.rule.part) ||
        !c.b.song.parts.some((x) => x.id === q.rule.part && x.kind === "midi")
      )
        throw Error("Choose a linked MIDI part and velocity range.");
      this.rule = { ...q.rule, scope: scope(c), expires: Date.now() + 60000 * q.rule.minutes, id: randomUUID() };
      await this.persist();
      return;
    }
    if (q.mode === "draft") {
      if (p && !["complete", "cancelled"].includes(p.status)) throw Error("Resolve the current plan first.");
      if (
        p?.status === "complete" &&
        p.expected === fingerprint(c) &&
        p.intent === q.intent &&
        ((!q.manual && q.profile === p.profile) || (q.manual && json(q.manual.steps) === json(p.steps)))
      )
        return;
      const profile = await this.models?.planner();
      let raw: unknown = q.manual;
      if (!raw) {
        if (!profile?.eligible || json(profile) !== q.profile || !q.consent)
          throw Error("Confirm the model destination or use manual controls.");
        this.abort = new AbortController();
        raw = await this.models!.propose(profile, q.intent, z.toJSONSchema(graph), this.abort.signal);
      }
      c.ensure();
      const steps = validateGraph(raw, c.b.song, apps);
      if (p) this.history = [...this.history.slice(-49), p];
      const id = randomUUID(),
        expected = fingerprint(c);
      this.active = {
        id,
        intent: q.intent,
        steps,
        scope: scope(c),
        profile: q.manual ? undefined : q.profile,
        index: 0,
        revision: c.b.revision,
        status: "waiting for user",
        expected,
        approval: json([id, q.intent, steps, expected, q.profile]),
        receipts: [],
        created: Date.now(),
      };
      await this.persist();
      const s = steps[0]!,
        r = this.rule;
      if (
        !r ||
        steps.length !== 1 ||
        s.op !== "velocity" ||
        s.part !== r.part ||
        s.value < r.min ||
        s.value > r.max ||
        r.expires <= Date.now() ||
        r.scope !== scope(c) ||
        !r.uses
      )
        return;
      r.uses--;
      r.last = Date.now();
      this.active.rule = r.id;
      await this.persist(); // Reserve a use durably before any possible dispatch.
    } else {
      if (!p || p.approval !== q.approval || !["waiting for user", "blocked", "waiting for peer", "waiting for job"].includes(p.status))
        throw Error("Review the current plan again.");
      if (q.mode === "remove") {
        if (p.index || !p.steps.some((x) => x.id === q.id && x.optional))
          throw Error("Only optional pending steps may be removed.");
        p.steps = validateGraph({ steps: p.steps.filter((x) => x.id !== q.id) }, c.b.song, apps);
        p.approval = json([p.approval, p.steps]);
        await this.persist();
        return;
      }
    }
    const a = this.active!;
    try {
      if (a.profile && json(await this.models?.planner()) !== a.profile)
        throw Error("Model destination changed. Draft again.");
      if (a.rule && a.rule !== this.rule?.id) throw Error("Rule expired or revoked.");
      let proceed = q.mode === "continue" && a.status === "waiting for peer";
      while (a.index < a.steps.length) {
        c.ensure();
        if (this.cancelled || a.expected !== fingerprint(c)) throw Error("Session changed. Inspect the new revision.");
        const s = a.steps[a.index]!;
        const deadline = Date.now() + (s.timeoutMs ?? maxStepMs);
        let readback: string | undefined;
        if (s.op === "wait" && !proceed) {
          a.status = "waiting for peer";
          await this.persist();
          return;
        }
        proceed = false;
        if (s.op === "musicStatus") {
          if (!this.musicStatus) throw Error("Music queue unavailable");
          const job = await bounded(this.musicStatus(s.job), deadline - Date.now());
          c.ensure();
          if (job.requestDigest !== s.requestDigest || job.costLimitCents !== s.costLimitCents ||
              job.destination !== s.destination) throw Error("Music job scope changed. Review the queue.");
          if (job.state === "queued" || job.state === "running") {
            a.status = "waiting for job";
            await this.persist();
            return;
          }
          if (job.state !== "complete" || !job.sha256) throw Error("Check the original job in Music before continuing.");
          readback = Sha256.parse(job.sha256);
        }
        if ("app" in s) {
          const expected = c.apps.find((p) => p.peer === s.app);
          if (!expected?.document) throw Error("Open the reviewed project first.");
          const actual = await bounded(c.inspect(expected), Math.min(12000, deadline - Date.now()));
          c.ensure();
          if (actual.status !== "ready" || actual.document?.identity !== expected.document.identity ||
              actual.token !== expected.token || json([actual.values,actual.fields,actual.edition,actual.version,actual.activation,actual.playing,actual.recording,actual.cycle,actual.solo,actual.input]) !== json([expected.values,expected.fields,expected.edition,expected.version,expected.activation,expected.playing,expected.recording,expected.cycle,expected.solo,expected.input]))
            throw Error("Native readback changed. Review the project.");
          readback = json([actual.peer, actual.document.identity, actual.values]);
        }
        const next = apply(c.b.song, s);
        if (Date.now() > deadline) throw Error("Step timed out before dispatch.");
        a.dispatch = { step: s.id, parent: c.b.revision, manifest: json(c.b.manifest), song: json(next), deadline };
        a.status = "queued";
        await this.persist();
        c.ensure();
        a.status = "running";
        await this.persist();
        c.ensure();
        if (this.cancelled) throw Error("Plan cancelled");
        if (
          a.rule &&
          (!this.rule || this.rule.id !== a.rule || this.rule.expires <= Date.now() || scope(c) !== this.rule.scope)
        )
          throw Error("Rule no longer authorizes this step.");
        if (Date.now() >= deadline) throw Error("Step timed out before dispatch.");
        if ("value" in s) c.b = await c.save(next, a.id + "/" + s.id, deadline);
        a.status = "verifying";
        await this.persist();
        if (Date.now() > deadline || json(next) !== json(c.b.song)) throw Error("Verify the interrupted revision.");
        a.receipts.push({ id: s.id, revision: c.b.revision, manifest: json(c.b.manifest), at: Date.now(), readback });
        delete a.dispatch;
        a.index++;
        a.revision = c.b.revision;
        a.expected = fingerprint(c);
        a.status = this.cancelled ? "cancelled" : a.index === a.steps.length ? "complete" : "queued";
        await this.persist();
        if (this.cancelled) return;
      }
    } catch (err) {
      const unfinished = a.steps[a.index];
      a.status = unfinished && "value" in unfinished && ["running", "verifying"].includes(a.status)
        ? "unknown" : "blocked";
      a.reason = "Check the last receipt and destination before continuing.";
      await this.persist();
      throw err;
    }
  }
}
