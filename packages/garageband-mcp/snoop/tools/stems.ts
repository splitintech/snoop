import { mkdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { AxError, findNodes, targetOf, type AxNode } from "@snoop/ax";
import { decodeAudio, RATE, wave } from "@snoop/song";
import * as z from "zod/v4";
import { GARAGEBAND_BUNDLE as app, insideRoot } from "../config.js";
import type { Context } from "../context.js";
import { saveNew } from "../gb/files.js";
import { poll, requireNoDialog, requireProject, requireTrusted } from "../gb/state.js";
import { defineTool } from "../registry.js";
import type { TrackState } from "./tracks.js";
import type { TransportState } from "./core.js";

async function exportStems(ctx: Context, title: string, folder: string, expected?: {name: string; path: string | null}) {
  await requireTrusted(ctx);
  await requireNoDialog(ctx);
  const project = await requireProject(ctx);
  if (expected && (expected.name !== project.name || expected.path !== project.path)) throw new AxError("stale", "Expected a different GarageBand project.");
  const transport = await ctx.helper.call<TransportState>("snoop.transport", { command: "status" });
  if (transport.playing || transport.recording || transport.cycle !== false)
    throw new Error("Stop playback and recording and turn off Cycle before exporting stems.");
  const tracks = () => ctx.helper.call<TrackState[]>("snoop.tracks");
  const initial = await tracks();
  if (
    !initial.length ||
    initial.length > 128 ||
    initial.some((t) => typeof t.muted !== "boolean" || typeof t.soloed !== "boolean")
  ) {
    throw new Error("Need a readable mute and solo switch on every track (1–128 tracks).");
  }
  const identity = async () => {
    await requireNoDialog(ctx);
    const current = await requireProject(ctx);
    if (current.name !== project.name || current.path !== project.path)
      throw new AxError("stale", "Open project changed.");
    const state = await tracks();
    if (
      state.length !== initial.length ||
      state.some((t, i) => t.name !== initial[i]!.name || t.track !== initial[i]!.track)
    )
      throw new AxError("stale", "Track list changed.");
    return state;
  };
  const set = async (soloTrack?: number) => {
    const before = await identity();
    const wanted = initial.map((t) => ({
      track: t.track,
      expectedName: t.name,
      mute: soloTrack === undefined ? t.muted! : false,
      solo: soloTrack === undefined ? t.soloed! : t.track === soloTrack,
    }));
    const changes = wanted.filter((x, i) => x.solo !== before[i]!.soloed || x.mute !== before[i]!.muted);
    if (changes.length) await ctx.helper.call("snoop.tracks", { changes });
    const read = await identity();
    if (wanted.some((x, i) => x.solo !== read[i]!.soloed || x.mute !== read[i]!.muted))
      throw new Error("Mute or solo readback failed.");
  };
  const base = insideRoot(ctx.root, folder, "folder");
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, "take-"));
  const raw = join(dir, "originals");
  await mkdir(raw);
  await identity();
  const mix = await ctx.gb.exportSong(dir, title, "wav");
  const frames = (await decodeAudio(mix)).frames;
  const stems = [];
  let failure: unknown;
  try {
    for (const t of initial) {
      await set(t.track);
      const name = String(t.track).padStart(2, "0") + " " + t.name;
      const original = await ctx.gb.exportSong(raw, name, "wav");
      const state = await identity();
      if (state.some((s) => s.soloed !== (s.track === t.track) || s.muted))
        throw new Error("Mix changed during export.");
      const audio = await decodeAudio(original);
      const file = await saveNew(dir, name, ".wav", wave(audio.pcm, frames));
      stems.push({
        track: t.track,
        name: t.name,
        file,
        original,
        sourceFrames: audio.frames,
        frames,
        originallyMuted: t.muted,
      });
    }
  } catch (error) {
    failure = error;
  }
  // Restore even on failure and retain both errors if restoration fails.
  try {
      await set();
    } catch (error) {
      throw new AxError(
        "action-failed",
        "Inspect mute and solo. Restoration failed. " +
          String(error) +
          (failure ? " Initial error " + String(failure) : ""),
        true,
      );
    }
  if (failure) throw failure;
  const result = { dir, mix, frames, rate: RATE, stems, restored: true };
  return { ...result, manifest: await saveNew(dir, "manifest", ".json", JSON.stringify(result, null, 2)) };
}

