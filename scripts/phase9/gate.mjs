import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { z } from "zod";
import { operations, modes } from "../../apps/desktop/qualification.mjs";
import { checkSchemas } from "../check-schemas.mjs";
import { criteria, criterion } from "./criteria.mjs";
import { fingerprint } from "./source.mjs";

export const drills = [
  "stale-revision",
  "duplicate-prompt",
  "surprise-dialog",
  "missing-patch",
  "killed-render",
  "unplugged-mpk",
];
export const evidence = "docs/evidence/phase9";
export const sha = (data) => createHash("sha256").update(data).digest("hex");
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const date = z.iso.datetime();
const positive = z.int().positive();
const session = z.string().regex(/^[a-f0-9]{32}$/);
const record = z.strictObject({
  session,
  actionId: hash,
  inputDigest: hash,
  operation: z.enum(operations),
  origin: z.enum(modes),
  controller: z.enum(["apple-on-device", "gemini", "claude-code"]),
  modelDigest: hash.nullable(),
  waiting: z.boolean(),
  approved: z.boolean(),
  state: z.literal("succeeded"),
  createdAt: positive,
  completedAt: positive,
});
const measures = z.strictObject({
  bars: z.literal(8),
  midiNotes: z.int().min(8),
  midiParts: positive.max(2),
  projectDigest: hash,
  wavTracks: positive.max(2),
  wavFrames: positive,
  projectSha256: hash,
  stems: positive,
  frames: positive,
  residualDb: z.number().min(-150).max(-60),
  sourceTracksChecked: positive,
  sourceGaps: z.literal(0),
  peakDifference: z.int().nonnegative(),
  bundleDigest: hash,
  originalFiles: z.int().min(10),
  originalsDigest: hash,
});
const live = z.strictObject({
  kind: z.literal("live"),
  mode: z.enum(modes),
  session,
  sourceSha256: hash,
  dmgSha256: hash,
  startedAt: date,
  runtimeSha256: hash,
  at: date,
  portDigest: hash,
  deviceBacked: z.literal(true),
  claudeCode: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .nullable(),
  receipts: z.array(record).length(operations.length),
  measures,
  manual: z.strictObject({
    piano: z.strictObject({ before: hash, after: hash, changedNotes: z.literal(1) }),
    mpc: z.strictObject({
      measured: z.literal(true),
      stopped: z.literal(true),
      version: z.string().regex(/^3\.\d+(?:\.\d+)*$/),
      edition: z.literal("beats"),
      tracks: positive,
      placementDigest: hash,
      audible: z.literal(true),
    }),
    before: hash,
    after: hash,
    imported: hash,
    confirmed: z.literal(true),
  }),
});
const failures = z.strictObject({
  kind: z.literal("drills"),
  sourceSha256: hash,
  at: date,
  native: z.literal(true),
  passed: z.array(z.enum(drills)).length(drills.length),
  testSha256: hash,
});
const approval = z.strictObject({ kind: z.literal("owner-review"), at: date, evidenceSha256: hash, dmgSha256: hash });
const distinct = (values, message) => assert.equal(new Set(values).size, values.length, message);
function dated(at, now) {
  assert.ok(Date.parse(at) <= now, "Evidence is dated in the future");
}
export function validateRun(input, mode, source, now = Date.now()) {
  const r = live.parse(input);
  assert.equal(r.mode, mode);
  assert.equal(r.sourceSha256, source, "Source differs from the qualified app");
  assert.equal(!!r.claudeCode, mode === "mcp", "Claude Code launch required only for MCP");
  dated(r.at, now);
  let lower = Date.parse(r.startedAt);
  for (const [i, a] of r.receipts.entries()) {
    assert.equal(a.session, r.session);
    assert.equal(a.origin, mode);
    assert.equal(a.controller, { local: "apple-on-device", api: "gemini", mcp: "claude-code" }[mode]);
    assert.equal(a.operation, operations[i]);
    assert.equal(a.waiting, i < 3);
    assert.equal(a.approved, i < 3);
    assert.equal(a.modelDigest === null, mode === "mcp");
    assert.equal(a.modelDigest, r.receipts[0].modelDigest);
    assert.ok(a.createdAt >= lower && a.completedAt >= a.createdAt, "Invalid action chronology");
    if (i === 0) assert.ok(a.completedAt - a.createdAt >= 15950, "Capture ended too soon");
    lower = a.completedAt;
  }
  assert.ok(lower <= Date.parse(r.at), "Incomplete run");
  const m = r.measures;
  assert.equal(r.manual.mpc.tracks, m.midiParts + m.wavTracks, "Incomplete MPC placement");
  assert.equal(m.stems, m.midiParts + m.wavTracks, "Missing LMMS tracks");
  assert.equal(m.sourceTracksChecked, m.wavTracks, "Missing sample input checks");
  assert.ok(m.peakDifference <= Math.max(4, m.stems), "Above-tolerance sample difference");
  assert.ok(m.frames >= m.wavFrames && m.frames >= 16 * 48000, "Short render");
  distinct([r.manual.piano.before, r.manual.piano.after], "Piano roll unchanged");
  distinct([r.manual.before, r.manual.after, r.manual.imported], "Repeated manual proof");
  distinct(
    r.receipts.map((a) => a.actionId),
    "Repeated action",
  );
  return r;
}
export function validateSet(input, source, testHash, now = Date.now()) {
  const d = failures.parse(input.drills);
  assert.equal(d.sourceSha256, source);
  assert.equal(d.testSha256, testHash);
  dated(d.at, now);
  distinct(d.passed, "Missing drill");
  const runs = modes.map((m) => validateRun(input[m], m, source, now));
  distinct(
    runs.map((r) => r.session),
    "Reused session",
  );
  distinct(
    runs.flatMap((r) => r.receipts.map((a) => a.actionId)),
    "Reused action",
  );
  distinct(
    runs.flatMap((r) => [r.manual.before, r.manual.after, r.manual.imported]),
    "Reused screenshot",
  );
  distinct(
    runs.map((r) => r.measures.originalsDigest),
    "Reused originals",
  );
  distinct(
    runs.slice(0, 2).map((r) => r.receipts[0].modelDigest),
    "Same model profile",
  );
  distinct(
    runs.map((r) => r.manual.mpc.placementDigest),
    "Reused MPC placement evidence",
  );
  const dmgSha256 = runs[0].dmgSha256;
  for (const r of runs) assert.equal(r.dmgSha256, dmgSha256, "Multiple DMG builds");
  const prerequisites = criteria.map((name) => criterion(input[name], name, source, dmgSha256, now));
  for (const receipt of [...runs, ...prerequisites])
    assert.equal(receipt.runtimeSha256, runs[0].runtimeSha256, "Mixed candidate runtimes");
  return {
    dmgSha256,
    evidenceSha256: sha(JSON.stringify({ drills: d, runs, prerequisites })),
    last: Math.max(...[d, ...runs, ...prerequisites].map((x) => Date.parse(x.at))),
  };
}
export function verifyReview(set, raw, ledger, now = Date.now()) {
  const a = approval.parse(raw);
  assert.equal(a.evidenceSha256, set.evidenceSha256, "Review is for different evidence");
  assert.equal(a.dmgSha256, set.dmgSha256);
  dated(a.at, now);
  assert.ok(Date.parse(a.at) >= set.last, "Review predates the evidence");
  assert.ok(ledger.includes(reviewLine(a)), "Dated owner review missing from docs/qualification.md");
}
const reviewLine = (a) =>
  "Phase 9 owner review on " +
  a.at.slice(0, 10) +
  " confirmed the three live runs and six drills for evidence `" +
  a.evidenceSha256 +
  "` and DMG `" +
  a.dmgSha256 +
  "`.";
