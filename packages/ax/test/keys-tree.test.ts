import assert from "node:assert/strict";
import { test } from "node:test";
import { findMenuItems, findNodes, flattenMenus, keyCode, modifiers, targetOf, type AxNode, type MenuItem } from "../src/index.js";

test("keys are named, with common aliases", () => {
  assert.equal(keyCode("s"), 1);
  assert.equal(keyCode("S"), 1);
  assert.equal(keyCode("return"), 36);
  assert.equal(keyCode("Enter"), 36);
  assert.equal(keyCode("left arrow"), 123);
  assert.equal(keyCode("space"), 49);
  assert.equal(keyCode("F12"), 111);
  assert.throws(() => keyCode("hyper"), /Unknown key/);
  assert.deepEqual(modifiers(["cmd", "Shift", "alt", "command"]), ["command", "shift", "option"]);
  assert.throws(() => modifiers(["fn"]), /Unknown modifier/);
});

const nodes: AxNode[] = [
  { path: [0], role: "AXWindow", title: "Untitled - Tracks", childCount: 3 },
  { path: [0, 0], role: "AXButton", description: "Play", enabled: true, childCount: 0 },
  { path: [0, 1], role: "AXButton", description: "Play from Selection", enabled: false, childCount: 0 },
  { path: [0, 2], role: "AXSlider", description: "Tempo", value: 124, childCount: 0 },
  { path: [0, 3], role: "AXTextField", value: "play", childCount: 0 },
];

test("findNodes ranks exact labels before partial ones and filters by role and state", () => {
  assert.deepEqual(findNodes(nodes, { text: "play" }).map((n) => n.path), [[0, 0], [0, 3], [0, 1]]);
  assert.deepEqual(findNodes(nodes, { text: "play", exact: true }).map((n) => n.path), [[0, 0], [0, 3]]);
  assert.deepEqual(findNodes(nodes, { text: "play", role: "AXButton", enabledOnly: true }).map((n) => n.path), [[0, 0]]);
  assert.deepEqual(findNodes(nodes, { role: "AXSlider" }).map((n) => n.description), ["Tempo"]);
});

test("a target expects the role and names seen in the snapshot", () => {
  assert.deepEqual(targetOf(nodes[1]!), { path: [0, 0], expect: { role: "AXButton", description: "Play" } });
});

const menus: MenuItem[] = [
  { title: "File", enabled: true, items: [
    { title: "Save", enabled: true, shortcut: { key: "S", modifiers: ["command"] } },
    { title: "Share", enabled: true, items: [{ title: "Export Song to Disk…", enabled: false }] },
  ] },
  { title: "Track", enabled: true, items: [{ title: "New Track…", enabled: true }] },
];

test("menus flatten to paths and search by words, ellipsis-insensitive", () => {
  assert.deepEqual(flattenMenus(menus).map((m) => m.path.join(" > ")), [
    "File > Save", "File > Share", "File > Share > Export Song to Disk…", "Track > New Track…",
  ]);
  const found = findMenuItems(menus, "export disk...");
  assert.deepEqual(found.map((m) => m.path), [["File", "Share", "Export Song to Disk…"]]);
  assert.equal(found[0]!.enabled, false);
  assert.deepEqual(findMenuItems(menus, "share").map((m) => m.path.length), [2, 3], "the item itself before its children");
});
