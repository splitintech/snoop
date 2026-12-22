import { readFile, lstat } from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { dirname, join, basename } from "node:path";
import assert from "node:assert/strict";
import { fingerprint } from "./source.mjs";
import { save, sha, evidence } from "./gate.mjs";
import { command, criterion } from "./criteria.mjs";
const [name, file, ...args] = process.argv.slice(2);
const argv = command(name, args);
assert.ok(file, "Pass a candidate DMG path");
const sourceSha256 = await fingerprint();
const dmgSha256 = sha(await readFile(file));
const candidate = JSON.parse(await readFile(join(dirname(file), "candidate.json"), "utf8"));
assert.equal(candidate.name, basename(file));
assert.equal(candidate.sourceSha256, sourceSha256);
assert.equal(candidate.sha256, dmgSha256);
assert.equal(
  candidate.kind,
  "notarized",
  "Use the final candidate for release evidence. Standalone qualification commands can rehearse the same checks.",
);
assert.ok(
  candidate.check.webviewReady &&
    candidate.check.offlineBundleVerified &&
    candidate.check.scopeVerified &&
    candidate.check.signatureVerified,
);
assert.equal(candidate.check.sha256, dmgSha256);
assert.equal(candidate.check.sourceSha256, sourceSha256);
const path = join(evidence, name + ".json");
await lstat(path).then(
  () => {
    throw Error("Archive the previous " + name + " receipt before requalifying");
  },
  (e) => {
    if (e.code !== "ENOENT") throw e;
  },
);
const output = createHash("sha256");
let text = "";
const child = spawn(process.execPath, argv, { stdio: ["inherit", "pipe", "inherit"] });
child.stdout.on("data", (chunk) => {
  output.update(chunk);
  process.stdout.write(chunk);
  if (name === "reliability") text += chunk;
});
const [code, signal] = await once(child, "close");
assert.ok(!signal && code === 0, "Qualification incomplete, no release evidence recorded");
assert.equal(await fingerprint(), sourceSha256, "Source changed during check");
assert.equal(sha(await readFile(file)), dmgSha256, "Candidate changed during check");
const result = {
  kind: "qualification",
  check: name,
  at: new Date().toISOString(),
  sourceSha256,
  dmgSha256,
  passed: true,
  outputSha256: output.digest("hex"),
};
if (name === "reliability") {
  const summary = JSON.parse(text);
  assert.equal(summary.kind, "native-reliability");
  assert.equal(summary.sourceSha256, sourceSha256);
  result.sessions = summary.sessions;
}
await save(name, criterion(result, name, sourceSha256, dmgSha256));
