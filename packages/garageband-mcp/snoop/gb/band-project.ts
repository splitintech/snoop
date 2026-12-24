import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import { join, basename, sep } from "node:path";
import { isStored } from "../../src/project.js";
import { insideRoot } from "../config.js";
import type { Context } from "../context.js";
import { requireNoDialog, requireNoProject, requireProject, requireTrusted, poll } from "./state.js";
import { copyDonor, donorProblem, readRegular } from "../svedki/band/files.js";
import { parseProjectData } from "../svedki/band/projectdata.js";
import { visibleTracks } from "../svedki/band/tracks.js";
import { verified, failed } from "../svedki/mcp/envelope.js";
import type { FromAudioSteps, Step } from "../svedki/mcp/from-audio.js";
import type { TrackState } from "../tools/tracks.js";

const identity = (p: { path: string | null; name: string }) => JSON.stringify([p.path, p.name]);
export async function saveCopy(ctx: Context, filename: string, importing = false) {
  const dir = insideRoot(ctx.root, "donors");
  const out = insideRoot(ctx.root, join("donors", filename));
  if (lstatSync(out, { throwIfNoEntry: false })) throw new Error("Copy already exists. Choose a new name.");
  await requireTrusted(ctx);
  await requireNoDialog(ctx);
  const p = await requireProject(ctx);
  mkdirSync(dir, { recursive: true });
  if (p.path && (await isStored(p.path))) {
    if (importing) throw new Error("Unexpected saved project during import.");
    if (p.modified) throw new Error("Save pending changes before copying a saved project.");
    if (join(realpathSync(dir), filename).startsWith(realpathSync(p.path) + sep))
      throw new Error("Cannot copy a project into itself.");
    const issue = donorProblem(p.path);
    if (issue) throw new Error(issue.reason);
    mkdirSync(out);
    copyDonor(p.path, out, new Set());
    const after = await requireProject(ctx);
    if (identity(after) !== identity(p) || after.modified)
      throw new Error("Project changed during copy. Inspect the copy before using it.");
  } else {
    const result = await ctx.gb.saveProject(basename(filename, ".band"), dir);
    const after = await requireProject(ctx);
    if (
      !after.path ||
      after.modified ||
      realpathSync(after.path) !== realpathSync(out) ||
      realpathSync(result) !== realpathSync(out)
    )
      throw new Error("Save As destination could not be confirmed. Check GarageBand before retrying.");
  }
  const problem = donorProblem(out);
  if (problem) throw new Error(problem.reason);
  const parsed = parseProjectData(readRegular(join(out, "Alternatives", "000", "ProjectData"), 16 * 1024 * 1024));
  if (!parsed.ok) throw new Error("ProjectData readback failed. Inspect the saved copy.");
  return { path: out, tracks: visibleTracks(parsed.value) };
}

// These are internal steps of a single locked, approved import. Only the newly
// created guide may be closed, after GarageBand confirms the saved path.
export function importSteps(ctx: Context): Pick<FromAudioSteps, "project" | "tracks" | "transport"> {
  let guide: string | undefined;
  const guard = async () => {
    await requireNoDialog(ctx);
    if (!guide || identity(await requireProject(ctx)) !== guide)
      throw new Error("Guide project changed. Import stopped.");
  };
  const guideTrack = async () => {
    const tracks = await ctx.helper.call<TrackState[]>("snoop.tracks");
    const match = tracks.filter((t) => t.name === "Guide");
    if (match.length !== 1) throw new Error("Could not identify one Guide track.");
    return match[0]!.track;
  };
  const step: Step = async (input) => {
    const q = input as { command: string; path: string; filename: string; count: number };
    const op = q.command;
    try {
      if (op === "open_midi") {
        await requireTrusted(ctx);
        await requireNoProject(ctx);
        await ctx.gb.openMidi(insideRoot(ctx.root, q.path));
        const p = await poll(ctx, async () => (await ctx.gb.getStatus()).documents[0]);
        if (!p || (p.path && (await isStored(p.path)))) throw new Error("Could not verify the newly imported guide.");
        guide = identity(p);
      } else if (op === "open_band") {
        await requireNoProject(ctx);
        const file = insideRoot(ctx.root, q.path);
        await ctx.gb.openFile(file);
        const opened = await poll(ctx, async () => (await ctx.gb.getStatus()).documents[0]?.path);
        if (!opened || realpathSync(opened) !== realpathSync(file)) throw new Error("The new project did not open.");
        return verified(op, { tracks: await ctx.helper.call("snoop.tracks") });
      } else {
        await guard();
        if (op === "add_audio") {
          for (let i = 0; i < q.count; i++) {
            await guard();
            await guideTrack();
            await ctx.helper.call("snoop.addTrack", { kind: "audio" });
          }
        } else if (op === "mute") {
          const track = await guideTrack();
          const read = await ctx.helper.call<TrackState[]>("snoop.tracks", {
            changes: [{ track, expectedName: "Guide", mute: true }],
          });
          if (!read.some((t) => t.name === "Guide" && t.track === track && t.muted))
            throw new Error("Guide mute not confirmed.");
        } else if (op === "set_metronome") {
          const state = await ctx.helper.call<{ metronome?: boolean }>("snoop.transport", {
            command: "status",
            metronome: false,
          });
          if (state.metronome !== false) throw new Error("Metronome change not confirmed.");
        } else if (op === "save_copy") {
          const copy = await saveCopy(ctx, q.filename, true);
          const open = await requireProject(ctx);
          if (!open.path || open.modified || realpathSync(open.path) !== realpathSync(copy.path))
            throw new Error("Guide changed after save.");
          await ctx.gb.closeProject();
          await requireNoProject(ctx);
          return verified(op, copy);
        } else throw new Error("Unknown import step");
      }
      return verified(op, {});
    } catch (e) {
      return failed(op, "READBACK_MISMATCH", String(e), { safe_to_retry: false, write_attempted: true });
    }
  };
  return { project: step, tracks: step, transport: step };
}
