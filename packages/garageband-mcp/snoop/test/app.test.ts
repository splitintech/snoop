// The tools merged from visualfart: launching, projects, transport and its switches, tracks, mute and
// solo, the Library search, Smart Controls, undo, adding a loop, screenshots and the accessibility tree.
// GarageBand is the fake in fake.ts; these tests check what each tool asks for, what it reads back,
// and what it refuses.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { AxNode } from "@snoop/ax";
import { connect, PROJECT } from "./harness.js";

test("gb_launch starts GarageBand when it is not running and reports the project chooser", async () => {
  const { client, fake, locked } = await connect({ state: { running: false, chooser: true } });
  const result = await client.call<{ running: boolean; chooser: boolean }>("gb_launch");
  assert.equal(result.running, true);
  assert.equal(result.chooser, true);
  assert.equal(locked.length, 1, "Launch and activation share the GarageBand lock.");
  assert.ok(fake.axCalls.some((c) => c.name === "launch"));
  assert.deepEqual(fake.names(), [], "documents are not asked for while the chooser blocks Apple Events");
  await client.close();
});

test("gb_new_project goes through the chooser and waits for the project; it refuses while one is open", async () => {
  const { client, fake } = await connect();
  const result = await client.call<{ created: { name: string } }>("gb_new_project");
  assert.equal(result.created.name, "Untitled.band");
  const keys = fake.axCalls.filter((c) => c.name === "pressKey").map((c) => c.args.slice(0, 2));
  assert.deepEqual(keys[0], ["n", ["command"]]);
  assert.deepEqual(keys[1], ["return", []]);
  assert.match(await client.fail("gb_new_project"), /already has "Untitled.band" open/);
  await client.close();
});

test("tools that drive the window explain how to grant Accessibility when it is missing", async () => {
  const { client } = await connect({ state: { trusted: false, ...PROJECT } });
  for (const tool of ["gb_new_project", "gb_undo", "gb_screenshot", "gb_ui_snapshot"]) {
    assert.match(await client.fail(tool), /Accessibility/, tool);
  }
  assert.match(await client.fail("gb_add_loop", { name: "Funky Bass" }), /Accessibility/);
  await client.close();
});

test("gb_open_project opens a .band project from the output folder and confirms it is the one asked for", async () => {
  const { client, fake } = await connect({ state: { running: false } });
  await mkdir(join(fake.root, "Demo.band"));
  const result = await client.call<{ opened: { path: string } }>("gb_open_project", { path: "Demo.band" });
  assert.equal(await realpath(result.opened.path), await realpath(join(fake.root, "Demo.band")));
  assert.match(await client.fail("gb_open_project", { path: "Demo.band" }), /already has "Demo.band" open/);
  assert.match(await client.fail("gb_open_project", { path: "song.mid" }), /Not a GarageBand project/);
  assert.match(await client.fail("gb_open_project", { path: "../x.band" }), /inside/);
  await client.close();
});

test("gb_list_projects says whether each open project was ever saved", async () => {
  const { client } = await connect({ state: { documents: [{ name: "Untitled.band", modified: true, path: null }] } });
  assert.deepEqual(await client.call("gb_list_projects"), { running: true, projects: [{ name: "Untitled.band", modified: true, path: null, saved: false }] });
  await client.close();
});

test("gb_close_project saves by default and discards only when asked", async () => {
  const saved = await connect({ state: PROJECT });
  assert.deepEqual(await saved.client.call("gb_close_project"), { closed: PROJECT.documents[0]!.path });
  assert.deepEqual(saved.fake.names(), ["closeProject"]);
  await saved.client.close();

  const discarded = await connect({ state: { documents: [{ name: "Untitled.band", modified: true, path: null }] } });
  assert.deepEqual(await discarded.client.call("gb_close_project", { discardChanges: true }), { closed: "Untitled.band", discarded: true });
  assert.ok(discarded.fake.names().includes("closeDiscarding"));
  assert.deepEqual(discarded.fake.state.documents, []);
  await discarded.client.close();
});

test("gb_list_tracks reads the tracks with selection, mute and solo", async () => {
  const { client } = await connect({ state: PROJECT });
  const { tracks } = await client.call<{ tracks: { track: number; selected: boolean; muted: boolean }[] }>("gb_list_tracks");
  assert.equal(tracks.length, 2);
  assert.equal(tracks[0]!.selected, true);
  assert.equal(tracks[1]!.muted, false);
  await client.close();
});

