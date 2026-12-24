import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { type AxNode } from "@snoop/ax";
import { GARAGEBAND_BUNDLE } from "../config.js";
import { connect, PROJECT } from "./harness.js";

const node = (role: string, description: string, path: number[], value?: string): AxNode => ({ role, description, path, value, childCount: 0 });

test("gb_save_project uses the single UI lock with or without a title", async t => {
  const { client, fake, locked } = await connect({ state: PROJECT });
  t.after(() => client.close());
  assert.deepEqual(await client.call("gb_save_project", { title: "Demo" }), { saved: join(fake.root, "Demo.band") });
  assert.deepEqual(await client.call("gb_save_project"), { saved: join(fake.root, "song.band") });
  assert.deepEqual(fake.names(), ["saveProject", "saveProject"]);
  assert.equal(locked.length, 2);
});

test("LCD key and meter changes verify the requested value and preserve tempo support", async t => {
  const key = node("AXPopUpButton", "Key Signature", [0, 0], "C major");
  const meter = node("AXPopUpButton", "Time Signature", [0, 1], "4/4");
  const { client, fake } = await connect({
    state: { ...PROJECT, nodes: [key, meter] },
    ax: { typeText: async (text, opts) => {
      assert.equal(opts?.app, GARAGEBAND_BUNDLE);
      if (text.includes("/")) meter.value = text;
      else key.value = text.replace("b", "♭");
    } },
  });
  t.after(() => client.close());
  assert.deepEqual(await client.call("gb_get_project_settings"), { tempo: 120, masterVolume: 100, keySignature: "C major", timeSignature: "4/4" });
  const catalogue = await client.call<{options: {keySignature: string[]}}>("gb_get_project_settings", { optionsOnly: true });
  assert.ok(catalogue.options.keySignature.includes("F# minor"));
  const result = await client.call("gb_set_project_settings", { tempo: 90, keySignature: "B♭ major", timeSignature: "6/8" });
  assert.deepEqual(result, { keySignature: "B♭ major", timeSignature: "6/8", tempo: 90, masterVolume: 100 });
  assert.equal(fake.axCalls.filter(c => c.name === "press").length, 2);
  assert.match(await client.fail("gb_set_project_settings", { timeSignature: "9/9", tempo: 125 }), /Unsupported/);
  assert.equal(fake.calls.filter(c => c.name === "setSong").length, 2);
});

test("a sharp key is selected from its natural and confirmed before any other change", async t => {
  const key = node("AXPopUpButton", "Key Signature", [0], "C major");
  const { client, fake } = await connect({
    state: { ...PROJECT, nodes: [key] },
    ax: { pressKey: async name => { if (name === "return") key.value = "F♯ minor"; return {}; } },
  });
  t.after(() => client.close());
  assert.deepEqual(await client.call("gb_set_project_settings", { keySignature: "F# minor" }), { keySignature: "F♯ minor" });
  assert.deepEqual(fake.axCalls.filter(c => c.name === "typeText" || c.name === "pressKey").map(c => c.args[0]), ["F minor", "up", "return"]);
  await client.call("gb_set_project_settings", { keySignature: "F♯ minor" });
  assert.equal(fake.axCalls.filter(c => c.name === "press").length, 1, "an exact match needs no click");
});

test("invalid or unavailable project controls refuse before writing, failed readback stays uncertain", async t => {
  const { client, fake } = await connect({ state: { ...PROJECT, nodes: [node("AXPopUpButton", "Key Signature", [0], "C major")] } });
  t.after(() => client.close());
  assert.match(await client.fail("gb_set_project_settings", {}), /tempo/);
  assert.match(await client.fail("gb_set_project_settings", { timeSignature: "3/4", tempo: 90 }), /unavailable/);
  assert.ok(!fake.calls.some(c => c.name === "setSong"));
  assert.match(await client.fail("gb_set_project_settings", { keySignature: "D major" }), /uncertain/);
  assert.equal(fake.axCalls.filter(c => c.name === "press").length, 1);
});

test("only actual named regions appear, and Library search does not choose a sound", async t => {
  const nodes = [
    node("AXLayoutItem", "Track 1", [0]), node("AXLayoutItem", "Intro", [1]),
    node("AXTextField", "Intro", [1, 0]), node("AXHandle", "Start", [1, 1]), node("AXLayoutItem", "Noise", [2]),
  ];
  const { client, fake } = await connect({ state: { ...PROJECT, nodes } });
  t.after(() => client.close());
  const data = await client.call<{regions: {name: string; handles: unknown[]}[]}>("gb_list_regions");
  assert.deepEqual(data.regions.map(r => [r.name, r.handles.length]), [["Intro", 1]]);
  await client.call("gb_library_search", { track: 2, query: "Bass" });
  assert.deepEqual(fake.helperCalls.at(-1)?.payload, { track: 2, query: "Bass" });
});

test("discard requires both explicit choice and a save prompt in the same sheet", async t => {
  const nodes = [
    node("AXSheet", "Save", [1]), node("AXStaticText", "Do you want to save the document?", [1, 0]),
    { ...node("AXButton", "", [1, 1]), title: "Don’t Save" },
  ];
  const { client, fake } = await connect({ state: { ...PROJECT, nodes } });
  t.after(() => client.close());
  assert.deepEqual(await client.call("gb_dismiss_dialog"), { dismissed: false, savePrompt: true });
  assert.equal(fake.axCalls.some(c => c.name === "press"), false);
  const button = nodes[2]!;
  button.path = [2];
  assert.match(await client.fail("gb_dismiss_dialog", { discardChanges: true }), /discard button/);
  button.path = [1, 1];
  fake.ctx.ax = { ...fake.ctx.ax, press: async (_app, target) => { fake.state.nodes = []; return { path: target.path }; } };
  assert.deepEqual(await client.call("gb_dismiss_dialog", { discardChanges: true }), { dismissed: true, discarded: true });
});

test("preview request uses a fixed script and export dialog mode does not render a mix", async t => {
  const { client, fake } = await connect({
    state: PROJECT,
    ax: { menus: async () => [{ title: "Share", enabled: true, items: [{ title: "Export Song to Disk…", enabled: true }] }] },
  });
  t.after(() => client.close());
  assert.deepEqual(await client.call("gb_render_preview"), { requested: "song.band" });
  assert.deepEqual(fake.axCalls.at(-1)?.args, ['tell application "GarageBand" to renderPreview', [], 120000]);
  assert.deepEqual(await client.call("gb_export_song", { dialogOnly: true }), { pressed: ["Share", "Export Song to Disk…"] });
  assert.ok(!fake.names().includes("exportSong"));
});
