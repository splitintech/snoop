import * as z from "zod/v4";
import type { Operation } from "@splitin/spiderman-contracts";
import { ConnectorError } from "@splitin/spiderman-contracts";

export type Args = Record<string, unknown>;
export type Risk = Operation["risk"];
export type App = "lmms" | "garageband" | "akai";
export interface Spec {
  name: string;
  description: string;
  toolset: string;
  provider: App | "song";
  risk: Risk;
  escalate?: { when: string; risk: Risk };
  job?: boolean;
  resourceKey?: string;
  inputSchema: Record<string, unknown>;
}
export interface Tool extends Spec {
  validate(args: Args): Promise<Args>;
  sourceDigest?(args: Args): Promise<string>;
  run(args: Args): Promise<unknown>;
}
export interface Port {
  tools: Tool[];
  close(): Promise<void>;
}
export function schema(input: z.ZodType) {
  return z.toJSONSchema(input, { io: "input", unrepresentable: "any", cycles: "ref" }) as Args;
}
export function publicSpec({ validate, run, sourceDigest, ...spec }: Tool): Spec {
  return spec;
}
export const riskOf = (t: Spec, args: Args): Risk => (t.escalate && args[t.escalate.when] ? t.escalate.risk : t.risk);
export function failure(error: unknown, mutating: boolean) {
  const msg = error instanceof Error ? error.message : "Tool failed";
  const uncertain =
    error instanceof ConnectorError
      ? error.uncertain
      : /uncertain|unknown_outcome/i.test(msg) ||
        (mutating &&
          /timeout|timed out|did not respond|stopped at step|worker exited|project changed|restore|readback failed|did not produce/i.test(
            msg,
          ));
  return { uncertain, message: msg.slice(0, 2048) };
}

const reads = new Set(
  "environment export_info get_started inspect_project list_external_tools read_pattern validate_project describe_persona get_phrase list_blueprints list_composer_profiles list_personas list_phrases music_theory resolve_chords describe_plugin get_track list_instruments list_presets list_soundfonts get_notes list_drum_kits energy_curve inspect_arrangement lint_arrangement quality_report find_loop_points list_samples list_tagged search_sounds inspect_effects list_dj_effects list_effects atelier_describe_instrument atelier_list_instruments analyze_audio compare_to_reference get_taste list_generations rank_candidates read_feedback show_generation live_inspect live_parameters live_read_automation list_r2_assets".split(
    " ",
  ),
);
export function lmmsRisk(name: string): Risk {
  const n = name.slice(5);
  if (reads.has(n)) return "read";
  if (n === "publish_to_r2" || n === "write_loop_points") return "destructive";
  if (
    n.startsWith("live_") ||
    /^(open_in_lmms|rate_phrase|rate_generation|remember_taste|tag_sound|fetch_kit|save_phrase|backfill_catalog|build_sound_catalogue)$/.test(
      n,
    )
  )
    return "write";
  return "draft";
}
export function appSpec(
  app: App,
  t: { name: string; description: string; toolset: string; input: z.ZodType; risk?: Risk; escalate?: Spec["escalate"] },
): Spec {
  const { name, description, toolset } = t;
  let risk = t.risk ?? lmmsRisk(name);
  if (
    toolset === "gb.play" ||
    /^(akai_(start_recording|stop_recording|listen_controls)|gb_(all_notes_off|export_song|export_stems|render_preview|save_copy))$/.test(
      name,
    )
  )
    risk = "write";
  if (["gb_delete_track", "gb_save_project", "gb_close_project", "gb_run_plan"].includes(name)) risk = "destructive";
  const inputSchema = schema(t.input);
  const escalate =
    app === "lmms" && Object.hasOwn((inputSchema.properties ?? {}) as Args, "overwrite")
      ? { when: "overwrite", risk: "destructive" as const }
      : name === "akai_settings_guide"
        ? { when: "listenMs", risk: "write" as const }
        : t.escalate;
  const job =
    /^gb_(move_piano_note|insert_audio_unit|audition_audio_unit|save_copy|build_band_file|inspect_stem|prepare_stem|separate_stems|generate_audio$|transcribe_audio|check_lyrics|infill|export|render|record|play_|run_plan|make_music|image_|analyze_audio|compare_audio|add_track|new_project|open_project|open_midi|download_sample)|^lmms_(dj_effects|rearrange_audio|render|export|master|compose|build_|prepare_|analyze_|auto_balance|compare_|atelier_|fetch_|publish_|time_stretch|convert_|learn_|layer_sounds|preview_sound|quality_report|backfill_|chop_|find_loop_points|write_loop_points|create_from_|groovebox_|synth_)|^akai_(listen_controls|build_|check_mpc|scan_mpc)|^mpcbeats_(export_bundle|activate_mapping|open_project|import_bundle|verify_playback)/.test(
      name,
    );
  return {
    name,
    description,
    toolset,
    provider: app,
    risk,
    job,
    inputSchema,
    ...(escalate && risk !== "destructive" ? { escalate } : {}),
    ...(app === "akai" && /^(akai_send_|akai_transport|akai_play_notes)/.test(name) ? { resourceKey: "port" } : {}),
  };
}
