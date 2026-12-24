// Snoop names for the MIT svedki/gb-mcp operations, pinned in derived/svedki.
import { existsSync } from "node:fs";
import { join, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import * as z from "zod/v4";
import { AxError } from "@snoop/ax";
import type { Context } from "../context.js";
import { defineTool, toolsetPolicy, type Risk, type ToolDefinition } from "../registry.js";
import { importSteps, saveCopy } from "../gb/band-project.js";
import { stemAudio } from "../gb/stem-audio.js";
import { requireNoProject, requireTrusted } from "../gb/state.js";
import { createModelSidecar, type ModelSidecar } from "../svedki/models/sidecar.js";
import { createGmRenderer } from "../svedki/render/gm-renderer.js";
import { createGbSong, GbSongInput } from "../svedki/mcp/gb-song.js";
import { createGbStem, GbStemInput } from "../svedki/mcp/gb-stem.js";
import { createGbBand, GbBandInput } from "../svedki/mcp/gb-band.js";
import { createGbAnalyze, GbAnalyzeInput } from "../svedki/mcp/gb-analyze.js";
import { createGbGenerate, GbGenerateInput } from "../svedki/mcp/gb-generate.js";
import { createFromAudio, FromAudioInput, type Step } from "../svedki/mcp/from-audio.js";
import type { Envelope } from "../svedki/mcp/envelope.js";

export function unwrap(result: Envelope) {
  if (result.status === "uncertain") throw new AxError("action-failed", result.hint, true);
  if (result.status === "failed") {
    const message =
      result.error +
      " — " +
      result.message +
      (result.error === "DEPENDENCY_MISSING" ? " See docs/garageband-production.md." : "");
    if (result.write_attempted || !result.safe_to_retry) throw new AxError("action-failed", message, true);
    throw new Error(message);
  }
  return result.warnings?.length ? { ...(result.data as object), warnings: result.warnings } : result.data;
}

// The executable, working directory and environment come from the owner only.
// Closing a one-shot worker also prevents an idle Python child from holding stdio open.
function model(env: NodeJS.ProcessEnv, engine?: string): ModelSidecar | undefined {
  const cwd = env.SNOOP_GB_MODELS_DIR;
  const home = engine ? env.SNOOP_GB_ENGINE_DIR : cwd;
  if (!toolsetPolicy(env)("gb.models") || !cwd || !home || !isAbsolute(cwd) || !isAbsolute(home)) return;
  const command = join(home, engine ?? "", ".venv", "bin", "python");
  if (!existsSync(command) || !existsSync(join(cwd, "gbmodels/server.py"))) return;
  return {
    close() {},
    async run(name, inputs) {
      const worker = createModelSidecar({
        cwd,
        command,
        args: ["-m", "gbmodels.server"],
        startTimeoutMs: 120000,
        timeoutMs: engine ? 45 * 60_000 : 10 * 60_000,
        env: engine ? { GBMODELS_ENV: engine } : {},
      });
      try {
        return await worker.run(name, inputs);
      } finally {
        worker.close();
      }
    },
  };
}
function route(options: readonly z.ZodObject[], run: Step) {
  return (command: string, name: string, description: string, risk: Risk): ToolDefinition => {
    const choice = options.find((o) => o.shape.command.value === command);
    if (!choice) throw new Error("Unknown command " + command);
    const { command: _, ...shape } = choice.shape;
    return defineTool({
      name,
      description,
      risk,
      input: z.strictObject(shape),
      handler: async (args) => unwrap(await run({ ...args, command })),
    });
  };
}
export function productionTools(ctx: Context, env: NodeJS.ProcessEnv): ToolDefinition[] {
  const workspaceDir = ctx.root;
  const listener = model(env);
  const analyze = createGbAnalyze({ workspaceDir, listener, sections: model(env, "sections") });
  const song = createGbSong({
    workspaceDir,
    models: listener,
    map: analyze,
    gmRenderer: createGmRenderer({
      binary: fileURLToPath(new URL("../../../bin/gm-render", import.meta.url)),
      timeoutMs: 180000,
    }),
  });
  const band = createGbBand({ workspaceDir });
  const stem = createGbStem({ workspaceDir, models: listener ?? stemAudio });
  const separate = createGbStem({ workspaceDir, models: listener, roformer: model(env, "roformer") });
  const generate = createGbGenerate({
    workspaceDir,
    listener,
    engines: { ace_step: model(env, "ace-step"), mulacover: model(env, "mulacover") },
    aceExamplesDir:
      env.SNOOP_GB_ENGINE_DIR && isAbsolute(env.SNOOP_GB_ENGINE_DIR)
        ? join(env.SNOOP_GB_ENGINE_DIR, "ace-step/examples/text2music")
        : undefined,
  });
  const score = route(GbSongInput.options, song);
  const project = route(GbBandInput.options, band);
  const audio = route(GbStemInput.options, stem);
  const gen = route(GbGenerateInput.options, generate);
  const lyrics = route(GbAnalyzeInput.options, analyze);
  const filename = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 _-]{0,58}[A-Za-z0-9_-]\.band$|^[A-Za-z0-9]\.band$/);
  return [
    defineTool({
      name: "gb_save_copy",
      description:
        "Copy a clean saved project or Save As for an untitled song into donors/. Refuses replacement and verifies ProjectData.",
      risk: "write",
      ui: true,
      input: z.strictObject({ filename }),
      handler: async (q) => saveCopy(ctx, q.filename),
    }),
    defineTool({
      name: "gb_new_project_from_audio",
      description:
        "Map and separate workspace audio, make a muted guide with eight audio tracks and open the reconstructed .band. Requires local gb.models and an empty GarageBand session. Use dry_run to inspect steps.",
      risk: "write",
      ui: true,
      input: FromAudioInput.omit({ command: true }).extend({
        filename: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 _-]{0,53}\.band$/),
      }),
      handler: async (q) => {
        if (!q.dry_run) {
          if (!listener) throw new Error("Enable gb.models and configure SNOOP_GB_MODELS_DIR first.");
          await requireTrusted(ctx);
          await requireNoProject(ctx);
        }
        const build = createFromAudio({ analyze, song, band, ...importSteps(ctx) }, workspaceDir);
        return unwrap(await build({ ...q, command: "from_audio" }));
      },
    }),
    score(
      "preview",
      "gb_score_preview",
      "Preview a Song JSON section as a grid. Use gb_score_spec_schema with a template for an example.",
      "read",
    ),
    score(
      "band_plan",
      "gb_band_plan",
      "Plan .band placements for the audio clips of a 4/4 Song JSON arrangement.",
      "read",
    ),
    score(
      "render_draft",
      "gb_render_draft",
      "Render a Song JSON draft to a new WAV with the Mac General MIDI synth.",
      "draft",
    ),
    score(
      "infill",
      "gb_infill",
      "Regenerate melodic parts of one Song JSON section with the local infill model.",
      "draft",
    ),
    score(
      "transcribe",
      "gb_transcribe_audio",
      "Separate, map and transcribe workspace audio to Song JSON using installed local models.",
      "draft",
    ),
    project(
      "inspect",
      "gb_inspect_band_file",
      "Inspect tempo, length, MIDI regions and audio placements of a workspace .band package.",
      "read",
    ),
    project(
      "build",
      "gb_build_band_file",
      "Build a new project in bands/ from a saved donor, audio placements and optional MIDI replacements.",
      "draft",
    ),
    audio("inspect", "gb_inspect_stem", "Measure a workspace stem and estimate its beat rate.", "read"),
    audio(
      "prepare",
      "gb_prepare_stem",
      "Time-stretch and transpose workspace audio into a fresh WAV in stems/. Uses local ffmpeg or the configured model worker.",
      "draft",
    ),
    route(GbStemInput.options, separate)(
      "separate",
      "gb_separate_stems",
      "Separate local audio into voice, drums, bass and other stems using installed models.",
      "draft",
    ),
    lyrics(
      "lyrics",
      "gb_check_lyrics",
      "Check supplied lyrics against local audio with the installed vocal transcription model.",
      "draft",
    ),
    gen(
      "start",
      "gb_generate_audio",
      "Start local ACE-Step or MuLaCover generation. MuLaCover weights and outputs are for non-commercial use only. Poll gb_generate_audio_status with the returned job.",
      "draft",
    ),
    gen(
      "examples",
      "gb_generate_audio_examples",
      "Search local ACE-Step prompt examples by description and language.",
      "read",
    ),
    defineTool({
      name: "gb_generate_audio_status",
      description: "Read a generation job or list jobs when job is omitted.",
      risk: "read",
      input: z.strictObject({ job: GbGenerateInput.options[1].shape.job.optional() }),
      handler: async (q) => unwrap(await generate(q.job ? { command: "status", job: q.job } : { command: "list" })),
    }),
  ];
}