test("gb_transport reads and moves the transport, and refuses without a project", async () => {
  const { client, fake } = await connect({ state: PROJECT });
  assert.equal((await client.call<{ playing: boolean }>("gb_transport", { action: "continue" })).playing, true);
  assert.equal((await client.call<{ recording: boolean }>("gb_transport", { action: "record" })).recording, true);
  assert.deepEqual(await client.call("gb_transport", { action: "rewind" }), { ...fake.state.transport, playing: false, bar: 1, beat: 1 });
  assert.equal((await client.call<{ bar: number }>("gb_transport", { action: "playhead", bar: 9 })).bar, 9);
  assert.match(await client.fail("gb_transport", { action: "playhead" }), /bar/);
  assert.deepEqual(await client.call("gb_transport", { action: "play" }), { playing: true, bar: 1, beat: 1 }, "play uses yuta-ron's start-from-the-top");
  assert.deepEqual(
    fake.helperCalls.map((c) => c.payload.command),
    ["continue", "record", "rewind", "playhead"],
  );
  fake.state.documents = [];
  assert.match(await client.fail("gb_transport"), /No project is open/);
  await client.close();
});

test("cycle, metronome and count-in are set and read back", async () => {
  const { client, fake } = await connect({ state: PROJECT });
  assert.equal((await client.call<{ cycle: boolean }>("gb_set_cycle", { on: true })).cycle, true);
  assert.equal((await client.call<{ metronome: boolean }>("gb_set_metronome", { on: true })).metronome, true);
  assert.equal((await client.call<{ countIn: boolean }>("gb_set_count_in", { on: false })).countIn, false);
  assert.deepEqual(fake.helperCalls.map((c) => c.payload), [
    { command: "status", cycle: true },
    { command: "status", metronome: true },
    { command: "status", countIn: false },
  ]);
  await client.close();
});

test("a switch GarageBand did not change is reported", async () => {
  const { client } = await connect({ state: PROJECT, helper: { "snoop.transport": () => ({ playing: false, metronome: false }) } });
  assert.match(await client.fail("gb_set_metronome", { on: true }), /still shows the metronome off/);
  await client.close();
});

test("gb_undo undoes through the Edit menu, says what it undid, and refuses when there is nothing", async () => {
  const { client, fake } = await connect({ state: { ...PROJECT, undo: ["Undo Add Track", "Undo Change Tempo"] } });
  assert.deepEqual(await client.call("gb_undo"), { done: ["Undo Add Track"], next: "Undo Change Tempo" });
  assert.deepEqual(await client.call("gb_undo", { action: "redo" }), { done: ["Redo Add Track"], next: null });
  assert.deepEqual(await client.call("gb_undo", { times: 5 }), { done: ["Undo Add Track", "Undo Change Tempo"], next: null }, "stops when nothing is left");
  assert.match(await client.fail("gb_undo"), /nothing to undo/);
  assert.ok(fake.axCalls.some((c) => c.name === "bringToFront"));
  await client.close();
});

test("gb_add_track adds drummer and audio tracks through the helper, and software tracks through yuta-ron's code", async () => {
  const { client, fake } = await connect({ state: PROJECT });
  const drummer = await client.call<{ added: number; tracks: { name: string }[] }>("gb_add_track", { kind: "drummer" });
  assert.equal(drummer.added, 3);
  assert.equal(drummer.tracks.at(-1)?.name, "Kyle");
  assert.deepEqual(fake.helperCalls.at(-1), { action: "snoop.addTrack", payload: { kind: "drummer" } });
  assert.match(await client.fail("gb_add_track", { kind: "audio", sound: ["Bass", "Muted Bass"] }), /takes no sound or notes/);
  await client.call("gb_add_track", { sound: ["Bass", "Muted Bass"] });
  assert.deepEqual(fake.calls.find((c) => c.name === "addTrack")?.args, [["Bass", "Muted Bass"], undefined]);
  await client.close();
});

