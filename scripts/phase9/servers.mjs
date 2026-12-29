// Probe the public stdio entry points, including the standalone servers.
// Keep device names, paths, and the application status out of the report.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Client, StdioClientTransport } from "../../packages/lmms-mcp/snoop/test-client.mjs";
const inspector = process.argv.includes("--inspector");
const pinned = resolve("scripts/inspector/node_modules/.bin/mcp-inspector");
const cli = process.env.SNOOP_INSPECTOR_BIN || (existsSync(pinned) ? pinned : "mcp-inspector");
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
    const serverPath = process.env.SNOOP_VERIFIED_RUNTIME
      ? join(process.env.SNOOP_VERIFIED_RUNTIME, "node_modules/@snoop", server + "-mcp", entry)
      : resolve("packages", server + "-mcp", entry);
    const env = {
      PATH: process.env.PATH,
      HOME: root,
      TMPDIR: root,
      SNOOP_SONGS_DIR: root,
      SNOOP_STATE_DIR: join(root, "state"),
      SNOOP_EPHEMERAL: "1",
      LMMS_WORKSPACE: join(root, "lmms"),
      GARAGEBAND_MCP_DIR: join(root, "garageband"),
      SNOOP_AKAI_DIR: join(root, "akai"),
    };
    let tools, result;
    if (inspector) {
      // Use an installed Inspector CLI only. Never run npx or start the web proxy.
      // Pass the isolated environment to the server as well as to Inspector.
      const invoke = (...args) => {
        const argv = [
          "--cli",
          "/usr/bin/env",
          ...Object.entries(env).map(([k, v]) => k + "=" + v),
          process.execPath,
          serverPath,
          ...args,
        ];
        let output;
        try {
          output = execFileSync(cli, argv, {
            env, encoding: "utf8", timeout: 60000,
            maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
          });
        } catch (e) {
          if (e.code === "ENOENT")
            throw Error("Local MCP Inspector CLI unavailable. Run npm run inspector:setup or set SNOOP_INSPECTOR_BIN.");
          throw Error("MCP Inspector failed for " + server + " " + args[1] + " (" + (e.code ?? e.signal ?? e.status) + ")");
        }
        try {
          return JSON.parse(output);
        } catch {
          throw Error("MCP Inspector returned invalid JSON for " + server + " " + args[1] + " (" + Buffer.byteLength(output) + " bytes)");
        }
      };
      const inventory = invoke("--method", "tools/list");
      tools = inventory.tools ?? inventory;
      result = invoke(
        "--method",
        "tools/call",
        "--tool-name",
        tool,
        ...Object.entries(args).flatMap(([k, v]) => ["--tool-arg", k + "=" + JSON.stringify(v)]),
      );
    } else {
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], env }));
      tools = (await client.listTools()).tools;
      result = await client.callTool({ name: tool, arguments: args });
    }
    assert.ok(tools.some((t) => t.name === tool));
    assert.ok(!result.isError, tool);
    const response = JSON.parse(result.content.find((c) => c.type === "text").text);
    if (server === "snoop") {
      assert.equal(response.state, "succeeded");
      assert.deepEqual(response.result, []);
    }
    if (server === "garageband")
      assert.ok(
        response.helpers?.garageBand && response.helpers?.ax && response.helpers?.gmRender && response.helpers?.tabOcr,
      );
    if (server === "lmms") assert.equal(typeof response.lmmsFound, "boolean");
    if (server === "akai") assert.ok(Array.isArray(response.ports));
    report.push({ server, tools: tools.length, tool, ok: true });
  } finally {
    if (!inspector) await client.close();
    await rm(root, { recursive: true, force: true });
  }
}
console.log(JSON.stringify(report, null, 2));
