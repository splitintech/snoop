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
  tools: { canonical?: string; actions?: Record<string, { canonical: string }> }[];
  snoopTools: { canonical: string }[];
};
const canonical = new Set([
  ...parityMap.tools.flatMap((entry) => [entry.canonical, ...Object.values(entry.actions ?? {}).map((a) => a.canonical)]),
  ...parityMap.snoopTools.map((tool) => tool.canonical),
]);

const YUTA_RON = [
  "gb_status",
  "gb_open_midi_as_new_project",
  "gb_transport",
  "gb_get_project_settings",
  "gb_set_project_settings",
  "gb_save_project",
  "gb_close_project",
  "gb_export_song",
  "gb_get_mix",
  "gb_set_track",
  "gb_set_master_volume",
  "gb_list_sounds",
  "gb_set_sound",
  "gb_add_track",
  "gb_delete_track",
  "gb_list_loop_categories",
  "gb_search_loops",
  "gb_export_loops",
  "gb_create_midi",
  "gb_create_bgm",
];

async function connect(env: NodeJS.ProcessEnv = {}) {
  const fake = await fakeGarageBand();
  const registry = createGarageBandRegistry({ env, context: fake.ctx, lock: (task) => task() });
  return { registry, client: await TestClient.connect(registry.createServer()), fake };
}

test("lists yuta-ron's tools under their canonical names, with the server's instructions", async () => {
  const { client } = await connect();
  const names = (await client.listTools()).map((t) => t.name).sort();
  assert.deepEqual(names, [...YUTA_RON].sort());
  assert.equal(client.instructions, INSTRUCTIONS);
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
