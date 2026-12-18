import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { checkParity, extractTools, loadContracts } from "../scripts/check-parity.mjs";

const clone = (value) => structuredClone(value);

test("the committed contracts match the upstream code in this repository", () => {
  const { errors, summary } = checkParity(loadContracts());
  assert.deepEqual(errors, []);
  assert.equal(summary.upstreams, 8);
  assert.equal(summary.upstreamTools, 374);
  assert.equal(summary.mapped + summary.excluded, 374);
});

test("each extractor finds tool names in its upstream's style", () => {
  assert.deepEqual(extractTools(`server.registerTool(\n  "gb_launch",\n  {}`, "ts-registerTool"), ["gb_launch"]);
  assert.deepEqual(
    extractTools(`const simple = [\n  {\n    name: "gb_play",\n    title: "Play",\n  },\n];\nconst other = { name: "not_a_tool", value: 1 };`, "ts-registerTool"),
    ["gb_play"],
  );
  assert.deepEqual(extractTools(`tool('render_mix', 'desc', {})\nthis.tool('nope')`, "mjs-tool"), ["render_mix"]);
  assert.deepEqual(extractTools(`TOOLS = [\n    _tool(\n        "garageband_status",`, "py-tool-call"), ["garageband_status"]);
  assert.deepEqual(
    extractTools(`@tool(mutates=True, title="New project")\ndef new_project():\n@tool\nasync def midi_ports():`, "py-decorated-def"),
    ["new_project", "midi_ports"],
  );
  assert.deepEqual(
    extractTools(`#[tool_router]\nimpl X {\n    #[tool(\n        description = "List [all] slots"\n    )]\n    async fn list_slots(`, "rs-tool-fn"),
    ["list_slots"],
  );
});

test("a tool missing from the parity map is reported", () => {
  const contracts = loadContracts();
  contracts.parityMap = clone(contracts.parityMap);
  contracts.parityMap.tools = contracts.parityMap.tools.filter((entry) => entry.tool !== "create_midi");
  const { errors } = checkParity({ ...contracts, scan: false });
  assert.ok(errors.includes("yuta-ron/garageband-mcp create_midi: no entry in parity-map.json"), errors.join("\n"));
});

test("a new tool in upstream code is reported until it is listed and mapped", () => {
  const root = mkdtempSync(join(tmpdir(), "snoop-parity-"));
  try {
    mkdirSync(join(root, "pkg", "src"), { recursive: true });
    writeFileSync(join(root, "pkg", "src", "index.ts"), `server.registerTool("a_tool", {});\nserver.registerTool("new_tool", {});\n`);
    const upstreamTools = {
      total: 1,
      upstreams: [{ id: "x/y", commit: "0".repeat(40), path: "pkg", scan: ["src"], extractor: "ts-registerTool", count: 1, tools: ["a_tool"] }],
    };
    const parityMap = {
      availability: { core: "" },
      toolsets: { "gb.core": { availability: "core" } },
      tools: [{ upstream: "x/y", tool: "a_tool", canonical: "gb_a_tool", toolset: "gb.core", status: "planned" }],
    };
    const { errors } = checkParity({ root, upstreamTools, parityMap });
    assert.deepEqual(errors, ['x/y: the code registers "new_tool", which is not in upstream-tools.json']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("bad targets, wrong prefixes, split toolsets and bare exclusions are reported", () => {
  const contracts = loadContracts();
  const parityMap = clone(contracts.parityMap);
  const byTool = (upstream, tool) => parityMap.tools.find((entry) => entry.upstream === upstream && entry.tool === tool);

  byTool("yuta-ron/garageband-mcp", "create_bgm").toolset = "gb.nowhere";
  byTool("yuta-ron/garageband-mcp", "list_sounds").toolset = "lmms.tracks";
  byTool("yuta-ron/garageband-mcp", "set_sound").toolset = "gb.ui";
  const excluded = byTool("yuta-ron/garageband-mcp", "stop");
  delete excluded.canonical;
  delete excluded.toolset;
  excluded.status = "excluded";

  const { errors } = checkParity({ ...contracts, parityMap, scan: false });
  assert.ok(errors.some((e) => e.includes('create_bgm: toolset "gb.nowhere" is not declared')), errors.join("\n"));
  assert.ok(errors.some((e) => e.includes("list_sounds: gb_list_sounds cannot live in toolset lmms.tracks")), errors.join("\n"));
  assert.ok(errors.some((e) => e.includes("gb_set_sound is in gb.sounds here but in gb.ui elsewhere")), errors.join("\n"));
  assert.ok(errors.some((e) => e.includes("stop: an excluded tool needs a reason")), errors.join("\n"));
});

test("tools new in Snoop need a description and may not repeat an upstream tool", () => {
  const contracts = loadContracts();
  const parityMap = clone(contracts.parityMap);
  parityMap.snoopTools = [
    ...parityMap.snoopTools,
    { canonical: "gb_status", toolset: "gb.core", status: "planned", description: "Duplicate of an upstream tool" },
    { canonical: "gb_new_thing", toolset: "gb.core", status: "planned", description: "" },
  ];
  const { errors, summary } = checkParity({ ...contracts, parityMap, scan: false });
  assert.ok(errors.some((e) => e.includes("snoopTools gb_status: already comes from an upstream tool")), errors.join("\n"));
  assert.ok(errors.some((e) => e.includes("snoopTools gb_new_thing: needs a description")), errors.join("\n"));
  assert.equal(summary.snoopTools, contracts.parityMap.snoopTools.length + 2);
});
