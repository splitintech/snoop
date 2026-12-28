// Local rehearsal only. Never write release evidence or approve an action.
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, writeFile, mkdtemp, lstat, readdir, mkdir, realpath } from "node:fs/promises";
import assert from "node:assert/strict";
import { join, resolve, dirname } from "node:path";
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
    } catch {
      versions[app] = "unverified";
    }
  }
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
        const item = await read(join(root, m + ".json"));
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
    const inventory = await read(inv);
    for (const item of inventory.cases.filter((c) => !c.id.includes("-"))) {
      const record = await read(join(root, item.evidence));
      assert.equal(record.case_id, item.id);
      assert.equal(record.candidate, frozen.candidate);
      assert.equal(record.status, "Live passed");
      assert(record.reviewer && record.observed_result && record.timestamp);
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
    await fresh(join(work, "binding.json"), { id, ...frozen, mode });
    console.log("Private run folder", work);
    execFileSync(
      "/usr/bin/open",
      ["-n", "-W", "--env", "SNOOP_QUALIFICATION_DIR=" + work, app, "--args", "--qualify"],
      { stdio: "inherit" },
    );
    assert.equal((await read(join(work, "started.json"))).id, id);
    assert(!(await readdir(work)).includes("client.json"));
    assert.deepEqual(await identity(image, bridge), frozen);
    console.log("App closed. Inspect the private receipts. No pass has been recorded.");
  } finally {
    await detach(mount);
  }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main();
