// The server's tool list: canonical names, toolsets, annotations and gating.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as z from "zod/v4";
import { createGarageBandRegistry, INSTRUCTIONS } from "../index.js";
import { createRegistry, defineTool, optInVariable, TOOLSETS, toolsetPolicy } from "../registry.js";
import { TestClient } from "./client.js";
import { fakeGarageBand } from "./fake.js";

const parityMap = JSON.parse(readFileSync(new URL("../../../../../contracts/parity-map.json", import.meta.url), "utf8")) as {
  tools: { upstream: string; tool: string; status: string; canonical?: string; actions?: Record<string, { canonical: string; status?: string }> }[];
  snoopTools: { canonical: string; status: string }[];
};
const canonical = new Set([
  ...parityMap.tools.flatMap((entry) => [entry.canonical, ...Object.values(entry.actions ?? {}).map((a) => a.canonical)]),
  ...parityMap.snoopTools.map((tool) => tool.canonical),
]);

// Every tool the server lists by default: canonical names for the merged tools and Snoop additions.
const DEFAULT_TOOLS = [
  "gb_move_piano_note", "gb_insert_audio_unit", "gb_audition_audio_unit",
  "gb_band_plan","gb_build_band_file","gb_inspect_band_file","gb_inspect_stem","gb_new_project_from_audio","gb_prepare_stem","gb_render_draft","gb_save_copy","gb_score_preview",
  // gb.core
  "gb_status", "gb_check_permissions", "gb_launch", "gb_new_project", "gb_open_project", "gb_open_midi_as_new_project",
  "gb_list_projects", "gb_save_project", "gb_close_project", "gb_get_project_settings", "gb_set_project_settings",
  "gb_list_tracks", "gb_transport", "gb_set_cycle", "gb_set_metronome", "gb_set_count_in", "gb_undo", "gb_export_song",
  "gb_all_notes_off",
  // gb.tracks, gb.mixing, gb.sounds
  "gb_add_track", "gb_delete_track", "gb_select_track", "gb_get_mix", "gb_set_track", "gb_set_master_volume",
  "gb_list_sounds", "gb_set_sound", "gb_show_smart_controls", "gb_list_smart_controls", "gb_set_smart_control",
  // gb.loops, gb.compose
  "gb_list_loop_categories", "gb_search_loops", "gb_export_loops", "gb_add_loop", "gb_create_midi", "gb_create_bgm", "gb_midi_info",
  "gb_score_spec_schema","gb_validate_score_spec","gb_score_spec_to_midi","gb_score_to_midi","gb_tab_to_midi","gb_image_to_tab","gb_image_to_midi","gb_make_music",
  "gb_audio_info","gb_analyze_audio","gb_compare_audio","gb_list_plugins","gb_list_samples","gb_sound_palette","gb_export_stems","gb_midi_controller_status",
  // gb.play
  "gb_play_notes", "gb_play_chord", "gb_play_sequence", "gb_play_midi_file", "gb_send_cc", "gb_pitch_bend", "gb_record_notes_to_new_track",
  // gb.ui
  "gb_screenshot", "gb_ui_snapshot", "gb_annotated_screenshot",
  "gb_list_menus", "gb_menu_map", "gb_click_menu", "gb_ui_find", "gb_ui_wait", "gb_ui_click",
  "gb_ui_set_value", "gb_ui_action", "gb_window_rect", "gb_window_click", "gb_window_drag",
  "gb_type_text", "gb_shortcut", "gb_recipes", "gb_run_plan", "gb_list_regions", "gb_library_search",
  "gb_dismiss_dialog", "gb_render_preview", "gb_self_test", "gb_capabilities", "gb_language_check",
];
const NETWORK_TOOLS = ["gb_search_freesound", "gb_download_sample"];

async function connect(env: NodeJS.ProcessEnv = {}) {
  const fake = await fakeGarageBand();
  const registry = createGarageBandRegistry({ env, context: fake.ctx, lock: (task) => task() });
  return { registry, client: await TestClient.connect(registry.createServer()), fake };
}

test("lists the merged tools under their canonical names, with the server's instructions", async () => {
  const { client, registry } = await connect();
  const names = (await client.listTools()).map((t) => t.name).sort();
  assert.deepEqual(names, [...DEFAULT_TOOLS].sort());
  assert.deepEqual(registry.hidden.map((t) => t.name).sort(), [...NETWORK_TOOLS,"gb_check_lyrics","gb_generate_audio","gb_generate_audio_examples","gb_generate_audio_status","gb_infill","gb_separate_stems","gb_transcribe_audio"].sort(), "network and model tools wait for the owner's opt-in");
  assert.equal(client.instructions, INSTRUCTIONS);
  await client.close();
});

test("SNOOP_ENABLE_GB_NETWORK lists the Freesound and download tools", async () => {
  const { client } = await connect({ SNOOP_ENABLE_GB_NETWORK: "1" });
  const names = (await client.listTools()).map((t) => t.name);
  for (const name of NETWORK_TOOLS) assert.ok(names.includes(name), name);
  await client.close();
});

