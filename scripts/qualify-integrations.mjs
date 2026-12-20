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
    ...(status === "blocked" ? { requires: ["SNOOP_INSPECTOR_BIN or mcp-inspector on PATH"] } : {}),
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
  const report = evaluate(tap, inspector);
  const text = JSON.stringify(report, null, 2) + "\n";
  process.stdout.write(text);
  if (values.record) await writeFile(values.record, text, { flag: "wx", mode: 0o600 });
  if (report.exit === 1) console.error("Check npm test -w @snoop/lmms-mcp and npm run qualify:inspector for details.");
  process.exitCode = report.exit;
}
