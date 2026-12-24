import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm, readdir, writeFile, readFile, chmod, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { operations, modes, session } from "../apps/desktop/qualification.mjs";
import { checkTake, seed, verifier } from "../scripts/phase9/artifacts.mjs";
import { criteria, command } from "../scripts/phase9/criteria.mjs";
import { drills, sha, validateSet, verifyReview } from "../scripts/phase9/gate.mjs";

const source = sha("source"),
  testHash = sha("drill suite"),
  dmg = sha("image");
const start = Date.UTC(2026, 0, 1);
const at = (n) => new Date(start + n * 1000).toISOString();
// Entirely in memory. These generated objects never enter the repository's evidence directory.
function sample() {
  const data = {
    drills: {
      kind: "drills",
      native: true,
      sourceSha256: source,
      testSha256: testHash,
      at: at(0),
      passed: [...drills],
    },
  };
  for (const check of criteria)
    data[check] = {
      kind: "qualification",
      check,
      passed: true,
      sourceSha256: source,
      dmgSha256: dmg,
      runtimeSha256: sha("runtime"),
      at: at(2),
      outputSha256: sha(check),
      ...(check === "reliability"
        ? {
            sessions: [0, 1, 2].map((n) => ({
              lmms: "1.3.0-alpha.2",
              comparisons: 10,
              worstDb: -66,
              peak: 3,
              reportSha256: sha("native" + n),
            })),
          }
        : {}),
    };
  for (const mode of modes) {
    const id = sha(mode).slice(0, 32);
    data[mode] = {
      kind: "live",
      mode,
      session: id,
      sourceSha256: source,
      dmgSha256: dmg,
      runtimeSha256: sha("runtime"),
      startedAt: at(1),
      at: at(110),
      portDigest: sha("port"),
      deviceBacked: true,
      claudeCode: mode === "mcp" ? "1.2.3" : null,
      receipts: operations.map((operation, i) => ({
        session: id,
        operation,
        actionId: sha(mode + i),
        inputDigest: sha("input" + i),
        origin: mode,
        controller: { local: "apple-on-device", api: "gemini", mcp: "claude-code" }[mode],
        modelDigest: mode === "mcp" ? null : sha(mode),
        waiting: i < 3,
        approved: i < 3,
        state: "succeeded",
        createdAt: start + (2 + i * 20) * 1000,
        completedAt: start + (18 + i * 20) * 1000,
      })),
      manual: {
        piano: { before: sha("pitch" + mode), after: sha("move" + mode), changedNotes: 1 },
        mpc: {
          measured: true,
          stopped: true,
          version: "3.7",
          edition: "beats",
          tracks: 2,
          placementDigest: sha("arrangement" + mode),
          audible: true,
        },
        before: sha("before" + mode),
        after: sha("after" + mode),
        imported: sha("import" + mode),
        confirmed: true,
      },
      measures: {
        bars: 8,
        midiNotes: 16,
        midiParts: 1,
        projectDigest: sha("a"),
        wavTracks: 1,
        wavFrames: 768000,
        projectSha256: sha("b"),
        stems: 2,
        frames: 768000,
        sourceTracksChecked: 1,
        sourceGaps: 0,
        peakDifference: 3,
        residualDb: -65,
        bundleDigest: sha("c"),
        originalFiles: 30,
        originalsDigest: sha("files" + mode),
      },
    };
  }
  return data;
}
const validate = (x) => validateSet(x, source, testHash, start + 120000);
test("the release gate binds owner review to the exact three runs, dated ledger and candidate image", () => {
  const data = sample(),
    set = validate(data);
  const a = { kind: "owner-review", at: at(112), dmgSha256: dmg, evidenceSha256: set.evidenceSha256 };
  const line = `Phase 9 owner review on 2026-01-01 confirmed the three live runs and six drills for evidence \`${set.evidenceSha256}\` and DMG \`${dmg}\`.`;
  verifyReview(set, a, line, start + 120000);
  assert.throws(() => verifyReview(set, a, ""));
  assert.throws(() => verifyReview(set, { ...a, at: at(109) }, line));
  data.api.measures.midiNotes++;
  assert.throws(() => verifyReview(validate(data), a, line));
});
test("gate refuses absent, stale, repeated, out-of-order and simulated evidence", () => {
  for (const mutate of [
    ...criteria.map((name) => (x) => delete x[name]),
    (x) => x.reliability.sessions.pop(),
    (x) => delete x.local.runtimeSha256,
    (x) => (x.sic.runtimeSha256 = sha("other")),
    (x) => (x.reliability.sessions[0].worstDb = -59),
    (x) => (x.reliability.sessions[0].comparisons = 9),
    (x) => (x.reliability.sessions[0].peak = 5),
    (x) => (x.reliability.sessions[0] = x.reliability.sessions[2]),
    (x) => (x.sic.sourceSha256 = sha("stale")),
    (x) => (x.inspector.dmgSha256 = sha("other")),
    (x) => (x["ace-step"].passed = false),
    (x) => (x["lyria-4"].check = "ace-step"),
    (x) => (x.inmusic.at = at(121)),
    (x) => (x.local.receipts[0].controller = "gemini"),
    (x) => delete x.local,
    (x) => (x.drills.native = false),
    (x) => x.drills.passed.pop(),
    (x) => (x.drills.passed[0] = x.drills.passed[1]),
    (x) => (x.drills.testSha256 = sha("old")),
    (x) => (x.api.kind = "rehearsal"),
    (x) => (x.local.mode = "mcp"),
    (x) => (x.local.sourceSha256 = sha("old")),
    (x) => (x.api.dmgSha256 = sha("old")),
    (x) => (x.api.session = x.mcp.session),
    (x) => (x.mcp.claudeCode = null),
    (x) => (x.api.at = at(125)),
    (x) => x.api.receipts.reverse(),
    (x) => (x.api.manual.mpc.tracks = 1),
    (x) => (x.api.manual.mpc.measured = false),
    (x) => (x.api.manual.mpc.stopped = false),
    (x) => (x.mcp.manual.piano.before = x.mcp.manual.piano.after),
    (x) => (x.local.manual.piano.changedNotes = 2),
    (x) => (x.api.manual.mpc.edition = "desktop"),
    (x) => (x.api.receipts[2].createdAt = start),
    (x) => (x.local.receipts[0].completedAt -= 500),
    (x) => (x.api.receipts[0].origin = "local"),
    (x) => (x.api.receipts[0].modelDigest = null),
    (x) => (x.api.receipts[0].approved = false),
    (x) => (x.mcp.receipts[1].state = "unknown_outcome"),
    (x) => (x.local.receipts[2].actionId = x.api.receipts[0].actionId),
    (x) => (x.api.manual.confirmed = false),
    (x) => (x.mcp.deviceBacked = false),
    (x) => (x.mcp.manual.after = x.local.manual.before),
    (x) => (x.api.manual.after = x.api.manual.before),
    (x) => (x.local.measures.bars = 7),
    (x) => (x.api.measures.residualDb = -59.999),
    (x) => (x.api.measures.residualDb = null),
    (x) => (x.api.measures.sourceTracksChecked = 2),
    (x) => (x.api.measures.sourceGaps = 1),
    (x) => (x.api.measures.peakDifference = 12),
    (x) => (x.local.measures.frames = 400),
    (x) => (x.local.measures.stems = 1),
    (x) => (x.local.measures.originalsDigest = x.api.measures.originalsDigest),
    (x) => (x.local.receipts[0].token = "unexpected secret"),
  ]) {
    const data = sample();
    mutate(data);
    assert.throws(() => validate(data), undefined, String(mutate));
  }
});
test("eight performed bars require a complete, ordered take from the requested port", () => {
  const raw = {
    bpm: 120,
    port: "mpk",
    overflow: false,
    disconnected: false,
    durationSeconds: 16,
    events: Array.from({ length: 8 }, (_, i) => ({ seconds: i * 2, bytes: [144, 60, 100] })),
  };
  assert.equal(checkTake(raw, "mpk"), 8);
  for (const change of [
    { disconnected: true },
    { overflow: true },
    { durationSeconds: 17 },
    { port: "daw" },
    { events: raw.events.slice(0, -1) },
    { events: [...raw.events].reverse() },
    { events: raw.events.map((e) => ({ ...e, bytes: [144, 60, 0] })) },
  ])
    assert.throws(() => checkTake({ ...raw, ...change }, "mpk"));
});
async function temp(t) {
  const root = await mkdtemp(join(tmpdir(), "snoop-gate-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
test("no transfer or original verification can bypass capture", async (t) => {
  const root = await temp(t);
  await seed(root, "proof");
  const v = await verifier(root, "proof", "mpk");
  await assert.rejects(v.finish());
  await assert.rejects(v.advance(operations[1], "missing"), /order/);
});
test("a private journal requires matching owner approval, records each result once and expires its scoped credential", async (t) => {
  const root = await temp(t);
  const id = "f".repeat(32),
    token = sha("scope"),
    ownerToken = sha("owner");
  await writeFile(join(root, "session.json"), JSON.stringify({ id, mode: "mcp" }));
  await chmod(root, 0o755);
  await assert.rejects(session(root), /private directory/);
  await chmod(root, 0o700);
  const s = await session(root);
  const key = sha("record");
  const pending = { id: key, operation: operations[0], state: "awaiting_approval", inputDigest: sha("input") };
  let reads = 0;
  await s.start(
    {
      dispatcher: {
        status: async () => {
          reads++;
          return { state: "succeeded", createdAt: start, updatedAt: start + 20000 };
        },
        preview: async () => ({ input: { params: { revision: 1 } } }),
      },
    },
    { mcpToken: token, ownerToken, port: 3001 },
  );
  t.after(() => s.close());
  const scope = join(root, "client.json");
  assert.equal((await stat(scope)).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(await readFile(scope, "utf8")), { port: 3001, token });
  s.observe("mcp", pending);
  s.observe("approved", { ...pending, inputDigest: sha("other") });
  await wait(400);
  const file = key + ".receipt.json";
  assert.ok(!(await readdir(root)).includes(file));
  s.observe("approved", pending);
  for (let i = 0; i < 30 && !(await readdir(root)).includes(file); i++) await wait(100);
  const data = JSON.parse(await readFile(join(root, file), "utf8"));
  assert.equal(data.approved, true);
  assert.equal(data.session, id);
  assert.equal(data.origin, "mcp");
  const previous = reads;
  s.observe("mcp", { ...pending, state: "succeeded" });
  await wait(300);
  assert.equal(reads, previous);
  await s.close();
  await assert.rejects(stat(scope), { code: "ENOENT" });
});

test("required tools cannot be left planned at group, command or Snoop level", async () => {
  const { requiredTools } = await import("../scripts/check-schemas.mjs");
  const { loadContracts } = await import("../scripts/check-parity.mjs");
  const { parityMap } = loadContracts();
  assert.equal(requiredTools(parityMap).size, 349);
  const group = parityMap.tools.find((t) => t.actions);
  group.status = "planned";
  assert.throws(() => requiredTools(parityMap), /Unfinished tool/);
  group.status = "implemented";
  const command = Object.values(group.actions)[0];
  command.status = "planned";
  assert.throws(() => requiredTools(parityMap), /Unfinished command/);
  command.status = "implemented";
  parityMap.snoopTools[0].status = "planned";
  assert.throws(() => requiredTools(parityMap), /Unfinished tool/);
});

test("each release check invokes only the supervised path and binds its results to review", () => {
  assert.throws(() => command("reliability", ["--rounds=1"]));
  assert.throws(() => command("akai", []));
  assert.throws(() => command("unknown", []));
  assert.throws(() => command("inspector", ["--offline"]));
  assert.deepEqual(command("akai", ["--return-port", "physical"]), [
    "scripts/qualify-akai.mjs",
    "--live",
    "--din-usb",
    "--return-port",
    "physical",
  ]);
  const data = sample(),
    before = validate(data);
  data.sic.outputSha256 = sha("new result");
  assert.notEqual(validate(data).evidenceSha256, before.evidenceSha256);
});
