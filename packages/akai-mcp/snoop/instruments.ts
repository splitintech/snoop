import { z } from "zod";
import { bringToFront, below, noDialogs, onlyNode, targetOf, type AxNode } from "@snoop/ax";
import { openVirtualOutput, type MidiBackend } from "@snoop/midi";
import { tool } from "./common.js";
import type { system } from "./beats.js";

const app = "com.apple.garageband10",
  label = z.string().trim().min(1).max(160);
const preset = z.strictObject({ window: label, preset: label });
const confirmation = preset.extend({ confirmOpaque: z.boolean().default(false) });
const settings = z
  .array(z.strictObject({ name: label, value: z.number().finite() }))
  .min(1)
  .max(64);
const context = z.strictObject({
  genre: label.optional(),
  role: label.optional(),
  arrangement: label.optional(),
  tempo: z.number().min(20).max(999).optional(),
});
const match = /\bstudio instrument collection\b/i;
const text = (n: AxNode) => n.title || n.description || "";
export function panel(nodes: AxNode[]) {
  noDialogs(nodes);
  const root = onlyNode(
    nodes.filter((n) => n.role === "AXWindow" && match.test(text(n))),
    "Studio Instrument Collection window",
  );
  const inside = nodes.filter((n) => below(root, n));
  const list = inside.filter((n) => ["AXTable", "AXList", "AXOutline"].includes(n.role) && /presets?/i.test(text(n)));
  const choices = inside.filter(
    (n) =>
      list.some((l) => below(l, n)) &&
      ["AXRow", "AXCell", "AXButton"].includes(n.role) &&
      text(n).length > 0 &&
      text(n).length <= 160,
  );
  const selected = inside.filter((n) => /^((current|loaded) )?preset$/i.test(text(n)) && typeof n.value === "string");
  const current = selected.length === 1 ? String(selected[0]!.value) : null;
  const parameters = inside
    .filter((n) => ["AXSlider", "AXValueIndicator"].includes(n.role) && text(n) && n.value !== undefined)
    .slice(0, 64)
    .map((n) => ({ name: text(n), value: n.value }));
  const sliders = inside.filter(
    (n) => n.role === "AXSlider" && n.enabled !== false && text(n) && typeof n.value === "number",
  );
  return { window: text(root), choices, current, parameters, sliders, windowPath: root.path };
}
// Match labels deterministically. Context can reorder a query, never invent a preset.
export function ranked(names: string[], query: string, hints: z.infer<typeof context> = {}, offset = 0) {
  const words = (v?: string) => [
    ...new Set(
      (v ?? "")
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean),
    ),
  ];
  const requested = words(query);
  const groups = [
    ["role", words(hints.role), 6],
    ["genre", words(hints.genre), 3],
    ["arrangement", words(hints.arrangement), 2],
  ] as const;
  return [...new Set(names)]
    .map((name) => {
      const value = name.toLowerCase();
      const hits = (labels: string[]) => labels.filter((t) => value.includes(t)).length;
      const matched = hits(requested);
      let score = matched * 10;
      const reasons: string[] = [];
      for (const [reason, labels, weight] of groups) {
        const count = hits(labels);
        if (count) {
          score += count * weight;
          reasons.push(reason);
        }
      }
      if (hints.tempo) {
        const bpm = Number(value.match(/\b(\d{2,3})\s*bpm\b/)?.[1]);
        const close = bpm && Math.abs(hints.tempo - bpm) <= 5;
        const feel =
          hints.tempo < 90
            ? /\b(slow|soft|ambient)\b/
            : hints.tempo > 130
              ? /\b(fast|pluck|short)\b/
              : /\b(midtempo|groove)\b/;
        if (close || (!bpm && feel.test(value))) {
          score += close ? 5 : 1;
          reasons.push("tempo");
        }
      }
      return { name, score, reasons, matched };
    })
    .filter((x) => !requested.length || x.matched)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(offset, offset + 80);
}
export function instrumentTools(sys: ReturnType<typeof system>, backend?: MidiBackend) {
  async function inspect(front = false) {
    if (!(await sys.trusted())) throw Error("Allow Accessibility for GarageBand.");
    const apps = (await sys.runningApps()).filter((a) => a.bundleId === app);
    if (apps.length !== 1) throw Error("Open one GarageBand instance.");
    const [proc] = apps;
    if (front && proc && !proc.active) await bringToFront(app);
    if (!proc) throw Error("Bring GarageBand to the front.");
    const { nodes, truncated } = await sys.snapshot(app, { maxDepth: 24, maxNodes: 9000, includeActions: true });
    if (truncated) throw Error("Incomplete instrument tree. Select the sound manually.");
    return { ...panel(nodes), pid: proc.pid, active: proc.active };
  }
  const verify = async (q: z.infer<typeof preset> & { confirmOpaque?: boolean }) => {
    const p = await inspect();
    if (p.window !== q.window || (p.current !== q.preset && !(q.confirmOpaque && p.current === null)))
      throw Error("Cannot verify the loaded preset. Check the instrument window and select it manually.");
    return p;
  };
  type State = Awaited<ReturnType<typeof inspect>>;
  const identity = (p: State) => JSON.stringify([p.pid, p.window, p.windowPath, p.current, p.parameters]);
  let receipt:
    | { id: string; preset: string; expires: number; levels: Awaited<ReturnType<typeof sys.measurePlayback>> }
    | undefined;
  const stable = async (q: z.infer<typeof preset>, before: State) => {
    const p = await verify(q);
    if (!p.active || before.pid !== p.pid || String(p.windowPath) !== String(before.windowPath))
      throw Error("Instrument changed.");
    return p;
  };
  const restore = async (q: z.infer<typeof preset>, parameters: z.infer<typeof settings>, before: State) => {
    if (new Set(parameters.map((p) => p.name)).size !== parameters.length) throw Error("Duplicate parameters.");
    const check = async (param: { name: string; value: number }) => {
      const p = await stable(q, before);
      const n = onlyNode(
        p.sliders.filter((n) => text(n) === param.name),
        "named parameter",
      );
      const target = targetOf(n);
      const info = await sys.inspect(app, target);
      if (
        !info.settable.includes("AXValue") ||
        typeof info.min !== "number" ||
        typeof info.max !== "number" ||
        info.min > param.value ||
        info.max < param.value ||
        info.value !== n.value
      )
        throw Error("Unavailable or stale parameter.");
      return target;
    };
    for (const parameter of parameters) await check(parameter);
    for (const parameter of parameters) await sys.setValue(app, await check(parameter), parameter.value);
    const after = await stable(q, before);
    for (const { name, value } of parameters)
      if (
        onlyNode(
          after.sliders.filter((n) => text(n) === name),
          "restored parameter",
        ).value !== value
      )
        throw Error("Parameter readback failed.");
    return after;
  };
  let busy = false;
  const exclusive = async <T>(fn: () => Promise<T>) => {
    if (busy) throw Error("An instrument operation is active.");
    busy = true;
    try {
      await inspect(true);
      return await fn();
    } finally {
      busy = false;
    }
  };
  return [
    tool(
      "sic_status",
      "Find registered Studio Instrument Collection Audio Units.",
      z.strictObject({}),
      "read",
      async () => {
        const units = (await sys.audioUnits()).filter((u) => u.kind === "instrument" && match.test(u.name));
        return { registered: units.length > 0, units, format: "AU" };
      },
    ),
    tool(
      "sic_search_presets",
      "Rank exposed instrument presets by search, genre, tempo and role words. Does not select anything.",
      z.strictObject({
        query: z.string().max(240).default(""),
        context: context.optional(),
        offset: z.int().min(0).max(9000).default(0),
      }),
      "read",
      async ({ query, context, offset }) => {
        const { choices, current, window } = await inspect();
        const names = [...new Set(choices.map(text))];
        const presets = ranked(names, query, context, offset);
        const alternatives = !presets.length && !offset ? ranked(names, "", context).slice(0, 5) : [];
        return { window, current, presets, alternatives, totalVisible: names.length, manual: !choices.length };
      },
    ),
    tool(
      "sic_parameters",
      "Read available instrument parameters and loaded preset for recall.",
      z.strictObject({}),
      "read",
      async () => {
        const { current, parameters, window, sliders } = await inspect();
        const adjustable = sliders
          .filter((n) => sliders.filter((m) => text(m) === text(n)).length === 1)
          .slice(0, 64)
          .map((n) => ({ name: text(n), value: n.value }));
        return { window, current, parameters, adjustable };
      },
    ),
    tool(
      "sic_load_preset",
      "Load one exact visible preset and verify its name in the same instrument window.",
      preset.extend({ expected: label.nullable(), settings: settings.optional() }),
      "write",
      async (q) =>
        exclusive(async () => {
          const p = await inspect();
          if (!p.active || q.window !== p.window || p.current !== q.expected || !p.current)
            throw Error("Preset changed or unreadable. Select manually.");
          receipt = undefined;
          if (q.preset !== p.current) {
            const n = onlyNode(
              p.choices.filter((n) => text(n) === q.preset && n.enabled !== false && n.actions?.includes("AXPress")),
              "pressable preset",
            );
            await sys.press(app, targetOf(n));
            await sys.sleep(450);
          }
          try {
            const after = q.settings ? await restore(q, q.settings, p) : await stable(q, p);
            return { loaded: after.current, parameters: after.parameters, restored: q.settings?.length ?? 0 };
          } catch {
            throw Error("Uncertain preset change. Verify in GarageBand before retrying.");
          }
        }),
    ),
    tool(
      "sic_verify_sound",
      "Verify the selected preset and active instrument identity. Use sic_audition for measured output.",
      confirmation,
      "read",
      async (q) => {
        const p = await verify(q);
        const measured =
          !!receipt && receipt.expires >= Date.now() && receipt.id === identity(p) && receipt.preset === q.preset;
        return {
          current: p.current,
          window: p.window,
          selected: p.current === q.preset,
          ownerAssisted: p.current === null,
          measured,
          ...(measured ? { levels: receipt!.levels } : {}),
        };
      },
    ),
    tool(
      "sic_audition",
      "Play one quiet, bounded note on the Snoop preview source. Isolate other MIDI listeners first.",
      confirmation.extend({ isolated: z.literal(true), note: z.int().min(24).max(96).default(60) }),
      "write",
      async (q) =>
        exclusive(async () => {
          receipt = undefined;
          const before = await verify(q);
          if (!before.active) throw Error("Focus the instrument first.");
          const out = openVirtualOutput("Snoop Instrument Preview", backend);
          try {
            const levels = await sys.measurePlayback(app, async () => {
              const live = await verify(q);
              if (!live.active || identity(live) !== identity(before)) throw Error("Instrument changed.");
              out.noteOn(0, q.note, 36);
              try {
                await sys.sleep(600);
              } finally {
                out.noteOff(0, q.note);
              }
            });
            const after = await verify(q);
            if (
              levels.pid !== before.pid ||
              !levels.aboveThreshold ||
              !after.active ||
              identity(after) !== identity(before)
            )
              throw Error("No verified instrument signal.");
            receipt = { id: identity(after), preset: q.preset, expires: Date.now() + 30000, levels };
            return { measured: true, levels, preset: q.preset, ownerAssisted: after.current === null };
          } finally {
            out.close();
          }
        }),
    ),
  ];
}
