// Real-app checks use the packaged stdio entry points. Keep live artifacts for inspection.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, StdioClientTransport } from "../packages/lmms-mcp/snoop/test-client.mjs";

export async function qualify(server, check) {
  const root = await mkdtemp(join(tmpdir(), "snoop-qualify-" + server + "-"));
  const live = process.argv.includes("--live");
  const workers =
    server === "garageband" &&
    live &&
    process.argv.includes("--audio-workers") &&
    process.env.SNOOP_ENABLE_GB_MODELS === "1";
  const client = new Client({ name: "snoop-qualify", version: "1" }, { toolPrefix: "" });
  const results = [];
  const report = (name, detail) => {
    results.push({ name, detail });
    console.log(name, JSON.stringify(detail));
  };
  const blocked = (reason) => {
    report("BLOCKED", reason);
    process.exitCode = 2;
  };
  try {
    const entry = process.env.SNOOP_VERIFIED_RUNTIME
      ? join(process.env.SNOOP_VERIFIED_RUNTIME, "node_modules/@snoop", server + "-mcp", "dist/snoop/server.js")
      : fileURLToPath(new URL("../packages/" + server + "-mcp/dist/snoop/server.js", import.meta.url));
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [entry],
        env: {
          HOME: process.env.HOME,
          PATH: process.env.PATH,
          TMPDIR: process.env.TMPDIR,
          SNOOP_SONGS_DIR: root,
          ...(process.env.MPC_BEATS_APP ? { MPC_BEATS_APP: process.env.MPC_BEATS_APP } : {}),
          GARAGEBAND_MCP_DIR: root,
          SNOOP_AKAI_DIR: root,
          SNOOP_GB_TOOLSETS: "",
          SNOOP_AKAI_TOOLSETS: "",
          SNOOP_ENABLE_GB_NETWORK: "0",
          SNOOP_ENABLE_GB_MODELS: workers ? "1" : "0",
          ...(workers
            ? {
                SNOOP_GB_MODELS_DIR: process.env.SNOOP_GB_MODELS_DIR ?? "",
                SNOOP_GB_ENGINE_DIR: process.env.SNOOP_GB_ENGINE_DIR ?? "",
              }
            : {}),
        },
      }),
    );
    const { tools } = await client.listTools();
    report("Tools available", tools.length);
    const call = async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: args }, undefined, {
        timeout: workers ? 3600000 : 900000,
      });
      const text = result.content.find((c) => c.type === "text")?.text;
      if (result.isError) throw new Error(name + " " + text);
      return JSON.parse(text);
    };
    await check({ call, live, root, report, blocked });
    if (!process.exitCode) report("PASS", server);
  } catch (error) {
    process.exitCode = 1;
    report("FAIL", String(error).replaceAll(root, "<workspace>"));
  } finally {
    await client.close();
    if (live) console.log("Qualification workspace", root);
    else await rm(root, { recursive: true, force: true });
    const i = process.argv.indexOf("--record");
    if (i > 0)
      await writeFile(process.argv[i + 1], JSON.stringify({ server, live, results }, null, 2) + "\n", { flag: "wx" });
  }
}
