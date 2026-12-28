// Local rehearsal only. Never write release evidence or approve an action.
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, writeFile, mkdtemp, lstat, readdir, mkdir, realpath, link, rm, copyFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { join, resolve, dirname, basename } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { fingerprint } from "../phase9/source.mjs";
import { detach, verifyOfflineBundle } from "../phase9/image.mjs";
import { validateRun } from "../phase9/gate.mjs";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const file = async (path) => sha(await readFile(path));
const read = async (path) => JSON.parse(await readFile(path, "utf8"));
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const inv = new URL("inventory.json", import.meta.url);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const measure = z.object({
  id: z.uuid(),
  mix: hash,
  stems: z.array(hash).min(1),
  residualDb: z.number().max(-60),
  peakDifference: z.int().min(0).max(4),
  frames: z.int().positive(),
  rate: z.literal(48000),
  aligned: z.literal(true),
  retries: z.literal(0),
  silent: z.literal(0),
  gaps: z.literal(0),
  clipped: z.literal(0),
});
const attempt = z.object({
  kind: z.literal("local-unified"),
  mode: z.enum(["local", "api", "mcp"]),
  candidate: hash,
  session: z.uuid(),
  launch: z.string().regex(/^[a-f0-9]{32}$/),
  inventory: hash,
  steps: z
    .array(
      z.object({
        step: z.enum([..."ABCDEFGHI"]),
        session: z.uuid(),
        live: z.literal(true),
        receipt: hash,
        reviewed: z.literal(true),
      }),
    )
    .length(9),
  screenshots: z.array(hash).min(3),
  comparisons: z.array(measure).length(10),
});
export function validateLocal(input, identity) {
  const runs = z.array(attempt).length(3).parse(input);
  assert.equal(new Set(runs.map((x) => x.mode)).size, 3);
  assert.equal(new Set(runs.map((x) => x.session)).size, 3);
  assert.equal(new Set(runs.map((x) => x.launch)).size, 3, "Each mode needs an independent desktop launch");
  const ids = new Set(),
    evidence = new Set();
  for (const r of runs) {
    assert.equal(r.candidate, identity.candidate);
    assert.equal(r.inventory, identity.inventory);
    assert.equal(r.steps.map((x) => x.step).join(""), "ABCDEFGHI");
    for (const s of r.steps) assert.equal(s.session, r.session);
    for (const digest of [...r.steps.map((x) => x.receipt), ...r.screenshots]) {
      assert(!evidence.has(digest), "Repeated evidence");
      evidence.add(digest);
    }
    for (const m of r.comparisons) {
      assert(!ids.has(m.id), "Repeated comparison");
      ids.add(m.id);
    }
    assert.throws(() => validateRun(r, r.mode, identity.source));
  }
  return {
    kind: "local-unified-review",
    candidate: identity.candidate,
    comparisons: ids.size,
    worstResidual: Math.max(...runs.flatMap((x) => x.comparisons.map((m) => m.residualDb))),
    owner: "pending",
    publicRelease: false,
  };
}
// Re-measure retained PCM. A self-reported residual and a matching
// object hash alone cannot show that the reference equals the stem sum.
export async function verifyComparison(root, raw) {
  const m = measure.parse(raw);
  const { strictCheck } = await import("../../packages/host/dist/studio/returns.js");
  const { decodeAudio } = await import("@snoop/song");
  const work = await mkdtemp(join(root, "check-"));
  try {
    const paths = [];
    for (const digest of [m.mix, ...m.stems]) {
      const p = join(root, "objects", digest);
      const dst = join(work, paths.length + ".wav");
      assert((await lstat(p)).isFile());
      await link(p, dst);
      assert.equal(await file(dst), digest);
      const { info, frames, pcm } = await decodeAudio(dst);
      assert.equal(info.sampleRate, m.rate);
      assert.equal(info.channels, 2);
      assert.equal(frames, m.frames);
      for (let i = 0; i < pcm.length; i += 2) {
        const x = pcm.readInt16LE(i);
        if (x === -32768 || x === 32767) throw Error("Clipped source");
      }
      paths.push(dst);
    }
    const result = await strictCheck(paths[0], paths.slice(1));
    assert.equal(result.diagnostic.peak, m.peakDifference);
    assert.ok(Math.abs(result.residualDb - m.residualDb) < 1e-6, "Measured residual changed");
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
export async function verifyLaunch(root, raw, frozen, runtimeSha) {
  const item = attempt.parse(raw);
  const index = await read(join(root, "launch-" + item.launch + ".json"));
  assert.match(index.directory, /^local-[\w-]+$/);
  const work = join(root, index.directory);
  assert.equal(await realpath(work), work);
  const expected = { id: item.launch, mode: item.mode, candidate: frozen.candidate, runtimeSha };
  assert.deepEqual(await read(join(work, "started.json")), expected);
  const binding = await read(join(work, "binding.json"));
  for (const [key, value] of Object.entries({ ...frozen, ...expected, kind: "unified-desktop" }))
    assert.deepEqual(binding[key], value, "Desktop binding changed: " + key);
  assert.deepEqual(index.closed, expected);
  const entries = await readdir(work);
  assert(!entries.includes("client.json") && !entries.includes("failed.json"), "Incomplete desktop close");
  const ready = await read(join(work, "ready-" + item.session + ".json"));
  for (const [key, value] of Object.entries(expected)) assert.equal(ready[key], value);
  assert.equal(ready.production, item.session);
  assert.deepEqual(Object.keys(ready.projects).sort(), ["garageband", "lmms", "mpc"]);
  const { readRevision, Slug } = await import("@snoop/song");
  const revision = await readRevision(join(work, "songs"), Slug.parse(ready.song), z.int().positive().parse(ready.revision));
  const rel = "session/link.json", path = join(revision.dir, rel);
  assert.equal(await realpath(path), path);
  assert.equal(await file(path), ready.binding);
  assert.equal(revision.manifest.files.find((f) => f.path === rel)?.sha256, ready.binding);
  const link = await read(path);
  assert.equal(link.version, 2);
  assert.equal(link.id, item.session);
  assert.deepEqual(Object.fromEntries(Object.entries(link.peers).map(([peer, ref]) => [peer, ref.identity])), ready.projects);
  for (const step of item.steps) {
    const receiptPath = join(root, "objects", step.receipt);
    assert.equal(await file(receiptPath), step.receipt, "Step receipt content changed");
    const proof = await read(receiptPath);
    for (const [key, value] of Object.entries({ launch: item.launch, mode: item.mode, session: item.session,
      candidate: item.candidate, step: step.step })) assert.equal(proof[key], value, "Wrong step receipt: " + key);
    assert(Array.isArray(proof.artifacts) && proof.artifacts.length > 0, "Attach the observed step evidence");
    for (const artifact of proof.artifacts) {
      hash.parse(artifact);
      assert.equal(await file(join(root, "objects", artifact)), artifact);
    }
  }
}
async function identity(image, bridge) {
  const meta = await read(join(dirname(image), "candidate.json"));
  const head = run("git", "rev-parse", "HEAD"),
    source = await fingerprint();
  assert.equal(run("git", "status", "--porcelain"), "", "Use a clean commit.");
  assert.equal(meta.kind, "rehearsal");
  assert.equal(meta.head, head);
  assert.equal(meta.sourceSha256, source);
  assert.equal(meta.sha256, await file(image));
  assert.equal(process.arch, "arm64");
  assert.equal(process.platform, "darwin");
  const os = run("sw_vers", "-productVersion");
  assert(parseInt(os) >= 27);
  assert.equal(process.version.slice(1), (await readFile(".nvmrc", "utf8")).trim());
  const versions = {};
  for (const app of ["GarageBand", "LMMS", "MPC", "MPC Beats", "inMusic Software Center"]) {
    try {
      versions[app] = run(
        "/usr/bin/plutil",
        "-extract",
        "CFBundleShortVersionString",
        "raw",
        "-o",
        "-",
        "/Applications/" + app + ".app/Contents/Info.plist",
      );
      if (!versions[app] && app === "LMMS") {
        versions[app] = execFileSync("/usr/bin/strings", ["/Applications/LMMS.app/Contents/MacOS/lmms"], {
          encoding: "utf8",
          maxBuffer: 16 * 1024 * 1024,
        })
          .split("\n")
          .find((s) => s === "1.3.0-alpha.2");
      }
      versions[app] ||= "unverified";
    } catch {
      versions[app] = "unverified";
    }
  }
  const verifiedPlan = await file(new URL("../../docs/unified-studio-phases-21-30.md", import.meta.url));
  assert.equal((await read(inv)).planSha256, verifiedPlan, "Candidate inventory refers to a different roadmap");
  const input = {
    versions,
    head,
    source,
    os,
    arch: process.arch,
    build: run("sw_vers", "-buildVersion"),
    node: process.version,
    inventory: await file(inv),
    image: meta.sha256,
    bridge: await file(bridge),
    locks: await Promise.all(
      ["package-lock.json", "apps/desktop/src-tauri/Cargo.lock", "scripts/inspector/package-lock.json"].map(file),
    ),
  };
  return { ...input, candidate: sha(JSON.stringify(input)) };
}
async function main() {
  const [, , action, imagePath, plugin, folder, mode] = process.argv;
  assert(
    ["inspect", "live", "audit"].includes(action) && folder,
    "Use inspect|live|audit DMG BRIDGE PRIVATE-FOLDER [local|api|mcp]",
  );
  const image = await realpath(imagePath),
    bridge = await realpath(plugin),
    root = await realpath(folder);
  const stat = await lstat(root);
  assert(
    stat.isDirectory() &&
      stat.uid === process.getuid() &&
      !(stat.mode & 0o077) &&
      !root.startsWith(await realpath(".")),
    "Use a private folder outside the repository.",
  );
  const frozen = await identity(image, bridge);
  const fresh = (path, data) => writeFile(path, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  const location = join(root, "identity.json");
  if (action === "audit") {
    const manifest = await read(location);
    assert.equal(manifest.candidate, frozen.candidate);
    const runs = await Promise.all(
      ["local", "api", "mcp"].map(async (m) => {
        const item = attempt.parse(await read(join(root, m + ".json")));
        await verifyLaunch(root, item, frozen, manifest.runtimeSha);
        assert.equal(m, item.mode);
        for (const digest of [
          ...item.steps.map((s) => s.receipt),
          ...item.screenshots,
          ...item.comparisons.flatMap((c) => [c.mix, ...c.stems]),
        ]) {
          hash.parse(digest);
          assert.equal(await file(join(root, "objects", digest)), digest, "Missing or altered private evidence");
        }
        return item;
      }),
    );
    const result = validateLocal(runs, frozen);
    for (const r of runs) for (const m of r.comparisons) await verifyComparison(root, m);
    const inventory = await read(inv);
    const cases = [...inventory.cases, ...inventory.extras.filter((item) => item.feature === "live LMMS")];
    assert.equal(new Set(cases.map((item) => item.id)).size, cases.length);
    for (const item of cases) {
      const record = await read(join(root, item.evidence));
      assert.equal(record.case_id, item.id);
      assert.equal(record.candidate, frozen.candidate);
      assert.equal(record.status, "Live passed");
      if (/^(?:local|api|mcp)-[A-I]$/.test(item.id)) {
        const [mode, step] = item.id.split("-");
        const run = runs.find((r) => r.mode === mode);
        assert.equal(record.session, run.session);
        assert.equal(record.proof, run.steps.find((s) => s.step === step).receipt);
      } else {
        const document = await read(join(root, "objects", hash.parse(record.proof)));
        assert.equal(document.case_id, item.id);
        assert.equal(document.candidate, frozen.candidate);
        assert(Array.isArray(document.artifacts) && document.artifacts.length > 0, "Attach observed case evidence");
        for (const artifact of document.artifacts) assert.equal(await file(join(root, "objects", hash.parse(artifact))), artifact);
      }
      assert(record.reviewer && record.observed_result && Number.isFinite(Date.parse(record.timestamp)));
      const proof = hash.parse(record.proof);
      assert.equal(await file(join(root, "objects", proof)), proof);
    }
    console.log(JSON.stringify(result));
    return;
  }
  const work = await mkdtemp(join(root, "local-")),
    mount = join(work, "volume");
  await mkdir(mount, { mode: 0o700 });
  const app = join(mount, "Snoop.app"),
    runtime = join(app, "Contents/Resources/runtime");
  run("/usr/bin/hdiutil", "attach", "-nobrowse", "-readonly", "-mountpoint", mount, image);
  try {
    run("/usr/bin/codesign", "--verify", "--deep", "--strict", app);
    await verifyOfflineBundle(app);
    const runtimeFile = join(runtime, "runtime.json");
    assert.equal((await read(runtimeFile)).sourceSha256, frozen.source);
    const entry = await readFile(join(runtime, "sidecar.mjs"), "utf8");
    assert(
      entry.includes("await createHost(") && !/(?:studioAdapter|fixture|fakeProvider|ports\s*:)/i.test(entry),
      "Qualification sidecar must load real providers",
    );
    const runtimeSha = await file(runtimeFile);
    if (action === "inspect") {
      await fresh(location, {
        ...frozen,
        runtimeSha,
        kind: "local-only",
        at: new Date().toISOString(),
        owner: "pending",
        publicRelease: false,
      });
      await fresh(join(root, "plan.json"), await read(inv));
      console.log("Local image verified. Live checks and owner review pending.");
      return;
    }
    const previous = await read(location);
    assert.equal(previous.candidate, frozen.candidate);
    assert.equal(previous.runtimeSha, runtimeSha);
    assert(["local", "api", "mcp"].includes(mode));
    assert.equal(
      process.env.SNOOP_LOCAL_AUTHORIZATION,
      mode + "-" + frozen.candidate,
      "Confirm the exact mode and candidate before opening the app.",
    );
    const id = randomBytes(16).toString("hex");
    await fresh(join(work, "session.json"), { mode, id });
    await fresh(join(work, "binding.json"), { kind: "unified-desktop", id, ...frozen, runtimeSha, mode });
    const bridgeDir = join(work, "state", "Bridge");
    await mkdir(bridgeDir, { recursive: true, mode: 0o700 });
    const stagedBridge = join(bridgeDir, "libsnoopbridge.so");
    await copyFile(bridge, stagedBridge);
    assert.equal(await file(stagedBridge), frozen.bridge);
    console.log("Private run folder", work);
    execFileSync(
      "/usr/bin/open",
      ["-n", "-W", "--env", "SNOOP_QUALIFICATION_DIR=" + work, app, "--args", "--qualify"],
      { stdio: "inherit" },
    );
    const started = await read(join(work, "started.json"));
    assert.deepEqual(started, { id, mode, candidate: frozen.candidate, runtimeSha });
    assert(!(await readdir(work)).includes("client.json"));
    assert.deepEqual(await identity(image, bridge), frozen);
    await fresh(join(root, "launch-" + id + ".json"), { directory: basename(work), closed: started });
    console.log("App closed. Inspect the private receipts. No pass has been recorded.");
  } finally {
    await detach(mount);
  }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main();
