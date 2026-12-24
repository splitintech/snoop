import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { AxError, targetOf, type AxNode } from "@snoop/ax";
import { GARAGEBAND_BUNDLE as app } from "../config.js";
import { connect, PROJECT } from "./harness.js";

const slider: AxNode = {
  role: "AXSlider", title: "Drive", identifier: "gain", path: [0, 2], childCount: 0, enabled: true,
  value: 5, actions: ["AXIncrement"], position: { x: 25, y: 56 }, size: { width: 50, height: 12 },
};
const target = { ...targetOf(slider) };
const expect = { title: "song - Tracks", width: 1200, height: 800 };

test("menu paths preserve enabled state and ambiguous, disabled or empty requests never press anything", async t => {
  const { client, fake } = await connect();
  t.after(() => client.close());
  const menus = await client.call<{ menus: unknown[] }>("gb_list_menus");
  assert.equal(menus.menus.length, 2);
  const found = await client.call<{ items: { path: string[] }[] }>("gb_menu_map", { query: "track undo" });
  assert.deepEqual(found.items[0]?.path, ["Edit", "Undo Add Track"]);
  assert.match(await client.fail("gb_click_menu", { query: "Edit" }), /one menu/);
  assert.match(await client.fail("gb_click_menu", { path: ["Edit", "Redo"] }), /disabled/);
  assert.match(await client.fail("gb_click_menu"), /menu path/);
  assert.deepEqual(await client.call("gb_click_menu", { query: "Undo Add" }), { pressed: ["Edit", "Undo Add Track"] });
  await client.call("gb_click_menu", { path: ["edit", "redo add track"] });
  assert.equal(fake.axCalls.filter(c => c.name === "clickMenu").length, 2);
});

test("search and path targets carry identities into each mutation, report actual values and reject stale paths", async t => {
  const { client, fake } = await connect({ state: { nodes: [{ ...slider }] } });
  t.after(() => client.close());
  const found = await client.call<{ nodes: { expect: object; attributes: object }[] }>("gb_ui_find", { text: "drive", details: true });
  assert.deepEqual(found.nodes[0]?.expect, target.expect);
  assert.deepEqual(found.nodes[0]?.attributes, {});
  assert.equal((await client.call<{ count: number }>("gb_ui_find", target)).count, 1);
  await client.call("gb_ui_click", { text: "Drive" });
  assert.deepEqual(fake.axCalls.at(-1)?.args, [app, target]);
  assert.deepEqual(await client.call("gb_ui_set_value", { ...target, value: 4 }), { path: slider.path, value: 4, requested: 4, exact: true });
  await client.call("gb_ui_action", { text: "Drive", action: "AXIncrement" });
  assert.deepEqual(fake.axCalls.at(-1)?.args, [app, target, "AXIncrement"]);
  assert.match(await client.fail("gb_ui_click", { path: slider.path }), /expect/);
  fake.state.nodes[0]!.title = "Volume";
  assert.match(await client.fail("gb_ui_click", target), /stale/);
  fake.state.nodes = [slider, { ...slider, path: [1] }];
  assert.match(await client.fail("gb_ui_click", { text: "Drive" }), /unambiguous/);
  assert.equal(fake.axCalls.filter(c => c.name === "press").length, 1);
});

test("bounded waits report absence, timeouts and incomplete trees", async t => {
  const { client, fake } = await connect({ state: { nodes: [slider] } });
  t.after(() => client.close());
  assert.equal((await client.call<{ matched: boolean }>("gb_ui_wait", { text: "Drive" })).matched, true);
  assert.deepEqual(await client.call("gb_ui_wait", { text: "missing", absent: true }), { matched: true });
  assert.deepEqual(await client.call("gb_ui_wait", { text: "missing", timeoutMs: 0 }), { matched: false, truncated: false });
  fake.ctx.ax.snapshot = async () => ({ nodes: [slider], truncated: true });
  assert.deepEqual(await client.call("gb_ui_wait", { text: "missing", absent: true, timeoutMs: 0 }), { matched: false, truncated: true });
  assert.match(await client.fail("gb_ui_click", { text: "Drive" }), /truncated/);
});

test("a timed out mutation has an uncertain outcome and is never repeated", async t => {
  const { client, fake } = await connect({ state: { nodes: [slider] }, ax: { press: async () => { throw new AxError("timeout", "no reply", true); } } });
  t.after(() => client.close());
  assert.match(await client.fail("gb_ui_click", target), /uncertain: inspect/);
  assert.equal(fake.axCalls.filter(c => c.name === "press").length, 1);
});

