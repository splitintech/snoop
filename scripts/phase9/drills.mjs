import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { drills, save, drillHash } from "./gate.mjs";
import { fingerprint } from "./source.mjs";

const sourceSha256 = await fingerprint(),
  testSha256 = await drillHash();
const tap = execFileSync(process.execPath, ["--test", "--test-reporter=tap", "tests/phase9-drills.test.mjs"], {
  encoding: "utf8",
  timeout: 120000,
  env: { ...process.env, SNOOP_PHASE9_NATIVE: "1" },
});
const passed = [...tap.matchAll(/^ok \d+ - drill ([a-z-]+)$/gm)].map((m) => m[1]);
assert.deepEqual(passed, drills);
for (const key of ["skipped", "cancelled", "fail", "todo"]) assert.match(tap, new RegExp("^# " + key + " 0$", "m"));
assert.equal(await fingerprint(), sourceSha256);
assert.equal(await drillHash(), testSha256);
const record = { kind: "drills", at: new Date().toISOString(), sourceSha256, native: true, passed, testSha256 };
if (process.argv.includes("--record")) await save("drills", record);
console.log(JSON.stringify(record, null, 2));