test("gb_select_track selects by number or direction and reads the selection back", async () => {
  const { client } = await connect({ state: PROJECT });
  assert.equal((await client.call<{ selected: { track: number } }>("gb_select_track", { track: 2 })).selected.track, 2);
  assert.equal((await client.call<{ selected: { track: number } }>("gb_select_track", { direction: "up", count: 5 })).selected.track, 1, "stops at the top");
  assert.equal((await client.call<{ selected: { track: number } }>("gb_select_track", { direction: "down" })).selected.track, 2);
  assert.match(await client.fail("gb_select_track", { track: 7 }), /no track 7/);
  assert.match(await client.fail("gb_select_track", {}), /track number or a direction/);
  await client.close();
});

test("a selection GarageBand did not make is reported", async () => {
  const stuck = [{ track: 1, name: "Drums", selected: true }, { track: 2, name: "Bass", selected: false }];
  const { client } = await connect({ state: PROJECT, helper: { "snoop.tracks": () => stuck } });
  assert.match(await client.fail("gb_select_track", { track: 2 }), /shows track 1 selected, not 2/);
  assert.match(await client.fail("gb_select_track", { direction: "down" }), /shows track 1 selected, not 2/);
  await client.close();
});

test("gb_set_track sets volume and pan with yuta-ron's code, mute and solo with the helper, and reads them back", async () => {
  const { client, fake } = await connect({ state: PROJECT });
  const { tracks } = await client.call<{ tracks: { track: number; volume: number; muted: boolean; soloed: boolean }[] }>("gb_set_track", {
    tracks: [{ track: 1, volume: 150, mute: true }, { track: 2, solo: true }],
  });
  assert.deepEqual(tracks.map((t) => [t.track, t.volume, t.muted, t.soloed]), [
    [1, 150, true, false],
    [2, 173, false, true],
  ]);
  assert.deepEqual(fake.calls.find((c) => c.name === "setMix" && (c.args[0] as unknown[]).length)?.args, [[{ track: 1, volume: 150 }]]);
  assert.deepEqual(fake.helperCalls.find((c) => c.payload.changes)?.payload, { changes: [{ track: 1, mute: true }, { track: 2, solo: true }] });
  await client.close();
});

test("a mute GarageBand did not apply is reported", async () => {
  const { client } = await connect({ state: PROJECT, helper: { "snoop.tracks": () => [{ track: 1, name: "Drums", selected: true, muted: false, soloed: false }] } });
  assert.match(await client.fail("gb_set_track", { tracks: [{ track: 1, mute: true }] }), /Track 1 is still not muted/);
  await client.close();
});

test("gb_get_mix adds mute and solo to the levels", async () => {
  const { client, fake } = await connect({ state: PROJECT });
  fake.state.tracks[1]!.soloed = true;
  const { tracks } = await client.call<{ tracks: { soloed: boolean; volume: number }[] }>("gb_get_mix");
  assert.deepEqual(tracks.map((t) => [t.volume, t.soloed]), [
    [173, false],
    [173, true],
  ]);
  await client.close();
});

test("gb_set_sound searches the Library when given words instead of a path", async () => {
  const { client, fake } = await connect({ state: PROJECT });
  const result = await client.call<{ chose: string }>("gb_set_sound", { track: 2, search: "fingerstyle bass" });
  assert.equal(result.chose, "Fingerstyle Bass");
  assert.deepEqual(fake.helperCalls.at(-1)?.payload, { track: 2, query: "fingerstyle bass", choose: "fingerstyle bass" });
  await client.call("gb_set_sound", { track: 2, search: "bass", choose: "Muted Bass" });
  assert.deepEqual(fake.helperCalls.at(-1)?.payload, { track: 2, query: "bass", choose: "Muted Bass", exact: true });
  assert.match(await client.fail("gb_set_sound", { track: 2 }), /path or search words/);
  await client.close();
});

test("Smart Controls are shown, listed and set through the helper", async () => {
  const { client, fake } = await connect({ state: PROJECT });
  assert.deepEqual(await client.call("gb_show_smart_controls", { visible: false }), { visible: false });
  const listed = await client.call<{ controls: { name: string }[] }>("gb_list_smart_controls", { track: 2 });
  assert.equal(listed.controls[0]?.name, "Cutoff");
  const set = await client.call<{ changed: { value: number } }>("gb_set_smart_control", { control: "cutoff", value: 0.8 });
  assert.equal(set.changed.value, 0.8);
  assert.deepEqual(fake.helperCalls.map((c) => c.payload), [{ visible: false }, { track: 2 }, { control: "cutoff", value: 0.8 }]);
  await client.close();
});

