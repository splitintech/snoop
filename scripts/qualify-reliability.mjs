// Preserve all failed native sessions. Three fresh hosts, ten independent comparisons each.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { fingerprint } from "./phase9/source.mjs";
const root = await mkdtemp(join(tmpdir(), "snoop-reliability-"));
const sourceSha256 = await fingerprint();
const sessions = [];
console.error("Session reports", root);
for (let i = 0; i < 3; i++) {
  const path = join(root, "session-" + (i + 1) + ".json");
  execFileSync(process.execPath, ["scripts/qualify-host.mjs", "--record", path, "--repeat", "--rounds=10"], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  const report = await readFile(path);
  const { mixedAudio, lmms, guardedAttempts } = JSON.parse(report);
  assert.equal(guardedAttempts, 1, "Guarded export required a retry. Review the failure before qualification.");
  assert.equal(mixedAudio.length, 10);
  for (const r of mixedAudio) {
    assert.ok(r.verified && r.aligned && r.residualDb !== null && r.residualDb <= -60 && r.diagnostic.peak <= 4);
    assert.deepEqual(r.diagnostic.gaps, []);
    assert.deepEqual(r.diagnostic.silentStems, []);
    assert.equal(r.diagnostic.clipped, 0);
    assert.equal(r.evidence.length, 5);
    for (const stem of r.evidence) {
      assert.equal(stem.rate, 48000);
      assert.equal(stem.channels, 2);
      assert.equal(stem.frames, r.frames);
      assert.notEqual(stem.firstFrame, null);
    }
    assert.deepEqual(r.comparison, [], "Independent render changed beyond rounding tolerance");
  }
  sessions.push({
    lmms,
    reportSha256: createHash("sha256").update(report).digest("hex"),
    comparisons: mixedAudio.length,
    worstDb: Math.max(...mixedAudio.map((r) => r.residualDb)),
    peak: Math.max(...mixedAudio.map((r) => r.diagnostic.peak)),
  });
  console.error("Verified session", i + 1);
}
assert.equal(await fingerprint(), sourceSha256, "Build changed during qualification");
const result = JSON.stringify(
  { kind: "native-reliability", sourceSha256, at: new Date().toISOString(), sessions },
  null,
  2,
);
await writeFile(join(root, "summary.json"), result, { flag: "wx" });
console.log(result);
