#!/usr/bin/env node
// Builds the Swift Accessibility helper ahead of time. Snoop never compiles it on a user's
// machine: packaged builds ship this binary (signed for release), and @snoop/ax refuses to
// run without it.
//
//   node scripts/build-helper.mjs   build packages/ax/bin/snoop-ax (arm64, macOS 14+), ad hoc signed

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "packages", "ax", "native", "snoop-ax.swift");
const output = join(root, "packages", "ax", "bin", "snoop-ax");

if (process.platform !== "darwin") {
  console.error("The Accessibility helper builds on macOS only.");
  process.exit(1);
}

mkdirSync(dirname(output), { recursive: true });
const partial = `${output}.${process.pid}`;
execFileSync(
  "/usr/bin/xcrun",
  ["swiftc", "-O", "-swift-version", "5", "-target", "arm64-apple-macos14.0", source, "-o", partial],
  { stdio: "inherit" },
);
execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", "--identifier", "dev.snoop.ax", partial], { stdio: "inherit" });
renameSync(partial, output);

const reply = JSON.parse(execFileSync(output, [JSON.stringify({ command: "version" })], { encoding: "utf8" }));
if (!reply.ok || reply.result.protocol !== 1) throw new Error(`The helper answered ${JSON.stringify(reply)}`);
const hash = createHash("sha256").update(readFileSync(output)).digest("hex");
console.log(`Built packages/ax/bin/snoop-ax (protocol ${reply.result.protocol}, sha256 ${hash.slice(0, 16)}…).`);
