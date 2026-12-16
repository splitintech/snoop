import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { test } from "node:test";
import { AxError, appVersion, callHelper, helperPath, isTrusted, menus, runAppleScript, runningApps } from "../src/index.js";

const darwin = process.platform === "darwin";
const built = await access(helperPath()).then(() => true, () => false);

test("AppleScript gets its inputs through argv, so quotes cannot change the script", { skip: !darwin }, async () => {
  const tricky = `x" & (do shell script "echo pwned") & "`;
  const out = await runAppleScript("on run argv\n  return item 1 of argv\nend run", [tricky]);
  assert.equal(out, tricky);
});

test("app versions come from the bundle's Info.plist", { skip: !darwin }, async () => {
  assert.match((await appVersion("/System/Applications/TextEdit.app")) ?? "", /^\d+\.\d+/);
  assert.equal(await appVersion("/Applications/Not There.app"), null);
});

test("the built helper speaks protocol 1 and lists running apps", { skip: !darwin || !built }, async () => {
  assert.deepEqual(await callHelper({ command: "version" }), { protocol: 1 });
  const apps = await runningApps();
  assert.ok(apps.some((a) => a.bundleId === "com.apple.finder"), "Finder is running");
});

test("Accessibility commands refuse cleanly without permission, or read Finder's menus with it", { skip: !darwin || !built }, async () => {
  if (await isTrusted()) {
    const list = await menus("com.apple.finder", { maxDepth: 1 });
    assert.ok(list.some((m) => m.title === "File"));
  } else {
    await assert.rejects(menus("com.apple.finder"), (e: unknown) => e instanceof AxError && e.code === "not-trusted");
  }
});
