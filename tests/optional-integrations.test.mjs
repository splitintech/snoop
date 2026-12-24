import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { providerEnv } from "../packages/host/dist/apps.js";
import { sampledRequirements } from "../packages/lmms-mcp/scripts/personas/persona-demo.mjs";
import { Client, StdioClientTransport } from "../packages/lmms-mcp/snoop/test-client.mjs";

test("only the LMMS worker receives the optional checkout and sound paths", () => {
  const env = { LMMS_ATELIER_DSP: "/a", LMMS_ATELIER_INSTRUMENTS: "/b", LMMS_SAMPLE_LIBRARIES: "/c" };
  assert.deepEqual(providerEnv("lmms", { ...env, NODE_OPTIONS: "--bad" }), env);
  for (const name of ["garageband", "akai"]) assert.deepEqual(providerEnv(name, env), {});
});

test("sampled readiness agrees with MCP discovery including explicit toolset filters", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "snoop-sampled-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  await mkdir(join(root, "VSCO-2-CE"));
  const file = join(root, "placeholder");
  await writeFile(file, "");
  for (const [opt, groups, ready] of [
    ["0", "", false],
    ["1", "core,tracks", false],
    ["yes", "vst3", false],
    ["true", "core,tracks,vst3", true],
  ]) {
    const env = {
      HOME: root,
      PATH: process.env.PATH,
      LMMS_WORKSPACE: root,
      LMMS_SAMPLE_LIBRARIES: root,
      LMMS_VST3_PYTHON: file,
      LMMS_DECENT_SAMPLER_VST3: file,
      SNOOP_ENABLE_LMMS_VST3: opt,
      SNOOP_LMMS_TOOLSETS: groups,
    };
    const missing = sampledRequirements(env);
    assert.equal(missing.length === 0, ready);
    if (opt === "0") assert.match(missing.join(","), /SNOOP_ENABLE_LMMS_VST3/);
    const client = new Client({ name: "snoop-readiness-test", version: "1" });
    try {
      await client.connect(
        new StdioClientTransport({ command: process.execPath, args: ["packages/lmms-mcp/server.mjs"], env }),
      );
      const names = new Set((await client.listTools()).tools.map((x) => x.name));
      assert.equal(
        ["create_project", "export_midi", "convert_sfz", "render_vst3_stems", "render_mix"].every((n) => names.has(n)),
        ready,
      );
    } finally {
      await client.close();
    }
  }
});
