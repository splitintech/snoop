import { constants, accessSync, existsSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { sampledRequirements } from "../packages/lmms-mcp/scripts/personas/persona-demo.mjs";
const cases = [
  ["groovebox", "optional Atelier tools build a grid, load a kit and render WAV and MIDI", "LMMS_ATELIER_DSP"],
  [
    "instruments",
    "linked Atelier tools read MIDI, render presets and curves, and pad aligned WAV stems",
    "LMMS_ATELIER_DSP",
  ],
  ["workshop", "tools render, process and return notes through a real checkout", "LMMS_ATELIER_INSTRUMENTS"],
  [
    "sampled",
    "a sampled action demo renders through Decent Sampler with the open library",
    "LMMS_PERSONA_LIVE_SAMPLED=1",
  ],
];
// Probe only selected directories or already-linked packages. No recursive
// home scan, plugin loading, downloads or implicit owner opt-in.
export function inventory(env = process.env) {
  const req = createRequire(new URL("../packages/lmms-mcp/package.json", import.meta.url));
  function state(variable, name, entries) {
    const directory = env[variable];
    if (!directory) {
      try {
        for (const [specifier] of entries) req.resolve(name + "/" + specifier);
        return { variable, state: "linked" };
      } catch {
        return { variable, state: "missing" };
      }
    }
    if (!isAbsolute(directory)) return { variable, state: "relative path" };
    const missing = entries
      .map(([, entry]) => entry)
      .filter((entry) => !statSync(join(directory, entry), { throwIfNoEntry: false })?.isFile());
    return missing.length ? { variable, state: "incomplete", missing } : { variable, state: "present" };
  }
  let pythonExecutable = false;
  if (env.LMMS_VST3_PYTHON && isAbsolute(env.LMMS_VST3_PYTHON)) {
    try {
      accessSync(env.LMMS_VST3_PYTHON, constants.X_OK);
      pythonExecutable = statSync(env.LMMS_VST3_PYTHON).isFile();
    } catch {
      /* Report absent or inaccessible interpreter. */
    }
  }
  return {
    groovebox: state("LMMS_ATELIER_DSP", "atelier-dsp", [["groovebox", "src/groovebox/index.js"]]),
    instruments: state("LMMS_ATELIER_DSP", "atelier-dsp", [
      ["atelier", "src/instruments/atelier/index.js"],
      ["theremin", "src/instruments/theremin/index.js"],
      ["atelier-factory", "src/instruments/atelier/factory.js"],
    ]),
    workshop: state("LMMS_ATELIER_INSTRUMENTS", "atelier-instruments", [["agent", "agent/index.js"]]),
    sampled: {
      pythonExecutable,
      ownerEnabled: env.LMMS_PERSONA_LIVE_SAMPLED === "1",
      missing: sampledRequirements(env),
    },
    inspector: {
      pinnedInstallation: existsSync(new URL("inspector/node_modules/.bin/mcp-inspector", import.meta.url)),
      override: !!env.SNOOP_INSPECTOR_BIN,
    },
  };
}
export function evaluate(tap, inspector, env = process.env) {
  const lines = tap.stdout?.split(/\r?\n/) ?? [];
  const results = cases.map(([name, title, requires]) => {
    const match = lines
      .map((s) => s.replace(/^ok \d+ - /, ""))
      .filter((s) => s === title || s.startsWith(title + " # SKIP"));
    if (match.length !== 1 || !lines.some((s) => /^ok \d+ - /.test(s) && s.includes(title)))
      return { name, status: "failed" };
    if (match[0] === title) return { name, status: "passed" };
    return {
      name,
      status: "blocked",
      requires: name === "sampled" ? [...sampledRequirements(env), requires] : [requires],
    };
  });
  if (tap.status !== 0 || lines.filter((s) => /^(?:not )?ok \d+ - /.test(s)).length !== 4)
    results.push({ name: "test execution", status: "failed" });
  let status = "failed";
  if (inspector.status === 0) {
    try {
      const data = JSON.parse(inspector.stdout);
      if (
        Array.isArray(data) &&
        data.length === 4 &&
        ["snoop", "garageband", "akai", "lmms"].every((name) =>
          data.some((item) => item.server === name && item.ok === true && item.tools > 0),
        )
      )
        status = "passed";
    } catch {
      /* A zero exit code with unreadable output is a failure. */
    }
  } else if (inspector.stderr?.includes("Local MCP Inspector CLI unavailable.")) status = "blocked";
  results.push({
    name: "MCP Inspector",
    status,
    ...(status === "blocked"
      ? { requires: ["npm run inspector:setup, SNOOP_INSPECTOR_BIN or mcp-inspector on PATH"] }
      : {}),
  });
  return {
    results,
    exit: results.some((r) => r.status === "failed") ? 1 : results.some((r) => r.status === "blocked") ? 2 : 0,
  };
}
if (import.meta.main) {
  const { values } = parseArgs({ options: { record: { type: "string" } } });
  const config = { encoding: "utf8", timeout: 720000, maxBuffer: 2 ** 22 };
  const tap = spawnSync(
    process.execPath,
    [
      "--test",
      "--test-reporter=tap",
      "--test-name-pattern=^(optional Atelier|linked Atelier|tools render, process|a sampled action)",
      "tools/atelier-groovebox.test.mjs",
      "tools/atelier-instruments.test.mjs",
      "tools/atelier-workshop.test.mjs",
      "tools/film-personas.test.mjs",
    ],
    { ...config, cwd: new URL("../packages/lmms-mcp/", import.meta.url) },
  );
  const inspector = spawnSync(process.execPath, ["scripts/phase9/servers.mjs", "--inspector"], config);
  const report = { ...evaluate(tap, inspector), inventory: inventory() };
  const text = JSON.stringify(report, null, 2) + "\n";
  process.stdout.write(text);
  if (values.record) await writeFile(values.record, text, { flag: "wx", mode: 0o600 });
  if (report.exit === 1) console.error("Check npm test -w @snoop/lmms-mcp and npm run qualify:inspector for details.");
  process.exitCode = report.exit;
}