// A GarageBand window as @snoop/ax reports it: control bar, tracks area with two rows, and the Loop Browser.
const node = (path: number[], role: string, extra: Partial<AxNode> = {}): AxNode => ({ path, role, childCount: 0, ...extra });
const WINDOW: AxNode[] = [
  node([0], "AXWindow", { title: "song - Tracks" }),
  node([0, 0], "AXGroup", { description: "Control Bar" }),
  node([0, 1], "AXGroup", { description: "Tracks", position: { x: 10, y: 100 }, size: { width: 1200, height: 600 } }),
  node([0, 1, 0], "AXGroup", { description: "Tracks header", position: { x: 10, y: 100 }, size: { width: 200, height: 500 } }),
  node([0, 1, 0, 0], "AXLayoutItem", { description: "Track 1 “Drums”", position: { x: 10, y: 100 }, size: { width: 200, height: 80 } }),
  node([0, 1, 0, 1], "AXLayoutItem", { description: "Track 2 “Bass”", position: { x: 10, y: 180 }, size: { width: 200, height: 80 } }),
  node([0, 2], "AXGroup", { description: "Loop Browser" }),
  node([0, 2, 0], "AXTextField", { description: "search" }),
  node([0, 2, 1], "AXStaticText", { value: "Funky Bass 01", position: { x: 1300, y: 300 }, size: { width: 100, height: 20 } }),
];

test("gb_add_loop searches the Loop Browser, drags the loop below the last track and confirms the new track", async () => {
  const { client, fake } = await connect({ state: { ...PROJECT, nodes: WINDOW } });
  const result = await client.call<{ added: { track: number; name: string } }>("gb_add_loop", { name: "Funky Bass 01" });
  assert.deepEqual([result.added.track, result.added.name], [3, "Loop"]);
  const setValue = fake.axCalls.find((c) => c.name === "setValue");
  assert.deepEqual(setValue?.args.slice(1), [{ path: [0, 2, 0], expect: { role: "AXTextField", description: "search" } }, "Funky Bass 01"]);
  const drag = fake.axCalls.find((c) => c.name === "drag");
  assert.deepEqual(drag?.args.slice(0, 2), [{ x: 1350, y: 310 }, { x: 240, y: 290 }]);
  assert.ok(!fake.axCalls.some((c) => c.name === "pressKey"), "the Loop Browser was already open");
  await client.close();
});

test("gb_add_loop says what the Loop Browser shows when the loop is not there", async () => {
  const { client, fake } = await connect({ state: { ...PROJECT, nodes: WINDOW } });
  assert.match(await client.fail("gb_add_loop", { name: "Orchestral Hit" }), /no loop called "Orchestral Hit".*Funky Bass 01/);
  assert.ok(!fake.axCalls.some((c) => c.name === "drag"), "nothing is dragged");
  await client.close();
});

test("gb_screenshot returns the window as an image and can keep a full-size copy", async () => {
  const { client, fake } = await connect({ state: PROJECT });
  const result = await client.callTool("gb_screenshot", { save: "layout" });
  assert.ok(!result.isError, JSON.stringify(result));
  const [image, text] = result.content as { type: string; data?: string; mimeType?: string; text?: string }[];
  assert.equal(image?.type, "image");
  assert.equal(image?.mimeType, "image/png");
  assert.ok(Buffer.from(image!.data!, "base64").subarray(1, 4).toString() === "PNG");
  const note = JSON.parse(text!.text!) as { window: string; saved: string };
  assert.equal(note.window, "song - Tracks");
  assert.equal(dirname(note.saved), join(fake.root, "screenshots"));
  assert.ok(existsSync(note.saved));
  const shot = fake.axCalls.find((c) => c.name === "screenshot");
  assert.deepEqual(shot?.args[1], { x: 10, y: 20, width: 1200, height: 800 });
  await client.close();
});

test("an empty screenshot points at the Screen Recording permission", async () => {
  const { writeFile } = await import("node:fs/promises");
  const { client } = await connect({ state: PROJECT, ax: { screenshot: async (file: string) => (await writeFile(file, "x"), file) } });
  assert.match(await client.fail("gb_screenshot"), /Screen Recording/);
  await client.close();
});

