import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as zlib from "node:zlib";
import { test } from "node:test";
import { AxError, annotate, appVersion, callHelper, helperPath, isTrusted, menus, runAppleScript, runningApps } from "../src/index.js";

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

// A plain grey PNG, width x height pixels.
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height, 0x80);
  for (let y = 0; y < height; y++) rows[y * (width * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

test("annotate draws boxes and a grid on a Retina-sized picture without Accessibility", { skip: !darwin || !built }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "snoop-annotate-"));
  try {
    await writeFile(join(dir, "in.png"), png(400, 200));
    const result = await annotate(join(dir, "in.png"), join(dir, "out.png"), {
      width: 200,
      height: 100,
      gridStep: 50,
      boxes: [{ label: "1", x: 10, y: 10, width: 40, height: 20 }],
    });
    assert.deepEqual(result, { output: join(dir, "out.png"), width: 400, height: 200, boxes: 1 });
    const out = await readFile(join(dir, "out.png"));
    assert.equal(out.subarray(1, 4).toString("ascii"), "PNG");
    assert.notDeepEqual(out, await readFile(join(dir, "in.png")));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
