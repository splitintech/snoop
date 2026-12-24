// Release checks must use exactly the mounted, signed artifact. The operator scripts
// come from the fingerprinted checkout; the product and its workers come from the DMG.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { verifyOfflineBundle, detach } from "./image.mjs";
import { validateCandidate } from "../distribution.mjs";

const run = (cmd, args) => execFileSync(cmd, args, { timeout: 120000, encoding: "utf8" }).trim();
const json = async (path) => JSON.parse(await readFile(path, "utf8"));
export async function candidateInfo(file, source, digest) {
  const candidate = await json(join(dirname(file), "candidate.json"));
  assert.equal(candidate.name, basename(file));
  assert.match(candidate.team ?? "", /^[A-Z0-9]{10}$/);
  validateCandidate(candidate, { dmgSha256: digest }, candidate.team, source, digest);
  return candidate;
}
export async function checkMounted(mount, file, candidate) {
  const app = join(mount, "Snoop.app");
  const contents = join(app, "Contents");
  const runtime = join(contents, "Resources/runtime");
  const requirement =
    'anchor apple generic and certificate leaf[subject.OU] = "' +
    candidate.team +
    '" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists';
  for (const target of [file, app]) {
    run("/usr/bin/codesign", ["--verify", "--strict", "--deep", "-R=" + requirement, target]);
    run("/usr/bin/xcrun", ["stapler", "validate", target]);
  }
  await verifyOfflineBundle(contents);
  const plist = (key) => run("/usr/bin/plutil", ["-extract", key, "raw", join(contents, "Info.plist")]);
  assert.equal(plist("CFBundleIdentifier"), "com.splitin.snoop");
  assert.equal(plist("CFBundleShortVersionString"), candidate.version);
  const manifest = await readFile(join(runtime, "runtime.json"));
  const meta = JSON.parse(manifest);
  assert.equal(meta.sourceSha256, candidate.sourceSha256);
  assert.ok(meta.modules.includes("@snoop/snoop-mcp"));
  const node = join(runtime, "node");
  assert.equal(run(node, ["--version"]), meta.node);
  const runtimeSha256 = createHash("sha256")
    .update(manifest)
    .update(await readFile(node))
    .digest("hex");
  return { runtime, node, runtimeSha256 };
}
export async function withRuntime(file, candidate, check) {
  const mount = await mkdtemp(join(tmpdir(), "snoop-release-"));
  let mounted = false;
  try {
    run("/usr/bin/hdiutil", ["verify", file]);
    run("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", mount, file]);
    mounted = true;
    const info = await checkMounted(mount, file, candidate);
    await check(info);
    return info.runtimeSha256;
  } finally {
    if (mounted) await detach(mount);
    await rm(mount, { recursive: true, force: true });
  }
}
