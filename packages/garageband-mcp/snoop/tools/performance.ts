import * as z from "zod/v4";
import { below, choosePopup, onlyNode, labelMatches, noDialogs, targetOf, type AxNode } from "@snoop/ax";
import { GARAGEBAND_BUNDLE as app } from "../config.js";
import type { Context } from "../context.js";
import { requireProject, requireTrusted, poll } from "../gb/state.js";
import { defineTool } from "../registry.js";
import type { TransportState } from "./core.js";
import type { TrackState } from "./tracks.js";

const label = z.string().trim().min(1).max(256);
const path = z.array(z.int().nonnegative()).min(1).max(48);
const selection = {
  project: label,
  projectPath: z.string().min(1).max(4096).nullable(),
  track: z.int().positive(),
  trackName: label,
};
const component = {
  ...selection,
  slotPath: path,
  manufacturer: label,
  instrument: label,
};
const point = z.strictObject({ x: z.number().finite(), y: z.number().finite() });
// Verify exposed musical values, never infer pitch or timing from pixels.
const musical = z.strictObject({
  pitch: label.regex(/^[A-G][♭♯#b]?-?\d{1,2}$/),
  position: label.regex(/^\d+(?:[.:| ]\d+){2,3}$/),
});
function matchesNote(node: AxNode, expected: z.infer<typeof musical>) {
  const fields = [node.title, node.description, node.value].filter((v): v is string => typeof v === "string");
  const matches = (pattern: RegExp, value: string) => {
    const found = fields.flatMap((f) => Array.from(f.matchAll(pattern), (m) => m[1]));
    return found.length > 0 && found.every((v) => v === value);
  };
  return (
    matches(/(?:^|[\s,:;])([A-G][♭♯#b]?-?\d{1,2})(?=$|[\s,;])/gu, expected.pitch) &&
    matches(/(?:^|[\s,:;])(\d+(?:[.:| ]\d+){2,3})(?=$|[\s,;])/gu, expected.position)
  );
}
const at = (n: AxNode, p: number[]) => n.path.length === p.length && n.path.every((v, i) => v === p[i]);
const rect = (node: AxNode) => {
  if (!node.position || !node.size || node.size.width <= 0 || node.size.height <= 0)
    throw Error("Expected a visible element with measured bounds.");
  return { ...node.position, ...node.size };
};
const noteRole = (n: AxNode) =>
  /^(AXButton|AXCell|AXGroup|AXImage|AXUnknown|AXValueIndicator|AXLayoutItem|AXRadioButton)$/.test(n.role);
const near = (a: number, b: number) => Math.abs(a - b) <= 1;
const matchSlot = (nodes: AxNode[], p: number[]) =>
  onlyNode(
    nodes.filter(
      (n) =>
        at(n, p) &&
        ["AXPopUpButton", "AXButton", "AXMenuButton", "AXComboBox"].includes(n.role) &&
        [n.description, n.title, n.identifier].some((s) => s && /instrument|plug[ -]?in/i.test(s)),
    ),
    "instrument slot",
  );

async function changed<T>(fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (e) {
    throw Error("Uncertain GarageBand action. Inspect the track before retrying. " + (e as Error).message);
  }
}

export function performanceTools(ctx: Context) {
  const read = async (q: z.infer<z.ZodObject<typeof selection>>) => {
    await requireTrusted(ctx);
    const status = await ctx.helper.call<TransportState>("snoop.transport", { command: "status" });
    if (status.playing || status.recording !== false) throw Error("Stop playback and recording first.");
    const tracks = await ctx.helper.call<TrackState[]>("snoop.tracks");
    const selected = tracks.filter((t) => t.selected);
    if (selected.length !== 1 || selected[0]!.track !== q.track || selected[0]!.name !== q.trackName)
      throw Error("Selected GarageBand track changed.");
    const doc = await requireProject(ctx);
    if (doc.name !== q.project || doc.path !== q.projectPath) throw Error("GarageBand project changed.");
    if (!(await ctx.ax.runningApps()).some((a) => a.bundleId === app && a.active))
      throw Error("Bring GarageBand to the front.");
    const { nodes, truncated } = await ctx.ax.snapshot(app, { maxDepth: 40, maxNodes: 5000, includeActions: true });
    if (truncated) throw Error("Incomplete GarageBand snapshot.");
    noDialogs(nodes);
    return nodes;
  };
  const registered = async (q: { instrument: string; manufacturer: string }) => {
    // Slot readback may only expose a product name. Reject identical names
    // across manufacturers rather than auditioning the wrong instrument.
    const found = (await ctx.ax.audioUnits()).filter(
      (u) => u.kind === "instrument" && u.name.trim().toLowerCase() === q.instrument.toLowerCase(),
    );
    if (found.length !== 1 || found[0]!.manufacturer !== q.manufacturer || found[0]!.name !== q.instrument)
      throw Error("Expected one registered instrument from gb_list_plugins.");
    return found[0]!;
  };
  return [
    defineTool({
      name: "gb_move_piano_note",
      risk: "write",
      ui: true,
      description:
        "Move one exposed existing piano-roll note inside its visible grid. Supply the current AX paths, note label, measured center and destination in screen points from gb_ui_snapshot. Verify its new position.",
      input: z.strictObject({
        ...selection,
        editorPath: path,
        notePath: path,
        expectedNote: label,
        musical: z.strictObject({ before: musical, after: musical }).optional(),
        from: point,
        to: point,
      }),
      handler: async (q) => {
        const locate = (nodes: AxNode[]) => {
          const editor = onlyNode(
            nodes.filter((n) => at(n, q.editorPath) && labelMatches(n, "Piano Roll")),
            "Piano Roll editor",
          );
          return { editor, notes: nodes.filter((n) => below(editor, n) && noteRole(n)) };
        };
        const { editor, notes } = locate(await read(q));
        const note = onlyNode(
          notes.filter((n) => at(n, q.notePath) && labelMatches(n, q.expectedNote)),
          "piano roll note",
        );
        if (!/(\bnote\b|\b[A-G][♭♯#b]?-?\d\b)/i.test(q.expectedNote))
          throw Error("Identify a pitched note, not a toolbar control.");
        if (q.musical) {
          const { before, after } = q.musical;
          if (!matchesNote(note, before)) throw Error("Cannot verify initial pitch and position.");
          if (before.pitch === after.pitch && before.position === after.position)
            throw Error("Expected pitch or position must change.");
        }
        const grid = rect(editor),
          box = rect(note);
        if (!near(box.x + box.width / 2, q.from.x) || !near(box.y + box.height / 2, q.from.y))
          throw Error("Note position changed.");
        if (Math.hypot(q.to.x - q.from.x, q.to.y - q.from.y) < 3) throw Error("Move at least three points.");
        for (const p of [q.from, q.to])
          if (
            p.x - box.width / 2 < grid.x ||
            p.x + box.width / 2 > grid.x + grid.width ||
            p.y - box.height / 2 < grid.y ||
            p.y + box.height / 2 > grid.y + grid.height
          )
            throw Error("Keep the note inside the visible Piano Roll.");
        const centered = (n: AxNode, p: typeof q.from) =>
          n.position &&
          n.size &&
          near(n.position.x + n.size.width / 2, p.x) &&
          near(n.position.y + n.size.height / 2, p.y) &&
          near(n.size.width, box.width) &&
          near(n.size.height, box.height);
        if (notes.some((n) => centered(n, q.to))) throw Error("Destination already occupied.");
        const fresh = locate(await read(q));
        const target = onlyNode(
          fresh.notes.filter((n) => at(n, q.notePath) && labelMatches(n, q.expectedNote) && centered(n, q.from)),
          "unchanged note",
        );
        if (JSON.stringify(rect(fresh.editor)) !== JSON.stringify(grid) || fresh.notes.some((n) => centered(n, q.to)))
          throw Error("Piano Roll changed.");
        if (q.musical && !matchesNote(target, q.musical.before)) throw Error("Piano Roll note values changed.");
        await ctx.ax.inspect(app, targetOf(target));
        return changed(async () => {
          await ctx.ax.drag(q.from, q.to, { app, steps: 20, seconds: 0.35 });
          const result = await poll(
            ctx,
            async () => {
              const next = locate(await read(q));
              if (JSON.stringify(rect(next.editor)) !== JSON.stringify(grid))
                throw Error("Piano Roll scrolled during edit.");
              if (next.notes.some((n) => centered(n, q.from))) return;
              const moved = next.notes.filter((n) => n.role === note.role && centered(n, q.to));
              return moved.length === 1 && (!q.musical || matchesNote(moved[0]!, q.musical.after))
                ? moved[0]
                : undefined;
            },
            { tries: 5, ms: 120 },
          );
          if (!result) throw Error("Note movement readback failed.");
          return {
            before: targetOf(note),
            after: targetOf(result),
            from: q.from,
            to: q.to,
            positionVerified: true,
            musicalVerified: !!q.musical,
            musical: q.musical,
          };
        });
      },
    }),
    defineTool({
      name: "gb_insert_audio_unit",
      risk: "destructive",
      ui: true,
      description:
        "Replace the selected track's visible software instrument with an exact registered Audio Unit. Requires an exposed instrument slot and AU menu in Smart Controls.",
      input: z.strictObject({
        ...component,
        expectedSlot: label,
        group: z.enum(["AU Instruments", "Audio Units"]).default("AU Instruments"),
        format: z.enum(["Stereo", "Mono", "Mono->Stereo"]).optional(),
      }),
      handler: async (q) => {
        const unit = await registered(q);
        const slot = matchSlot(await read(q), q.slotPath);
        if ((typeof slot.value === "string" && slot.value !== q.expectedSlot) || !labelMatches(slot, q.expectedSlot))
          throw Error("The current instrument slot changed.");
        if (labelMatches(slot, q.instrument)) return { unit, alreadySelected: true };
        const route = [q.group, q.manufacturer, q.instrument, ...(q.format ? [q.format] : [])];
        return changed(async () => {
          await choosePopup(
            {
              read: () => read(q),
              wait: ctx.sleep,
              press: async (t) => {
                if (at(slot, t.path)) {
                  const current = matchSlot(await read(q), q.slotPath);
                  if (current.value !== slot.value || !labelMatches(current, q.expectedSlot))
                    throw Error("The slot changed.");
                }
                return ctx.ax.press(app, t);
              },
            },
            slot,
            route,
          );
          if (
            !(await poll(ctx, async () => labelMatches(matchSlot(await read(q), q.slotPath), q.instrument), {
              tries: 8,
              ms: 180,
            }))
          )
            throw Error("Instrument readback failed.");
          return { unit, route, track: q.track, verified: true };
        });
      },
    }),
    defineTool({
      name: "gb_audition_audio_unit",
      risk: "write",
      ui: true,
      description:
        "Play a bounded low-velocity MIDI note on the verified Audio Unit slot and measure GarageBand output only. Requires an idle track and system audio capture permission.",
      input: z.strictObject({
        ...component,
        note: z.int().min(0).max(127).default(60),
        velocity: z.int().min(1).max(80).default(40),
      }),
      handler: async (q) => {
        const unit = await registered(q);
        const verify = async () => {
          if (!labelMatches(matchSlot(await read(q), q.slotPath), q.instrument))
            throw Error("Expected instrument is not selected.");
        };
        await verify();
        return changed(async () => {
          const levels = await ctx.ax.measurePlayback(app, async () => {
            await verify();
            try {
              const ending = await ctx.midi.play([
                { seconds: 0, bytes: [144, q.note, q.velocity] },
                { seconds: 0.65, bytes: [128, q.note, 0] },
              ]);
              if (ending !== "finished") throw Error("Audition interrupted.");
            } finally {
              ctx.midi.panic();
            }
          });
          await verify();
          return { unit, track: q.track, note: q.note, levels };
        });
      },
    }),
  ];
}