function readController(nodes: AxNode[]) {
  const popup = nodes.filter(
    (n) =>
      ["AXPopUpButton", "AXComboBox"].includes(n.role) &&
      [n.description, n.title, n.identifier].some((t) => t && /midi\s*controller/i.test(t)),
  );
  if (popup.length > 1) throw new Error("Multiple MIDI controller fields are visible.");
  const selected = popup[0]?.value;
  if (typeof selected === "string" && selected.trim())
    return { selected, mpkMiniIV: /\bmpk\s*mini\s*(iv|4)\b/i.test(selected) };
}
export function stemTools(ctx: Context) {
  return [
    defineTool({
      name: "gb_export_stems",
      description:
        "Export the current mix and each track separately. Restores mute and solo. Includes muted tracks and keeps untrimmed exports beside aligned 48 kHz stereo WAVs.",
      input: z.object({
        title: z.string().trim().min(1).max(100).default("Mix"),
        folder: z.string().min(1).max(120).default("stems"),
        expected: z.strictObject({ name: z.string().min(1), path: z.string().nullable() }).optional(),
      }),
      risk: "write",
      ui: true,
      handler: async (q) => exportStems(ctx, q.title, q.folder, q.expected),
    }),
    defineTool({
      name: "gb_midi_controller_status",
      description:
        "Read the MIDI Controller selector in GarageBand Settings > Audio/MIDI. Can open the panel on request. Never changes the controller.",
      input: z.object({ openSettings: z.boolean().default(false) }),
      risk: "read",
      escalate: { when: "openSettings", risk: "write" },
      ui: true,
      handler: async ({ openSettings }) => {
        await requireTrusted(ctx);
        const snapshot = async () => {
          const { nodes, truncated } = await ctx.ax.snapshot(app, { maxNodes: 5000, maxDepth: 15 });
          if (truncated) throw new Error("Truncated Accessibility tree.");
          return nodes;
        };
        const nodes = await snapshot();
        const current = readController(nodes);
        if (current) return current;
        if (!openSettings) return { selected: null, mpkMiniIV: null, next: "Open GarageBand Settings > Audio/MIDI." };
        await ctx.ax.bringToFront(app);
        const menu = (await ctx.ax.menus(app, { maxDepth: 1 })).find((n) => n.title === "GarageBand");
        const item = menu?.items?.find((i) => i.enabled && /^(Settings|Preferences)(…|\.\.\.)?$/.test(i.title));
        if (!menu || !item) throw new Error("GarageBand Settings unavailable.");
        await ctx.ax.clickMenu(app, [menu.title, item.title]);
        const result = await poll(
          ctx,
          async () => {
            const fresh = await snapshot();
            const selected = readController(fresh);
            if (selected) return { selected };
            const tabs = findNodes(fresh, { text: "Audio/MIDI", exact: true }).filter((n) =>
              ["AXRadioButton", "AXButton"].includes(n.role),
            );
            if (tabs.length === 1) return { tab: tabs[0] };
          },
          { tries: 12, ms: 200 },
        );
        if (result?.selected) return result.selected;
        if (result?.tab) await ctx.ax.press(app, targetOf(result.tab));
        const value = await poll(ctx, async () => readController(await snapshot()), { tries: 12, ms: 200 });
        if (!value) throw new Error("GarageBand did not expose a named MIDI Controller field.");
        return value;
      },
    }),
  ];
}