test("gb_ui_snapshot lists the window, finds elements by text and role, and points out dialogs", async () => {
  const sheet = node([0, 3], "AXSheet", { description: "Save" });
  const { client } = await connect({ state: { ...PROJECT, nodes: [...WINDOW, sheet] } });
  const all = await client.call<{ windows: { title: string }[]; dialogs: AxNode[]; nodes: AxNode[] }>("gb_ui_snapshot");
  assert.equal(all.windows[0]?.title, "song - Tracks");
  assert.deepEqual(all.dialogs.map((d) => d.path), [[0, 3]]);
  assert.equal(all.nodes.length, WINDOW.length + 1);
  const found = await client.call<{ nodes: AxNode[] }>("gb_ui_snapshot", { text: "funky" });
  assert.deepEqual(found.nodes.map((n) => n.path), [[0, 2, 1]]);
  const rows = await client.call<{ nodes: AxNode[] }>("gb_ui_snapshot", { role: "AXLayoutItem" });
  assert.equal(rows.nodes.length, 2);
  await client.close();
});

test("gb_check_permissions says what is missing and how to fix it", async () => {
  const missing = await connect({ env: { SNOOP_AX_HELPER: "/nonexistent/snoop-ax", SNOOP_GB_HELPER: "/nonexistent/gb-helper" } });
  const report = await missing.client.call<{ ready: boolean; helpers: { ax: boolean }; fix: string[] }>("gb_check_permissions");
  assert.equal(report.ready, false);
  assert.equal(report.helpers.ax, false);
  assert.match(report.fix.join(" "), /npm run build:helper/);
  await missing.client.close();

  const untrusted = await connect({ env: { SNOOP_AX_HELPER: "/bin/sh", SNOOP_GB_HELPER: "/bin/sh" }, state: { trusted: false } });
  const second = await untrusted.client.call<{ ready: boolean; accessibility: boolean; automation: string; garageBand: { version: string }; fix: string[] }>("gb_check_permissions");
  assert.equal(second.accessibility, false);
  assert.equal(second.automation, "granted");
  assert.equal(second.garageBand.version, "10.4.15");
  assert.deepEqual(second.fix, ["Allow the app running this server in System Settings > Privacy & Security > Accessibility."]);
  await untrusted.client.close();
});

test("live loop search, selection and a custom drag are separate and bounded", async t => {
  const nodes = WINDOW.map(n => n.role === "AXWindow" ? { ...n, position: { x: 10, y: 20 } } : n);
  const { client, fake } = await connect({ state: { ...PROJECT, nodes } });
  t.after(() => client.close());
  const result = await client.call<{ visible: { name: string }[] }>("gb_search_loops", { browser: true, text: "Funky" });
  assert.equal(result.visible[0]?.name, "Funky Bass 01");
  const name = "Funky Bass 01";
  await client.call("gb_add_loop", { name, selectOnly: true });
  assert.equal(fake.axCalls.at(-1)?.name, "click");
  assert.equal(fake.axCalls.some(c => c.name === "drag"), false);
  const destination = { x: 320, y: 130 };
  assert.match(await client.fail("gb_add_loop", { name, destination }), /acknowledge/);
  assert.match(await client.fail("gb_add_loop", { name, destination: { x: 20, y: 2 }, acknowledgeContentInstallRisk: true }), /outside/);
  await client.call("gb_add_loop", { name, destination, acknowledgeContentInstallRisk: true });
  assert.deepEqual(fake.axCalls.at(-1)?.args[1], { x: 330, y: 150 });
});

test("desktop readiness never requests Automation in the background", async (t) => {
  let requests = 0;
  const { client } = await connect({
    env: { SNOOP_AX_HELPER: "/bin/sh", SNOOP_GB_HELPER: "/bin/sh" },
    state: { running: true },
    gb: { getStatus: async () => { requests++; return { running: true, documents: [] }; } },
  });
  t.after(() => client.close());
  const check = await client.call<{ automation: string }>("gb_check_permissions", { passive: true });
  assert.equal(check.automation, "unknown");
  assert.equal(requests, 0);
  await client.call("gb_check_permissions");
  assert.equal(requests, 1);
});