test("a tool whose risk rises with an argument says so", async () => {
  const { client } = await connect();
  const close = (await client.listTools()).find((t) => t.name === "gb_close_project")!;
  assert.equal(close._meta?.["snoop/risk"], "write");
  assert.deepEqual(close._meta?.["snoop/riskWhen"], { argument: "discardChanges", risk: "destructive" });
  assert.equal(close.annotations?.destructiveHint, true, "annotations describe the worst case");
  await client.close();
});

test("every listed tool is a canonical tool from the parity map, in the toolset the catalogue gives it", async () => {
  const { client } = await connect();
  for (const tool of await client.listTools()) {
    assert.ok(canonical.has(tool.name), `${tool.name} is not a canonical tool in contracts/parity-map.json`);
    assert.equal(tool._meta?.["snoop/toolset"], TOOLSETS.tools[tool.name], tool.name);
    assert.match(tool.name, /^gb_[a-z0-9_]+$/);
  }
  await client.close();
});

test("annotations follow each tool's risk, and window-driving tools say so", async () => {
  const { client } = await connect();
  const tools = new Map((await client.listTools()).map((t) => [t.name, t]));
  const status = tools.get("gb_status")!;
  assert.equal(status.annotations?.readOnlyHint, true);
  assert.equal(status._meta?.["snoop/risk"], "read");
  assert.equal(status._meta?.["snoop/drivesGarageBand"], false);

  const remove = tools.get("gb_delete_track")!;
  assert.equal(remove.annotations?.destructiveHint, true);
  assert.equal(remove._meta?.["snoop/risk"], "destructive");
  assert.equal(remove._meta?.["snoop/drivesGarageBand"], true);

  const midi = tools.get("gb_create_midi")!;
  assert.equal(midi.annotations?.readOnlyHint, false);
  assert.equal(midi._meta?.["snoop/drivesGarageBand"], false);
  await client.close();
});

test("SNOOP_GB_TOOLSETS narrows the list, with or without the gb. prefix", async () => {
  const { registry, client } = await connect({ SNOOP_GB_TOOLSETS: "core, gb.loops" });
  const names = (await client.listTools()).map((t) => t.name);
  assert.ok(names.includes("gb_status"));
  assert.ok(names.includes("gb_search_loops"));
  assert.ok(!names.includes("gb_set_track"), "gb.mixing was not asked for");
  assert.ok(registry.hidden.some((t) => t.name === "gb_set_track"));
  await client.close();
});

test("an unknown toolset in SNOOP_GB_TOOLSETS is refused", () => {
  assert.throws(() => toolsetPolicy({ SNOOP_GB_TOOLSETS: "gb.everything" }), /unknown toolset "gb.everything"/);
});

test("owner-opt-in toolsets stay off until their variable is set", () => {
  const optIn = Object.entries(TOOLSETS.toolsets).filter(([, info]) => info.availability === "owner-opt-in").map(([name]) => name);
  assert.deepEqual(optIn.sort(), ["gb.models", "gb.network"]);
  for (const toolset of optIn) {
    assert.equal(toolsetPolicy({})(toolset), false, toolset);
    assert.equal(toolsetPolicy({ [optInVariable(toolset)]: "1" })(toolset), true, toolset);
    assert.equal(toolsetPolicy({ [optInVariable(toolset)]: "1", SNOOP_GB_TOOLSETS: "core" })(toolset), false, toolset);
  }
  assert.equal(optInVariable("gb.network"), "SNOOP_ENABLE_GB_NETWORK");
  assert.equal(toolsetPolicy({})("gb.nothing"), false);
});

test("the registry refuses a duplicate name and a tool with no toolset", () => {
  const tool = (name: string) => defineTool({ name, description: "x", input: z.object({}), risk: "read", handler: async () => null });
  assert.throws(
    () => createRegistry({ definitions: [tool("gb_status"), tool("gb_status")], instructions: "", version: "0", env: {} }),
    /Two tools are both called gb_status/,
  );
  assert.throws(() => createRegistry({ definitions: [tool("gb_made_up")], instructions: "", version: "0", env: {} }), /gb_made_up has no toolset/);
});

// Both directions matter. An unregistered command and an undeclared handler each fail.
test("every upstream tool marked implemented is covered by a tool the server lists", async () => {
  const { client } = await connect({ SNOOP_ENABLE_GB_NETWORK: "1", SNOOP_ENABLE_GB_MODELS: "1" });
  const listed = new Set((await client.listTools()).map((t) => t.name));
  const covering = new Map<string, string[]>();
  for (const entry of parityMap.tools) {
    const targets=entry.actions ? Object.values(entry.actions) : [entry];
    for (const {canonical:name} of targets.filter(t=>(t.status??entry.status)==="implemented")) {
      if (name?.startsWith("gb_")) covering.set(name, [...(covering.get(name) ?? []), `${entry.upstream} ${entry.tool}`]);
    }
  }
  for (const tool of parityMap.snoopTools.filter((t) => t.status === "implemented" && t.canonical.startsWith("gb_"))) {
    covering.set(tool.canonical, [...(covering.get(tool.canonical) ?? []), "Snoop"]);
  }
  assert.deepEqual([...listed].sort(), Object.keys(TOOLSETS.tools).sort());
  assert.deepEqual([...covering.keys()].sort(), [...listed].sort());
  for (const [name, sources] of covering) assert.ok(listed.has(name), `${name} is marked implemented (${sources.join(", ")}) but the server does not list it`);
  await client.close();
});
