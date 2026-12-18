// Probe the public stdio entry points, including the standalone servers.
// Keep device names, paths, and the application status out of the report.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Client, StdioClientTransport } from "../../packages/lmms-mcp/snoop/test-client.mjs";
const report = [];
for (const [server, entry, tool, args] of [
  ["garageband", "dist/snoop/server.js", "gb_check_permissions", { passive: true }],
  ["akai", "dist/snoop/server.js", "akai_detect_mpk", {}],
  ["lmms", "server.mjs", "lmms_environment", {}],
  ["snoop", "dist/server.js", "snoop_list_songs", {}],
]) {
  const root = await mkdtemp(join(tmpdir(), "snoop-stdio-"));
  const client = new Client({ name: "snoop-qualification", version: "1" }, { toolPrefix: "" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [resolve("packages", server + "-mcp", entry)],
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          SNOOP_SONGS_DIR: root,
          SNOOP_STATE_DIR: join(root, "state"),
          SNOOP_EPHEMERAL: "1",
          LMMS_WORKSPACE: join(root, "lmms"),
          GARAGEBAND_MCP_DIR: join(root, "garageband"),
          SNOOP_AKAI_DIR: join(root, "akai"),
        },
      }),
    );
    const { tools } = await client.listTools();
    assert.ok(tools.some((t) => t.name === tool));
    const result = await client.callTool({ name: tool, arguments: args });
    assert.ok(!result.isError, tool);
    const response = JSON.parse(result.content.find((c) => c.type === "text").text);
    if (server === "snoop") {
      assert.equal(response.state, "succeeded");
      assert.deepEqual(response.result, []);
    }
    if (server === "garageband") assert.ok(response.helpers?.garageBand && response.helpers?.ax && response.helpers?.gmRender && response.helpers?.tabOcr);
    if (server === "lmms") assert.equal(typeof response.lmmsFound, "boolean");
    if (server === "akai") assert.ok(Array.isArray(response.ports));
    report.push({ server, tools: tools.length, tool, ok: true });
  } finally {
    await client.close();
    await rm(root, { recursive: true, force: true });
  }
}
console.log(JSON.stringify(report, null, 2));
