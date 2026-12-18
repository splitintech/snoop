#!/usr/bin/env node
// Builds Snoop's Swift helpers ahead of time. Snoop never compiles Swift on a user's machine:
// packaged builds ship these binaries (signed for release), and the code that uses them refuses
// to run without them.
//
//   node scripts/build-helper.mjs   build packages/ax/bin/snoop-ax and packages/garageband-mcp/bin/gb-helper
//                                   (arm64, macOS 14+), ad hoc signed

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Each helper: its Swift source, where the binary goes, its signing identifier, and how to check it.
const HELPERS = [
  {
    name: "packages/ax/bin/snoop-ax",
    source: join(root, "packages", "ax", "native", "snoop-ax.swift"),
    output: join(root, "packages", "ax", "bin", "snoop-ax"),
    identifier: "dev.snoop.ax",
    check(output) {
      const reply = JSON.parse(execFileSync(output, [JSON.stringify({ command: "version" })], { encoding: "utf8" }));
      if (!reply.ok || reply.result.protocol !== 1) throw new Error(`The helper answered ${JSON.stringify(reply)}`);
      return `protocol ${reply.result.protocol}`;
    },
  },
  {
    // yuta-ron's GarageBand helper: sets the song, lists and sets sounds, adds and deletes tracks.
    // Upstream compiled it on first use; Snoop builds it here only.
    name: "packages/garageband-mcp/bin/gb-helper",
    source: join(root, "packages", "garageband-mcp", "native", "helper.swift"),
    output: join(root, "packages", "garageband-mcp", "bin", "gb-helper"),
    identifier: "dev.snoop.garageband-helper",
    check(output) {
      execFileSync("/usr/bin/codesign", ["--verify", output]);
      return "signature verified";
    },
  },
];

if (process.platform !== "darwin") {
  console.error("The Swift helpers build on macOS only.");
  process.exit(1);
}

for (const helper of HELPERS) {
  mkdirSync(dirname(helper.output), { recursive: true });
  const partial = `${helper.output}.${process.pid}`;
  execFileSync(
    "/usr/bin/xcrun",
    ["swiftc", "-O", "-swift-version", "5", "-target", "arm64-apple-macos14.0", helper.source, "-o", partial],
    { stdio: "inherit" },
  );
  execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", "--identifier", helper.identifier, partial], { stdio: "inherit" });
  renameSync(partial, helper.output);
  const checked = helper.check(helper.output);
  const hash = createHash("sha256").update(readFileSync(helper.output)).digest("hex");
  console.log(`Built ${helper.name} (${checked}, sha256 ${hash.slice(0, 16)}…).`);
}
