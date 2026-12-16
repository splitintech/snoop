import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { SPIDERMAN_PACKAGES, SPIDERMAN_SHA, readSums, verifyVendored } from "../scripts/pack-spiderman.mjs";

test("the vendored Spiderman tarballs match SHA256SUMS", () => {
  const { count, problems } = verifyVendored();
  assert.deepEqual(problems, []);
  assert.equal(count, SPIDERMAN_PACKAGES.length);
  assert.match(SPIDERMAN_SHA, /^[0-9a-f]{40}$/);
});

test("a changed or unlisted tarball is reported", () => {
  const dir = mkdtempSync(join(tmpdir(), "snoop-vendor-"));
  try {
    writeFileSync(join(dir, "a.tgz"), "original");
    writeFileSync(join(dir, "SHA256SUMS"), `${"0".repeat(64)}  a.tgz\n`);
    writeFileSync(join(dir, "b.tgz"), "extra");
    const { problems } = verifyVendored(dir);
    assert.deepEqual(problems, ["a.tgz does not match SHA256SUMS", "b.tgz is not listed in SHA256SUMS"]);
    assert.equal(readSums(join(dir, "SHA256SUMS")).size, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