export async function save(name, value) {
  await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, name + ".json"), JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
}
export const drillHash = async () => sha(await readFile("tests/phase9-drills.test.mjs"));
async function gate() {
  await checkSchemas();
  const read = async (name) => JSON.parse(await readFile(join(evidence, name + ".json"), "utf8"));
  const records = {},
    missing = [];
  for (const name of ["drills", ...modes, ...criteria]) {
    try {
      records[name] = await read(name);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      missing.push(name);
    }
  }
  if (missing.length) throw Error("Missing qualification records for " + missing.join(", "));
  const set = validateSet(records, await fingerprint(), await drillHash());
  if (process.argv[2] === "--review") {
    assert.ok(process.stdin.isTTY && process.argv[3], "Pass the reviewed DMG in an interactive terminal");
    assert.equal(sha(await readFile(process.argv[3])), set.dmgSha256);
    console.table(criteria.map((name) => records[name]));
    console.table(modes.map((m) => ({ mode: m, session: records[m].session, ...records[m].measures })));
    const term = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = await term.question(
        "After checking the qualification receipts and comparing all nine screenshots, private receipts, device, clients and playback with the records, type REVIEWED to confirm. ",
      );
      assert.equal(answer, "REVIEWED");
    } finally {
      term.close();
    }
    const a = {
      kind: "owner-review",
      evidenceSha256: set.evidenceSha256,
      dmgSha256: set.dmgSha256,
      at: new Date().toISOString(),
    };
    await save("review", a);
    console.log("Add this dated line to docs/qualification.md and run the gate again.\n" + reviewLine(a));
    return;
  }
  verifyReview(set, await read("review"), await readFile("docs/qualification.md", "utf8"));
  console.log("Phase 9 passed for DMG " + set.dmgSha256);
}
if (import.meta.main)
  gate().catch((e) => {
    console.error(
      "Release blocked. " +
        (e instanceof z.ZodError ? e.issues.map((i) => i.path.join(".") + " " + i.code).join(", ") : e.message),
    );
    process.exitCode = 2;
  });
