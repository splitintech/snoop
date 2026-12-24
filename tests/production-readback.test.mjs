import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { requireReviewedMerge, verifyDownload } from "../scripts/distribution.mjs";
import { inventory } from "../scripts/qualify-integrations.mjs";
import { capturePiano, pianoChange, pianoSnapshot } from "../apps/desktop/readback.mjs";
import { candidateInfo } from "../scripts/phase9/runtime.mjs";

const project = { name: "Disposable", path: null };
const selected = [1, "Keys"];
const tree = (...labels) => ({
  running: true,
  truncated: false,
  dialogs: [],
  nodes: [
    { role: "AXGroup", path: [1, 1], title: "Piano Roll" },
    ...labels.map((value, i) => ({ path: [1, 1, i], value, role: "AXCell" })),
  ],
});
const snap = (...notes) => pianoSnapshot(project, selected, tree(...notes));
test("piano-roll delta requires one actual pitch or position change and a stable grid", () => {
  const a = "C4 1.1.1",
    b = "F4 2.1.1",
    c = "F4 2.2.1";
  assert.equal(pianoChange(snap(a, b), snap(a, c)).changedNotes, 1);
  assert.equal(pianoChange(snap(a, b), snap(a, "F#4 2.1.1")).changedNotes, 1);
  assert.throws(() => pianoChange(snap(a, b), snap(b, a)));
  assert.throws(() => pianoChange(snap(a, b), snap(a, "F4 02:01:01")));
  assert.throws(() => pianoChange(snap(a, b), snap(c, c)));
  assert.throws(() => pianoChange(snap(a, b), snap(c)));
  assert.throws(() => pianoChange(snap(a), pianoSnapshot(project, [2, "Bass"], tree(c))));
  assert.throws(() => pianoSnapshot(project, selected, { ...tree(a), truncated: true }));
  assert.throws(() => pianoSnapshot(project, selected, { ...tree(a), dialogs: [{}] }));
  assert.throws(() => snap("No readable music"));
});
test("mounted app enforces its own permissions and project identity before and after a read", async () => {
  const fixture = {
    gb_check_permissions: { accessibility: true, automation: "granted" },
    gb_status: { documents: [project] },
    gb_list_tracks: { tracks: [{ track: 1, name: "Keys", selected: true }] },
    gb_ui_snapshot: tree("C4 1.1.1"),
  };
  const read = async (name) => fixture[name];
  assert.deepEqual(await capturePiano(read, project), snap("C4 1.1.1"));
  await assert.rejects(capturePiano(read, { ...project, name: "other" }));
  fixture.gb_check_permissions.automation = "denied";
  await assert.rejects(capturePiano(read, project));
});
test("public release verifies a fresh download and rejects the wrong target and bytes", async () => {
  const payload = Buffer.from("sample build");
  const digest = createHash("sha256").update(payload).digest("hex");
  const tag = "v1.0.0",
    name = "Snoop.dmg";
  const asset = {
    name,
    digest: "sha256:" + digest,
    size: payload.length,
    state: "uploaded",
    browser_download_url: "https://github.com/splitintech/snoop/releases/download/" + tag + "/" + name,
  };
  const verify = (body) =>
    verifyDownload(
      { draft: false, tag_name: tag, assets: [asset] },
      tag,
      name,
      digest,
      payload.length,
      async () => new Response(body),
    );
  await verify(payload);
  await assert.rejects(verify("tamper build"));
  await assert.rejects(verify("sample"));
  asset.browser_download_url = "https://example.invalid";
  await assert.rejects(verify(payload));
});
test("publication requires independent approval on the final PR head before merge", () => {
  const pr = {
    base: { ref: "main", repo: { full_name: "splitintech/snoop" } },
    head: { sha: "a".repeat(40) },
    merge_commit_sha: "commit",
    merged_at: "2025-05-01",
    number: 1,
    user: { id: 10 },
  };
  const approval = {
    id: 1,
    submitted_at: "2025-04-01",
    user: { id: 11, type: "User" },
    state: "APPROVED",
    commit_id: pr.head.sha,
  };
  const check = (...r) => requireReviewedMerge("commit", [pr], () => r);
  assert.equal(check(approval), 1);
  for (const change of [
    { user: { type: "User", id: 10 } },
    { commit_id: "b".repeat(40) },
    { submitted_at: "2025-06-01" },
    { state: "COMMENTED" },
  ])
    assert.throws(() => check({ ...approval, ...change }));
  assert.throws(() => check(approval, { ...approval, id: 2, state: "DISMISSED" }));
  assert.throws(() => check());
});
test("isolated optional dependency inventory distinguishes links, missing files and readiness", async (t) => {
  const work = await mkdtemp(join(tmpdir(), "snoop-inventory-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  const env = { LMMS_ATELIER_DSP: work, LMMS_ATELIER_INSTRUMENTS: "relative" };
  assert.equal(inventory(env).groovebox.state, "incomplete");
  assert.equal(inventory(env).workshop.state, "relative path");
  await mkdir(join(work, "src/groovebox"), { recursive: true });
  await writeFile(join(work, "src/groovebox/index.js"), "");
  assert.equal(inventory(env).groovebox.state, "present");
  assert.equal(inventory(env).instruments.state, "incomplete");
  assert.ok(!JSON.stringify(inventory(env)).includes(work));
});
test("no live workflow accepts a self-declared preview or mismatched source", async (t) => {
  const work = await mkdtemp(join(tmpdir(), "snoop-eligibility-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  const file = join(work, "Snoop_1.0.0_aarch64.dmg");
  const save = (record) =>
    writeFile(
      join(work, "candidate.json"),
      JSON.stringify({ name: "Snoop_1.0.0_aarch64.dmg", team: "AAA1112223", version: "1.0.0", ...record }),
    );
  await save({ kind: "rehearsal" });
  await assert.rejects(candidateInfo(file, "a", "b"));
  await save({ kind: "notarized", sourceSha256: "different" });
  await assert.rejects(candidateInfo(file, "a", "b"));
});