test("window points are bounded and relative, and the target app is required for every input", async t => {
  const field = { ...slider, role: "AXTextField", focused: true };
  const { client, fake } = await connect({ state: { nodes: [field] } });
  t.after(() => client.close());
  assert.deepEqual(await client.call("gb_window_rect"), { ...expect, x: 10, y: 20 });
  await client.call("gb_window_click", { expect, x: 12, y: 45 });
  assert.deepEqual(fake.axCalls.at(-1)?.args, [22, 65, { app, count: 1, button: "left" }]);
  await client.call("gb_window_drag", { expect, from: { x: 0, y: 0 }, to: { x: 100, y: 200 } });
  assert.deepEqual(fake.axCalls.at(-1)?.args, [{ x: 10, y: 20 }, { x: 110, y: 220 }, { app, seconds: 0.3 }]);
  await client.call("gb_type_text", { expect, text: "A minor" });
  assert.deepEqual(fake.axCalls.at(-1)?.args, ["A minor", { app }]);
  await client.call("gb_shortcut", { expect, key: "s", modifiers: ["cmd"] });
  assert.deepEqual(fake.axCalls.at(-1)?.args, ["s", ["command"], { app }]);
  assert.match(await client.fail("gb_window_click", { expect, x: 1200, y: 12 }), /outside/);
  assert.match(await client.fail("gb_window_click", { expect: { ...expect, title: "Other" }, x: 0, y: 0 }), /stale/);
  fake.state.nodes = [];
  assert.match(await client.fail("gb_type_text", { expect, text: "x" }), /Focus/);
  fake.ctx.ax.snapshot = async () => ({ nodes: [field], truncated: true });
  assert.match(await client.fail("gb_type_text", { expect, text: "x" }), /truncated/);
  assert.equal(fake.axCalls.filter(c => c.name === "typeText").length, 1);
  fake.state.running = false;
  assert.match(await client.fail("gb_shortcut", { expect, key: "s" }), /front/);
});

test("annotated capture maps screen coordinates to window points and does not overwrite an earlier PNG", async t => {
  const { client, fake, locked } = await connect({ state: { nodes: [slider] } });
  t.after(() => client.close());
  const first = await client.callTool("gb_annotated_screenshot", { save: "view" });
  assert.equal(first.content[0]?.type, "image");
  const meta = JSON.parse(first.content[1]!.text!);
  assert.deepEqual(meta.legend, [{ label: "1", name: "Drive", ...target, x: 40, y: 42 }]);
  assert.deepEqual(fake.axCalls.find(c => c.name === "annotate")?.args[2], {
    width: 1200, height: 800, gridStep: 100, boxes: [{ label: "1", x: 15, y: 36, width: 50, height: 12 }],
  });
  const second = await client.callTool("gb_screenshot", { save: "view" });
  assert.equal(JSON.parse(second.content[1]!.text!).saved, join(fake.root, "screenshots", "view-2.png"));
  const summary = await client.call<{roles: object}>("gb_ui_snapshot", { summary: true });
  assert.deepEqual(summary.roles, { AXSlider: 1 });
  assert.equal(locked.length, 3);
});

test("plans check all inputs first, take one lock and cannot run hidden tools or nest", async t => {
  const { client, fake, locked } = await connect({ state: { ...PROJECT, nodes: [slider] } });
  t.after(() => client.close());
  const steps = [{ tool: "gb_ui_click", args: { text: "Drive" } }, { tool: "gb_get_mix" }];
  const result = await client.call<{ results: unknown[] }>("gb_run_plan", { steps });
  assert.equal(result.results.length, 2);
  assert.equal(locked.length, 1);
  for (const tool of ["gb_download_sample", "gb_run_plan", "gb_not_a_tool"]) {
    assert.match(await client.fail("gb_run_plan", { steps: [steps[0], { tool }] }), /unavailable/);
  }
  for (const invalid of [
    { tool: "gb_select_track", args: { track: -1 } },
    { tool: "gb_set_project_settings", args: { timeSignature: "8/0" } },
    { tool: "gb_ui_click", args: { path: [0] } },
    { tool: "gb_click_menu", args: {} },
  ]) {
    assert.match(await client.fail("gb_run_plan", { steps: [steps[0], invalid] }), /Invalid step 2/);
  }
  assert.equal(fake.axCalls.filter(c => c.name === "press").length, 1);
  assert.match(await client.fail("gb_run_plan", { steps: [steps[0], { tool: "gb_ui_click", args: { text: "none" } }, steps[0]] }), /Stopped at step 2/);
  assert.equal(fake.axCalls.filter(c => c.name === "press").length, 2);
  const wait = { tool: "gb_ui_wait", args: { text: "Next", timeoutMs: 0 } };
  assert.match(await client.fail("gb_run_plan", { steps: [wait, steps[0]] }), /Stopped at step 1/);
  assert.equal(fake.axCalls.filter(c => c.name === "press").length, 2);
  const limited = await connect({ env: { SNOOP_GB_TOOLSETS: "ui" } });
  t.after(() => limited.client.close());
  assert.match(await limited.client.fail("gb_run_plan", { steps }), /unavailable/);
  const recipes = await limited.client.call<{recipes: object[]}>("gb_recipes");
  assert.equal(recipes.recipes.length, 1);
});

test("capabilities reflect gates, readiness and language are measured from the current app", async t => {
  const { client, fake } = await connect();
  t.after(() => client.close());
  const cap = await client.call<{tools: {name: string}[]}>("gb_capabilities");
  assert.deepEqual(cap.tools.map(t => t.name).sort(), (await client.listTools()).map(t => t.name).sort());
  assert.equal((await client.call<{ready: boolean}>("gb_self_test")).ready, true);
  fake.ctx.ax.menus = async () => ["File", "Edit", "Track"].map(title => ({ title, enabled: true }));
  assert.equal((await client.call<{english: boolean}>("gb_language_check")).english, true);
  fake.state.trusted = false;
  assert.equal((await client.call<{ready: boolean}>("gb_self_test")).ready, false);
  assert.match(await client.fail("gb_language_check"), /Accessibility/);
});
