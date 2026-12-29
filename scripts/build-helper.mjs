#!/usr/bin/env node
// Builds Snoop's Swift helpers ahead of time. Snoop never compiles Swift on a user's machine:
// packaged builds ship these binaries (signed for release), and the code that uses them refuses
// to run without them.
//
//   node scripts/build-helper.mjs   build snoop-ax, gb-helper, gm-render and tab-ocr
//                                   (arm64, macOS 14+), ad hoc signed

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Each helper: its Swift source, where the binary goes, its signing identifier, and how to check it.
const HELPERS = [
  {
    name: "packages/ax/bin/studio-midi",
    sources: [join(root, "packages/ax/native/studio-midi.cpp")],
    output: join(root, "packages/ax/bin/studio-midi"),
    identifier: "dev.snoop.studio-midi",
    compiler: ["clang++", "-std=c++17", "-O2", "-framework", "CoreMIDI", "-framework", "CoreFoundation"],
    check(output) { return execFileSync(output, ["--probe"], { encoding: "utf8" }).trim(); },
  },
  {
    name: "packages/ax/bin/studio-clock",
    sources: [join(root, "packages", "ax", "native", "studio-clock.swift")],
    output: join(root, "packages", "ax", "bin", "studio-clock"),
    identifier: "dev.snoop.studio-clock",
    compiler: ["swiftc", "-O", "-swift-version", "5", "-import-objc-header", join(root, "packages/ax/native/studio-clock-exchange.h")],
    check(output) {
      return execFileSync(output, ["--probe"], { encoding: "utf8" }).trim();
    },
  },
  {
    name: "packages/garageband-mcp/bin/gm-render",
    sources: [join(root, "packages", "garageband-mcp", "snoop", "native", "gm-render.swift")],
    output: join(root, "packages", "garageband-mcp", "bin", "gm-render"),
    identifier: "dev.snoop.gm-render",
    check(output) {
      execFileSync("/usr/bin/codesign", ["--verify", output]);
      return "signature verified";
    },
  },
  {
    name: "packages/garageband-mcp/bin/tab-ocr",
    sources: [join(root, "packages", "garageband-mcp", "snoop", "native", "tab-ocr.swift")],
    output: join(root, "packages", "garageband-mcp", "bin", "tab-ocr"),
    identifier: "dev.snoop.tab-ocr",
    check(output) {
      execFileSync("/usr/bin/codesign", ["--verify", output]);
      return "signature verified";
    },
  },
  {
    name: "packages/ax/bin/snoop-ax",
    sources: [join(root, "packages", "ax", "native", "snoop-ax.swift"),join(root,"packages","ax","native","levels.swift")],
    output: join(root, "packages", "ax", "bin", "snoop-ax"),
    identifier: "dev.snoop.ax",
    check(output) {
      const reply = JSON.parse(execFileSync(output, [JSON.stringify({ command: "version" })], { encoding: "utf8" }));
      if (!reply.ok || reply.result.protocol !== 1) throw new Error(`The helper answered ${JSON.stringify(reply)}`);
      return `protocol ${reply.result.protocol}`;
    },
  },
  {
    // yuta-ron's GarageBand helper (sets the song, lists and sets sounds, adds and deletes tracks) with
    // Snoop's actions (transport, track switches, Smart Controls, Library search, any track kind).
    // helper.swift has top-level code, so it is compiled as main.swift. Upstream compiled it on first
    // use; Snoop builds it here only.
    name: "packages/garageband-mcp/bin/gb-helper",
    sources: [
      join(root, "packages", "garageband-mcp", "native", "helper.swift"),
      join(root, "packages", "garageband-mcp", "snoop", "native", "actions.swift"),
    ],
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
  // With more than one file, the one with top-level code must be called main.swift.
  const work = helper.sources.length > 1 ? mkdtempSync(join(tmpdir(), "snoop-helper-")) : null;
  const sources = work
    ? helper.sources.map((source, i) => {
        const copy = join(work, i === 0 ? "main.swift" : `${i}-${source.split("/").pop()}`);
        copyFileSync(source, copy);
        return copy;
      })
    : helper.sources;
  try {
    const compiler = helper.compiler ?? ["swiftc", "-O", "-swift-version", "5"];
    const prefix = root + "=/snoop";
    const stableNames = compiler[0] === "swiftc"
      ? ["-module-name", basename(helper.output).replace(/-/g, "_"), "-file-prefix-map", prefix,
        ...(work ? ["-file-prefix-map", work + "=/snoop/native"] : [])]
      : ["-ffile-prefix-map=" + prefix];
    execFileSync("/usr/bin/xcrun", [
      ...compiler, ...stableNames, "-target", "arm64-apple-macos14.0", ...sources, "-o", partial,
    ], { stdio: "inherit" });
  } finally {
    if (work) rmSync(work, { recursive: true, force: true });
  }
  execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", "--identifier", helper.identifier, partial], { stdio: "inherit" });
  renameSync(partial, helper.output);
  const checked = helper.check(helper.output);
  const hash = createHash("sha256").update(readFileSync(helper.output)).digest("hex");
  console.log(`Built ${helper.name} (${checked}, sha256 ${hash.slice(0, 16)}…).`);
}
