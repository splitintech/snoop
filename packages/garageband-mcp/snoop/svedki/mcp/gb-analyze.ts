// Adapted from svedki/gb-mcp at 72acd9ed1059ebe95aa44fdcb84e5e656bc4f1da (MIT). See derived/svedki/LICENSE.
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 rafaqat
import { z } from "zod";
import { existsSync, lstatSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { resolveWorkspaceFile, workspaceOutputDir } from "../workspace/paths.js";
import { recordSource, sourceOf } from "../workspace/stem-source.js";
import type { ModelSidecar } from "../models/sidecar.js";
import { verified, failed, type Envelope } from "./envelope.js";

export const AUDIO_EXTENSIONS = [".wav", ".aif", ".aiff", ".flac"] as const;
const MAX_IMAGE_SUFFIX = 99;

export const GbAnalyzeInput = z.discriminatedUnion("command", [
  z.object({ command: z.literal("map"), path: z.string(), key: z.string().optional(), melody: z.boolean().optional() }).strict(),
  z.object({ command: z.literal("lyrics"), path: z.string(), lyrics: z.string().min(1).max(8000), language: z.string().min(2).max(8).optional() }).strict(),
]);
const MAP_STEMS = ["vocals", "drums", "bass", "other"] as const;

/**
 * The first free analysis/<stem><suffix>[-n]<ext> — analysis/ made only inside the workspace (a linked analysis/
 * must not carry writes elsewhere; security review of M13.6). The sidecar's exclusive create is the final guard.
 */
function analysisPathFor(op: string, workspace: string, audioPath: string, suffix: string, ext: string): { ok: true; path: string } | { ok: false; envelope: Envelope } {
  const dir = workspaceOutputDir(workspace, "analysis", true);
  if (!dir.ok) return { ok: false, envelope: failed(op, dir.error.code, `analysis/: ${dir.error.message}`) };
  const stem = basename(audioPath, extname(audioPath));
  for (let n = 1; n <= MAX_IMAGE_SUFFIX; n++) {
    const candidate = join(dir.value, n === 1 ? `${stem}${suffix}${ext}` : `${stem}${suffix}-${n}${ext}`);
    if (!occupied(candidate)) return { ok: true, path: candidate };
  }
  return { ok: false, envelope: failed(op, "FILE_EXISTS", `too many ${ext} files for this name in analysis/`) };
}

/** Anything at this name — a file, a folder, a link — counts: never write through it. */
function occupied(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** listener: the M8 model sidecar (beats/grid, key, genre ranking); optional — without it `ml` says so.
 * sections: the all-in-one engine's sidecar (scripts/install-engines.sh sections) — the map's sections. */
export type GbAnalyzeDeps = { workspaceDir: string; listener?: ModelSidecar; sections?: ModelSidecar };

export function createGbAnalyze(deps: GbAnalyzeDeps) {
  const resolveAudio = (op: string, path: string) => {
    const r = resolveWorkspaceFile(deps.workspaceDir, path, AUDIO_EXTENSIONS);
    return r.ok ? r : { ok: false as const, envelope: failed(op, r.error.code, r.error.message, { hint: "paths are relative to the workspace (gb-mcp's out/ folder)" }) };
  };

  return async function gbAnalyze(input: unknown): Promise<Envelope> {
    const parsed = GbAnalyzeInput.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      return failed("gb_analyze", "INPUT_INVALID", `${issue.path.join(".") || "command"}: ${issue.message}`,
        { hint: "Use map or lyrics" });
    }
    const cmd = parsed.data;
    const op = `gb_analyze.${cmd.command}`;

    const sidecarFailure = (e: { code: string; message: string }) => failed(op, e.code === "SIDECAR_UNAVAILABLE" ? "DEPENDENCY_MISSING" : "ANALYSIS_FAILED", e.message);
    /** The recording's stems in stems/ — separated first (Demucs) when they are missing. */
    const stemsOf = async (wav: string): Promise<{ ok: true; stems: Record<(typeof MAP_STEMS)[number], string> } | { ok: false; envelope: Envelope }> => {
      const dir = workspaceOutputDir(deps.workspaceDir, "stems", true);
      if (!dir.ok) return { ok: false, envelope: failed(op, dir.error.code, dir.error.message) };
      const base = basename(wav, extname(wav));
      const stems = Object.fromEntries(MAP_STEMS.map((s) => [s, join(dir.value, `${base}-${s}.wav`)])) as Record<(typeof MAP_STEMS)[number], string>;
      const present=MAP_STEMS.filter(s=>occupied(stems[s]));
      if(present.length && (present.length!==MAP_STEMS.length || present.some(s=>!lstatSync(stems[s]).isFile())))
        return {ok:false,envelope:failed(op,"FILE_EXISTS","Incomplete or linked stems. Choose a new recording name.")};
      if (present.length) {
        // reused only when they were made from THIS recording
        const whose = sourceOf(dir.value, base, wav);
        if (whose !== "match") {
          return { ok: false, envelope: failed(op, "FILE_EXISTS", whose === "other"
            ? `stems/${base}-*.wav were made from another recording (or this one changed); nothing analysed`
            : `stems/${base}-*.wav exist but gb-mcp cannot tell which recording they came from; nothing analysed`, {
            hint: "move or delete those stems (or give the recording another name), then retry",
          }) };
        }
        return { ok: true, stems };
      }
      const sep = await deps.listener!.run("stems", { op: "separate", wav, out_dir: dir.value });
      if (!sep.ok) return { ok: false, envelope: sidecarFailure(sep.error) };
      if (!MAP_STEMS.every((s) => existsSync(stems[s])&&lstatSync(stems[s]).isFile())) return { ok: false, envelope: failed(op, "ANALYSIS_FAILED", "the separation wrote no stems") };
      recordSource(dir.value, base, wav);
      return { ok: true, stems };
    };

    if (cmd.command === "lyrics") {
      const audio = resolveAudio(op, cmd.path);
      if (!audio.ok) return audio.envelope;
      if (!deps.listener) return failed(op, "DEPENDENCY_MISSING", "the model sidecar is not set up (models/.venv)", { hint: "install the models: scripts/install.sh --with-models" });
      let voice = audio.value;
      if (!basename(voice).toLowerCase().endsWith("-vocals.wav")) { // a mix: transcribe its vocal stem
        const st = await stemsOf(audio.value);
        if (!st.ok) return st.envelope;
        voice = st.stems.vocals;
      }
      const r = await deps.listener.run("lyrics", { wav: voice, lyrics: cmd.lyrics, ...(cmd.language ? { language: cmd.language } : {}) });
      if (!r.ok) return sidecarFailure(r.error);
      return verified(op, r.value);
    }

    if (cmd.command === "map") {
      const audio = resolveAudio(op, cmd.path);
      if (!audio.ok) return audio.envelope;
      if (!deps.listener) return failed(op, "DEPENDENCY_MISSING", "the model sidecar is not set up (models/.venv)", { hint: "install the models: scripts/install.sh --with-models" });
      const st = await stemsOf(audio.value);
      if (!st.ok) return st.envelope;
      const stems = st.stems;
      const mapPath = analysisPathFor(op, deps.workspaceDir, audio.value, "-map", ".json");
      if (!mapPath.ok) return mapPath.envelope;
      const out = mapPath.path;
      const warnings: string[] = [];
      let sections: unknown;
      if (!deps.sections) warnings.push("no sections: the section engine is not installed (./scripts/install-engines.sh sections, then restart)");
      else { // M13.13: all-in-one on the same stems (it would separate them again itself)
        const found = await deps.sections.run("sections", { wav: audio.value, stems });
        if (found.ok) sections = (found.value as { sections?: unknown }).sections;
        else warnings.push(`no sections: ${found.error.message}`);
      }
      const r = await deps.listener.run("map", { wav: audio.value, stems, out, ...(cmd.key ? { key: cmd.key } : {}), ...(cmd.melody === false ? { melody: false } : {}),
        ...(sections !== undefined ? { sections } : {}) });
      if (!r.ok) return sidecarFailure(r.error);
      if (!existsSync(out)) return failed(op, "ANALYSIS_FAILED", "the map file was not written");
      return verified(op, { ...(r.value as object), stems }, warnings.length ? warnings : undefined);
    }

    throw new Error("Unexpected analysis command");
  };
}
