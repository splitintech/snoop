import { test } from "node:test";
import assert from "node:assert/strict";
import { chmod, lstat, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setBundledBinModes } from "../scripts/phase9/image.mjs";
import {
  accepted,
  productionConfig,
  signingArgs,
  requireRun,
  validateCandidate,
  versionOf,
  requireDraft,
} from "../scripts/distribution.mjs";
test("bundled workspace CLI modes agree after fresh and incremental compiles", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "snoop-bin-mode-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const server = join(dir, "server.js");
  await writeFile(server, "#!/usr/bin/env node\n");
  for (const mode of [0o644, 0o755]) {
    await chmod(server, mode);
    await setBundledBinModes(dir, { server: "server.js", alias: "server.js", excluded: "owner-cli.mjs" });
    assert.equal((await lstat(server)).mode & 0o777, 0o755);
  }
  await assert.rejects(lstat(join(dir, "owner-cli.mjs")), { code: "ENOENT" });
  await assert.rejects(setBundledBinModes(dir, { misplaced: "../outside" }), /outside/);
  await symlink(server, join(dir, "link"));
  await assert.rejects(setBundledBinModes(dir, { linked: "link" }), /regular/);
});

const team = "A123456789",
  head = "1".repeat(40),
  digest = "2".repeat(64),
  source = "3".repeat(64),
  name = "Snoop_1.0.0_aarch64.dmg";
const signed = {
  kind: "notarized",
  version: "1.0.0",
  name,
  team,
  submissions: ["c51ddc31-412f-4334-a4de-820a736be378", "d51ddc31-412f-4334-a4de-820a736be379"],
  sha256: digest,
  sourceSha256: source,
  check: {
    sha256: digest,
    sourceSha256: source,
    signatureVerified: true,
    offlineBundleVerified: true,
    webviewReady: true,
    scopeVerified: true,
  },
};
test("production requires a matching team, Keychain profile, hardened runtime and accepted submission", () => {
  const env = {
    SNOOP_TEAM_ID: team,
    SNOOP_DEVELOPER_ID: "Developer ID Application: Example (" + team + ")",
    SNOOP_NOTARY_PROFILE: "snoop",
  };
  const config = productionConfig(env);
  for (const entry of [{ SNOOP_TEAM_ID: "B123456789" }, { SNOOP_NOTARY_PROFILE: "" }, { SNOOP_DEVELOPER_ID: "-" }])
    assert.throws(() => productionConfig({ ...env, ...entry }));
  const flags = signingArgs("node", config.id, "Node.entitlements.plist");
  for (const flag of ["--timestamp", "runtime", "Node.entitlements.plist", config.id]) assert.ok(flags.includes(flag));
  assert.ok(!flags.includes("--deep"));
  for (const v of ["0.0.0", "1.2", "../1.2.3", "1.2.3+extra"]) assert.throws(() => versionOf(v));
  const id = signed.submissions[0];
  assert.throws(() => accepted({ id: "c".repeat(36), status: "Accepted" }));
  assert.equal(accepted({ id, status: "Accepted" }), id);
  for (const status of ["Invalid", "In Progress", "Rejected"]) assert.throws(() => accepted({ status, id }));
});
test("a rehearsal, changed source, wrong team, missing smoke check or unreviewed image cannot be promoted", () => {
  const validate = (x) => validateCandidate(x, { dmgSha256: digest }, team, source, digest);
  assert.equal(validate(signed), "v1.0.0");
  for (const overrides of [
    { kind: "rehearsal" },
    { team: "ABC" },
    { sha256: source },
    { sourceSha256: digest },
    { submissions: ["a", "b"] },
    { submissions: [signed.submissions[0], signed.submissions[0].toUpperCase()] },
    { name: "X.dmg" },
    { check: { ...signed.check, webviewReady: false } },
  ])
    assert.throws(() => validate({ ...signed, ...overrides }));
  assert.throws(() => validateCandidate(signed, { dmgSha256: source }, team, source, digest));
});
test("only successful hosted runs on the exact head and latest run number qualify", () => {
  const ok = {
    head_sha: head,
    head_branch: "main",
    event: "workflow_dispatch",
    path: ".github/workflows/release-gate.yml",
    run_number: 2,
    status: "completed",
    conclusion: "success",
  };
  const check = (...runs) => requireRun({ workflow_runs: runs }, head, "release-gate.yml", "workflow_dispatch");
  check(ok);
  for (const override of [
    { head_branch: "wip" },
    { head_sha: "other" },
    { path: "ci.yml" },
    { event: "pull_request" },
    { conclusion: "failure" },
    { status: "queued" },
  ])
    assert.throws(() => check({ ...ok, ...override }));
  assert.throws(() => check(ok, { ...ok, run_number: 3, conclusion: "failure" }));
});
test("publication requires exactly one finished upload matching local bytes, commit and tag", () => {
  const file = { digest: "sha256:" + digest, state: "uploaded", name };
  const draft = { draft: true, tag_name: "v1.0.0", target_commitish: head, assets: [file] };
  const check = (x) => requireDraft(x, head, "v1.0.0", name, digest);
  check(draft);
  for (const change of [
    { draft: false },
    { tag_name: "v2" },
    { target_commitish: "other" },
    { assets: [] },
    { assets: [file, file] },
    { assets: [{ ...file, digest: null }] },
    { assets: [{ ...file, state: "starting" }] },
  ])
    assert.throws(() => check({ ...draft, ...change }));
});
