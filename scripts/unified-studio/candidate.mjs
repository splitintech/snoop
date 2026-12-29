// Local rehearsal only. Never write release evidence or approve an action.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  readFile,
  writeFile,
  mkdtemp,
  lstat,
  readdir,
  mkdir,
  realpath,
  link,
  rm,
  copyFile,
  chmod,
  unlink,
} from "node:fs/promises";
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
const workName = z.string().regex(/^local-[a-zA-Z0-9]{6}$/);
const regular = async (path) => {
  const meta = await lstat(path);
  assert(meta.isFile() && meta.nlink === 1 && (await realpath(path)) === path, "Expected a private regular file");
  return file(path);
};
export async function launchProof(work, manifest, mode, session) {
  z.uuid().parse(session);
  assert(["local", "api", "mcp"].includes(mode));
  const id = session.replaceAll("-", "");
  assert.equal(await realpath(work), work);
  const binding = join(work, "binding.json"),
    started = join(work, "started.json");
  const bound = await read(binding);
  for (const field of ["id", "mode", "session", "candidate", "runtimeSha", "bridge", "inventory", "source", "image"])
    assert.equal(
      bound[field],
      {
        id,
        mode,
        session,
        candidate: manifest.candidate,
        runtimeSha: manifest.runtimeSha,
        bridge: manifest.bridge,
        inventory: manifest.inventory,
        source: manifest.source,
        image: manifest.image,
      }[field],
      "Launch differs: " + field,
    );
  assert.deepEqual(await read(join(work, "session.json")), { mode, id, unified: session });
  const names = await readdir(work);
  for (const forbidden of ["failed.json", "client.json", ".run-key"])
    assert(!names.includes(forbidden), "Incomplete or failed launch");
  const start = await read(started);
  const stamp = { session, mode, candidate: manifest.candidate };
  assert.deepEqual(start, { id, ...stamp, boot: z.uuid().parse(start.boot) });
  assert.equal(await regular(join(work, "state/Bridge/libsnoopbridge.so")), manifest.bridge, "Bridge changed");
  const state = await lstat(join(work, "state/host.sqlite"));
  assert(state.isFile() && state.size > 0, "No persistent session state");
  const records = {},
    boots = new Set(),
    events = [];
  for (const name of names.filter((n) => /^(boot|studio|closed)-.*\.json$/.test(n)).sort()) {
    const path = join(work, name);
    records[name] = await regular(path);
    const event = await read(path);
    for (const field of Object.keys(stamp)) assert.equal(event[field], stamp[field], "Wrong desktop session");
    z.uuid().parse(event.boot);
    if (name.startsWith("boot-")) {
      assert.equal(event.id, id);
      assert(!boots.has(event.boot));
      boots.add(event.boot);
    } else if (name.startsWith("studio-")) events.push(event);
    else assert.equal(name, "closed-" + event.boot + ".json");
  }
  assert(boots.has(start.boot) && boots.size >= 2, "Resume requires another desktop launch");
  for (const boot of boots) assert(records["closed-" + boot + ".json"], "Unclean desktop shutdown");
  for (const e of events) assert(boots.has(e.boot));
  for (const action of ["settings", "auto", "create", "attach", "arm", "publishTake", "resume", "collectReturns"])
    assert(
      events.some((e) => e.action === action && (action !== "arm" || e.armed)),
      "Missing desktop action: " + action,
    );
  const fresh = events.find((e) => e.action === "create");
  assert(
    events.some(
      (e) =>
        e.action === "auto" &&
        e.boot === fresh.boot &&
        e.subject === fresh.subject &&
        e.stage === "Waiting for apps" &&
        !e.armed,
    ),
    "Automatic New must wait for a prerequisite",
  );
  assert(
    events.filter((e) => e.action === "retry" && e.boot === fresh.boot && e.subject === fresh.subject).length >= 2,
    "Retry the same production twice",
  );
  assert(events.filter((e) => e.action === "arm").length === 1, "Arm exactly once");
  for (const action of ["create", "attach", "arm", "publishTake", "collectReturns"])
    assert(
      events.filter((e) => e.action === action).every((e) => e.subject === fresh.subject),
      "Mixed productions",
    );
  assert(
    fresh.subject &&
      events.some((e) => e.action === "resume" && e.boot !== fresh.boot && e.subject === fresh.subject && !e.armed),
    "Resume must reopen this production disarmed",
  );
  return {
    ...stamp,
    folder: workName.parse(basename(work)),
    started: await regular(started),
    binding: await regular(binding),
    records,
  };
}
export async function verifyLaunch(root, manifest, raw) {
  const r = attempt.parse(raw);
  const path = join(root, "launch-" + r.session + ".json");
  const launch = await regular(path),
    record = await read(path);
  const proof = await launchProof(join(root, workName.parse(record.folder)), manifest, r.mode, r.session);
  assert.deepEqual(record, proof, "Launch record changed");
  for (const step of r.steps) {
    const path = join(root, "objects", step.receipt);
    assert.equal(await regular(path), step.receipt);
    const body = await read(path);
    for (const [field, expected] of Object.entries({
      session: r.session,
      candidate: r.candidate,
      mode: r.mode,
      step: step.step,
      launch,
    }))
      assert.equal(body[field], expected, "Mismatched step receipt: " + field);
    const artifact = hash.parse(body.artifact);
    assert.equal(await regular(join(root, "objects", artifact)), artifact);
    assert(
      Object.entries(proof.records).some(([name, digest]) => name.startsWith("studio-") && body.event === digest),
      "Missing desktop event",
    );
  }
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
    for (const key of Object.keys(frozen)) assert.deepEqual(manifest[key], frozen[key]);
    assert.equal(manifest.publicRelease, false);
    hash.parse(manifest.runtimeSha);
    const runs = await Promise.all(
      ["local", "api", "mcp"].map(async (m) => {
        const item = await read(join(root, m + ".json"));
        assert.equal(m, item.mode);
        await verifyLaunch(root, manifest, item);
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
    const excluded = [];
    for (const r of runs) for (const m of r.comparisons) await verifyComparison(root, m);
    const inventory = await read(inv);
    for (const item of inventory.cases) {
      const record = await read(join(root, item.evidence));
      assert.equal(record.case_id, item.id);
      assert.equal(record.candidate, frozen.candidate);
      if (item.id === "24.7" && item.required === "optional-din" && record.status === "Blocked") {
        assert(record.observed_result && record.timestamp && record.reviewer, "Document why DIN is blocked");
        excluded.push("DIN · blocked, still required for public release");
        continue;
      }
      assert.equal(record.status, "Live passed");
      if (item.id.includes("-")) {
        const [mode, step] = item.id.split("-");
        const run = runs.find((r) => r.mode === mode);
        assert.equal(record.session, run.session);
        assert.equal(record.proof, run.steps.find((s) => s.step === step).receipt);
      }
      assert(record.reviewer && record.observed_result && record.timestamp);
      const proof = hash.parse(record.proof);
      assert.equal(await file(join(root, "objects", proof)), proof);
    }
    const decisionPath = join(root, "owner.json");
    if ((await readdir(root)).includes("owner.json")) {
      await regular(decisionPath);
      const decision = z
        .strictObject({
          candidate: z.literal(frozen.candidate),
          reviewer: z.string().trim().min(1),
          at: z.iso.datetime(),
          decision: z.enum(["approved", "rejected", "pending"]),
          sessions: z.array(z.uuid()).length(3),
          notes: z.string().trim().min(1),
        })
        .parse(await read(decisionPath));
      assert.deepEqual(decision.sessions.sort(), runs.map((x) => x.session).sort());
      result.owner = decision.decision;
    }
    console.log(
      JSON.stringify({ ...result, excluded, qualified: result.owner === "approved" && excluded.length === 0 }),
    );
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
    const session = randomUUID(),
      id = session.replaceAll("-", "");
    await fresh(join(work, "session.json"), { mode, id, unified: session });
    await fresh(join(work, "binding.json"), { id, ...frozen, session, mode, runtimeSha });
    const plugin = join(work, "state/Bridge");
    await mkdir(plugin, { recursive: true, mode: 0o700 });
    const copy = join(plugin, "libsnoopbridge.so");
    await copyFile(bridge, copy);
    await chmod(copy, 0o500);
    assert.equal(await regular(copy), frozen.bridge);
    const key = join(work, ".run-key");
    console.log("Private run folder", work, "session", session);
    await writeFile(key, randomBytes(32), { flag: "wx", mode: 0o600 });
    try {
      for (const phase of [
        "Setup · enable automatic New for all three apps, then quit",
        "A–F · create and record",
        "G–I · skip automatic New, resume and verify",
      ]) {
        console.log(phase);
        execFileSync(
          "/usr/bin/open",
          ["-n", "-W", "--env", "SNOOP_QUALIFICATION_DIR=" + work, app, "--args", "--qualify"],
          { stdio: "inherit" },
        );
        const started = await read(join(work, "started.json"));
        assert.equal(started.id, id);
        assert.equal(started.mode, mode);
        assert(!(await readdir(work)).some((name) => ["client.json", "failed.json"].includes(name)));
        assert.equal(await regular(copy), frozen.bridge);
        assert.deepEqual(await identity(image, bridge), frozen);
      }
    } finally {
      await unlink(key);
    }
    const proof = await launchProof(work, previous, mode, session);
    await fresh(join(root, "launch-" + session + ".json"), proof);
    console.log("App closed. Inspect the private receipts. No pass has been recorded.");
  } finally {
    await detach(mount);
  }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main();
