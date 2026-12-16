import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isStored } from "../src/project.js";

test("treats empty and Untitled project packages as not saved", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gbmcp-"));
  try {
    const data = join(dir, "Alternatives", "000");
    await mkdir(data, { recursive: true });
    assert.equal(await isStored(dir), false);
    await writeFile(join(data, "ProjectData"), "x");
    assert.equal(await isStored(dir), true);

    const untitled = join(dir, "Untitled 2.band");
    await mkdir(join(untitled, "Alternatives", "000"), { recursive: true });
    await writeFile(join(untitled, "Alternatives", "000", "ProjectData"), "x");
    assert.equal(await isStored(untitled), false);

    const japanese = join(dir, "名称未設定 2.band");
    await mkdir(join(japanese, "Alternatives", "000"), { recursive: true });
    await writeFile(join(japanese, "Alternatives", "000", "ProjectData"), "x");
    assert.equal(await isStored(japanese), false);
  } finally {
    await rm(dir, { recursive: true });
  }
});
