import { z } from "zod";
import { bringToFront, below, noDialogs, onlyNode, targetOf, type AxNode } from "@snoop/ax";
import { openVirtualOutput, type MidiBackend } from "@snoop/midi";
import { tool } from "./common.js";
import type { system } from "./beats.js";

const app = "com.apple.garageband10",
  label = z.string().trim().min(1).max(160);
const preset = z.strictObject({ window: label, preset: label });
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
  return { window: text(root), choices, current, parameters };
}
export function ranked(names: string[], query: string) {
  const words = [...new Set(query.toLowerCase().split(/\W+/).filter(Boolean))];
  return names
    .map((name) => ({ name, score: words.filter((w) => name.toLowerCase().includes(w)).length }))
    .filter((x) => !words.length || x.score)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, 80);
}
export function instrumentTools(sys: ReturnType<typeof system>, backend?: MidiBackend) {
  async function inspect(front = false) {
    if (!(await sys.trusted())) throw Error("Allow Accessibility for GarageBand.");
    const [proc] = (await sys.runningApps()).filter((a) => a.bundleId === app);
    if (front && proc && !proc.active) await bringToFront(app);
    if (!proc) throw Error("Bring GarageBand to the front.");
    const { nodes, truncated } = await sys.snapshot(app, { maxDepth: 24, maxNodes: 9000, includeActions: true });
    if (truncated) throw Error("Incomplete instrument tree. Select the sound manually.");
    return { ...panel(nodes), pid: proc.pid };
  }
  const verify = async (q: z.infer<typeof preset>) => {
    const p = await inspect();
    if (p.window !== q.window || p.current !== q.preset)
      throw Error("Cannot verify the loaded preset. Check the instrument window and select it manually.");
    return p;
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
      z.strictObject({ query: z.string().max(240).default("") }),
      "read",
      async ({ query }) => {
        const { choices, current, window } = await inspect();
        return { window, current, presets: ranked(choices.map(text), query), manual: !choices.length };
      },
    ),
    tool(
      "sic_parameters",
      "Read available instrument parameters and loaded preset for recall.",
      z.strictObject({}),
      "read",
      async () => {
        const { current, parameters, window } = await inspect();
        return { window, current, parameters };
      },
    ),
    tool(
      "sic_load_preset",
      "Load one exact visible preset and verify its name in the same instrument window.",
      preset.extend({ expected: label.nullable() }),
      "write",
      async (q) =>
        exclusive(async () => {
          const p = await inspect();
          if (q.window !== p.window || p.current !== q.expected || !p.current)
            throw Error("Preset changed or unreadable. Select manually.");
          const n = onlyNode(
            p.choices.filter((n) => text(n) === q.preset && n.enabled !== false && n.actions?.includes("AXPress")),
            "pressable preset",
          );
          await sys.press(app, targetOf(n));
          await sys.sleep(450);
          try {
            const after = await verify(q);
            if (after.pid !== p.pid) throw Error();
            return { loaded: after.current, parameters: after.parameters };
          } catch {
            throw Error("Uncertain preset change. Verify in GarageBand before retrying.");
          }
        }),
    ),
    tool(
      "sic_verify_sound",
      "Verify the selected preset and active instrument identity. Use sic_audition for measured output.",
      preset,
      "read",
      async (q) => {
        const { current, window } = await verify(q);
        return { current, window, selected: true, measured: false };
      },
    ),
    tool(
      "sic_audition",
      "Play one quiet, bounded note on the Snoop preview source. Isolate other MIDI listeners first.",
      preset.extend({ isolated: z.literal(true), note: z.int().min(24).max(96).default(60) }),
      "write",
      async (q) =>
        exclusive(async () => {
          const before = await verify(q);
          const out = openVirtualOutput("Snoop Instrument Preview", backend);
          try {
            const levels = await sys.measurePlayback(app, async () => {
              if ((await verify(q)).pid !== before.pid) throw Error("Instrument changed.");
              out.noteOn(0, q.note, 36);
              try {
                await sys.sleep(600);
              } finally {
                out.noteOff(0, q.note);
              }
            });
            if (levels.pid !== before.pid || !levels.aboveThreshold || (await verify(q)).pid !== before.pid)
              throw Error("No verified instrument signal.");
            return { measured: true, levels, preset: q.preset };
          } finally {
            out.close();
          }
        }),
    ),
  ];
}
