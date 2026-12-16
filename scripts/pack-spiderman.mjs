#!/usr/bin/env node
// Builds the Spiderman packages Snoop uses from one pinned commit and vendors
// them as npm tarballs with SHA-256 sums.
//
//   node scripts/pack-spiderman.mjs           rebuild, copy tarballs, rewrite SHA256SUMS
//   node scripts/pack-spiderman.mjs --check   rebuild and fail if any tarball differs from SHA256SUMS
//   node scripts/pack-spiderman.mjs --verify  only hash the committed tarballs against SHA256SUMS (offline)
//
// The source is checked out under vendor/spiderman/.build (ignored by git).
// Set SPIDERMAN_BUILD_DIR to build somewhere else.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SPIDERMAN_REPO = "https://github.com/splitintech/spiderman.git";
export const SPIDERMAN_SHA = "e1aba2b728db3d1321365f793fdce272d4b00e8e";

// Only the parts Snoop builds on. Spiderman's own MCP server is not used:
// Snoop serves MCP SDK v2 itself.
export const SPIDERMAN_PACKAGES = [
  "@splitin/spiderman-contracts",
  "@splitin/spiderman-core",
  "@splitin/spiderman-provider-kit",
  "@splitin/spiderman-store-sqlite",
  "@splitin/spiderman-vault",
];

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const vendorDir = join(root, "vendor", "spiderman");
const sumsPath = join(vendorDir, "SHA256SUMS");

const sha256 = (path) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

export function readSums(path = sumsPath) {
  const sums = new Map();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    const match = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line);
    if (!match) throw new Error(`Bad line in ${path}: ${line}`);
    sums.set(match[2], match[1]);
  }
  return sums;
}

export function verifyVendored(dir = vendorDir) {
  const sums = readSums(join(dir, "SHA256SUMS"));
  const problems = [];
  for (const [file, expected] of sums) {
    const path = join(dir, file);
    if (!existsSync(path)) problems.push(`${file} is missing`);
    else if (sha256(path) !== expected) problems.push(`${file} does not match SHA256SUMS`);
  }
  const extra = readdirSync(dir).filter(
    (file) => file.endsWith(".tgz") && !sums.has(file),
  );
  for (const file of extra) problems.push(`${file} is not listed in SHA256SUMS`);
  return { count: sums.size, problems };
}

function run(cmd, args, cwd) {
  execFileSync(cmd, args, {
    cwd,
    stdio: "inherit",
    env: {
      ...process.env,
      npm_config_cache:
        process.env.npm_config_cache ?? join(cwd, ".npm-cache"),
    },
  });
}

function checkout(buildDir) {
  const head = existsSync(join(buildDir, ".git"))
    ? execFileSync("git", ["rev-parse", "HEAD"], { cwd: buildDir, encoding: "utf8" }).trim()
    : "";
  if (head === SPIDERMAN_SHA) return;
  rmSync(buildDir, { recursive: true, force: true });
  mkdirSync(buildDir, { recursive: true });
  run("git", ["init", "--quiet"], buildDir);
  run("git", ["fetch", "--quiet", "--depth", "1", SPIDERMAN_REPO, SPIDERMAN_SHA], buildDir);
  run("git", ["checkout", "--quiet", "--detach", "FETCH_HEAD"], buildDir);
}

function build() {
  const major = Number(process.versions.node.split(".")[0]);
  if (major !== 24) {
    throw new Error(`Spiderman needs Node 24.13 or later 24.x; this is ${process.version}.`);
  }
  const buildDir = resolve(
    process.env.SPIDERMAN_BUILD_DIR ?? join(vendorDir, ".build"),
  );
  checkout(buildDir);
  run("npm", ["ci", "--no-audit", "--no-fund"], buildDir);
  run("npm", ["run", "build"], buildDir);
  rmSync(join(buildDir, "artifacts", "packages"), { recursive: true, force: true });
  run("npm", ["run", "pack:all"], buildDir);

  const packed = join(buildDir, "artifacts", "packages");
  const manifest = JSON.parse(readFileSync(join(packed, "manifest.json"), "utf8"));
  const chosen = SPIDERMAN_PACKAGES.map((name) => {
    const entry = manifest.packages.find((pkg) => pkg.name === name);
    if (!entry) throw new Error(`${name} was not packed at ${SPIDERMAN_SHA}`);
    const actual = sha256(join(packed, entry.file));
    if (actual !== entry.sha256) throw new Error(`${entry.file} does not match Spiderman's manifest`);
    return entry;
  });
  return { packed, chosen };
}

function main(argv) {
  if (argv.includes("--verify")) {
    const { count, problems } = verifyVendored();
    if (problems.length) {
      for (const problem of problems) console.error(`vendor/spiderman: ${problem}`);
      process.exit(1);
    }
    console.log(`vendor/spiderman: ${count} tarballs match SHA256SUMS.`);
    return;
  }

  const { packed, chosen } = build();

  if (argv.includes("--check")) {
    const sums = readSums();
    const problems = chosen
      .filter((entry) => sums.get(entry.file) !== entry.sha256)
      .map((entry) => `${entry.file}: rebuilt ${entry.sha256}, committed ${sums.get(entry.file) ?? "none"}`);
    if (problems.length) {
      for (const problem of problems) console.error(`vendor/spiderman: ${problem}`);
      process.exit(1);
    }
    console.log(`Rebuilt Spiderman ${SPIDERMAN_SHA.slice(0, 12)}: all ${chosen.length} tarballs match SHA256SUMS.`);
    return;
  }

  mkdirSync(vendorDir, { recursive: true });
  for (const file of readdirSync(vendorDir)) {
    if (file.endsWith(".tgz")) rmSync(join(vendorDir, file));
  }
  for (const entry of chosen) copyFileSync(join(packed, entry.file), join(vendorDir, entry.file));
  const lines = [
    `# Spiderman ${SPIDERMAN_SHA} (${SPIDERMAN_REPO}), built with Node ${process.versions.node}`,
    "# Regenerate: node scripts/pack-spiderman.mjs   Verify: node scripts/pack-spiderman.mjs --verify",
    ...chosen.map((entry) => `${entry.sha256}  ${entry.file}`),
  ];
  writeFileSync(sumsPath, lines.join("\n") + "\n");
  console.log(`Vendored ${chosen.length} Spiderman tarballs into vendor/spiderman.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
