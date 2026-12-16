import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { explain } from "../src/jxa.js";
import { withLock } from "../src/lock.js";
import { findLoopDb } from "../src/loops.js";

test("reduces osascript output to the message", () => {
  assert.equal(explain("execution error: Error: Error: Timed out waiting for x (-2700)\n"), "Timed out waiting for x");
  assert.match(explain("execution error: osascript is not allowed assistive access. (-1719)"), /Accessibility/);
});

test("lets one caller at a time hold the lock and recovers a dead one", async () => {
  const root = await mkdtemp(join(tmpdir(), "gbmcp-"));
  const dir = join(root, "lock");
  try {
    await withLock(async () => {
      await assert.rejects(withLock(async () => 1, dir), /Another agent/);
    }, dir);
    await mkdir(dir);
    await writeFile(join(dir, "pid"), "999999999");
    assert.equal(await withLock(async () => 2, dir), 2);
  } finally {
    await rm(root, { recursive: true });
  }
});

test("picks the newest loop database", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gbmcp-"));
  try {
    assert.throws(() => findLoopDb(dir), /No Apple Loops database/);
    for (const v of [9, 11, 10]) await writeFile(join(dir, `LoopsDatabaseV${v}.db`), "");
    assert.equal(findLoopDb(dir), join(dir, "LoopsDatabaseV11.db"));
  } finally {
    await rm(dir, { recursive: true });
  }
});
