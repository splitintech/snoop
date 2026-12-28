// Build a fresh, tracked snapshot, leaving the operator's checkout, lockfiles and installed dependencies alone.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fingerprint } from "./phase9/source.mjs";
import { buildManifest, compareBuilds } from "./unified-studio/build-manifest.mjs";

const { values } = parseArgs({
  options: { offline: { type: "boolean" }, record: { type: "string" }, core: { type: "boolean" }, package: { type: "boolean" }, compare: { type: "string" } },
});
const repo = resolve(import.meta.dirname, "..");
const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
const head = git("rev-parse", "HEAD");
const source = await fingerprint();
const scratch = await mkdtemp(join(tmpdir(), "snoop-clean-"));
const cwd = join(scratch, "checkout");
const env = {
  ...process.env,
  CARGO_TARGET_DIR: values.package ? join(cwd, "apps/desktop/src-tauri/target") : join(scratch, "target"),
  CARGO_NET_OFFLINE: values.offline ? "true" : "false",
  npm_config_offline: values.offline ? "true" : "false",
};
for (const key of Object.keys(env)) {
  if (/^(?:SNOOP_|LMMS_|GARAGEBAND_|MPC_BEATS_|NODE_OPTIONS$|NODE_PATH$|GIT_)/.test(key)) delete env[key];
}
try {
  execFileSync("git", ["clone", "--quiet", "--local", "--no-hardlinks", "--no-checkout", repo, cwd], { env });
  execFileSync("git", ["checkout", "--quiet", "--detach", head], { cwd, env });
  const run = (bin, ...args) => execFileSync(bin, args, { cwd, env, stdio: "inherit" });
  const read = (bin, ...args) => execFileSync(bin, args, { cwd, env, encoding: "utf8" }).trim();
  const hash = async (path) =>
    createHash("sha256")
      .update(await readFile(join(cwd, path)))
      .digest("hex");
  const check = () =>
    assert.equal(
      read(
        process.execPath,
        "--input-type=module",
        "-e",
        'import {fingerprint} from "./scripts/phase9/source.mjs";console.log(await fingerprint())',
      ),
      source,
      "Commit build inputs before reproducing a release",
    );
  check();
  assert.equal(process.version.slice(1), (await readFile(join(cwd, ".nvmrc"), "utf8")).trim().replace(/^v/, ""));
  run("npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund");
  const steps = ["build:helper", "check", "studio:build"];
  if (!values.core) steps.push("desktop:test", "desktop:stage", "inspector:setup", "qualify:inspector");
  if (values.package) steps.push("desktop:app", "release:package");
  if (values.compare && !values.package) throw Error("Compare two packaged builds using --package.");
  for (const step of steps) run("npm", "run", step);
  check();
  const record = {
    kind: "clean-build",
    head,
    sourceSha256: source,
    node: process.version,
    npm: read("npm", "--version"),
    arch: process.arch,
    platform: process.platform,
    steps,
    offline: !!values.offline,
    locks: await Promise.all(
      ["package-lock.json", "scripts/inspector/package-lock.json", "apps/desktop/src-tauri/Cargo.lock"].map(hash),
    ),
  };
  if (values.package) {
    const app = join(cwd, "apps/desktop/src-tauri/target/release/bundle/macos/Snoop.app");
    record.package = await buildManifest(cwd, app);
    if (values.compare) record.comparison = compareBuilds(JSON.parse(await readFile(values.compare, "utf8")), record.package);
  }
  const json = JSON.stringify(record, null, 2) + "\n";
  if (values.record) await writeFile(values.record, json, { flag: "wx", mode: 0o600 });
  process.stdout.write(JSON.stringify({ ...record, package: record.package?.inventory }, null, 2) + "\n");
  if (record.comparison) assert.equal(record.comparison.changed.length, 0, "Packaged payload differs. Inspect the comparison record.");
} finally {
  await rm(scratch, { recursive: true, force: true });
}
