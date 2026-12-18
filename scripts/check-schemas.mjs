// Exercise the installed stdio entry points. A parity map alone cannot prove
// that a registered implementation exists or is hidden by default.
import { execFileSync } from "node:child_process";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { Client, StdioClientTransport } from "../packages/lmms-mcp/snoop/test-client.mjs";
import { checkParity, loadContracts } from "./check-parity.mjs";

export function requiredTools(parityMap) {
  const expected = new Map();
  for (const entry of [...parityMap.tools, ...parityMap.snoopTools]) {
    if (entry.status === "excluded") continue;
    assert.equal(entry.status, "implemented", "Unfinished tool " + (entry.tool ?? entry.canonical));
    for (const t of entry.actions ? Object.values(entry.actions) : [entry]) {
      assert.equal(t.status ?? entry.status, "implemented", "Unfinished command " + t.canonical);
      if (expected.has(t.canonical)) assert.equal(expected.get(t.canonical), t.toolset, t.canonical);
      expected.set(t.canonical, t.toolset);
    }
  }
  return expected;
}

async function list(root, app, options) {
  const client = new Client({ name: "snoop-contracts", version: "1" }, { toolPrefix: "" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [resolve("packages", app + "-mcp", app === "lmms" ? "server.mjs" : "dist/snoop/server.js")],
        env: {
          PATH: process.env.PATH,
          HOME: root,
          SNOOP_SONGS_DIR: root,
          LMMS_WORKSPACE: join(root, "lmms"),
          GARAGEBAND_MCP_DIR: join(root, "gb"),
          SNOOP_AKAI_DIR: join(root, "akai"),
          ...options,
        },
      }),
    );
    return (await client.listTools()).tools;
  } finally {
    await client.close();
  }
}
export async function checkSchemas(write = false) {
  const contracts = loadContracts();
  const { errors } = checkParity(contracts);
  assert.deepEqual(errors, []);
  const { parityMap } = contracts;
  const expected = requiredTools(parityMap);
  const root = await mkdtemp(join(tmpdir(), "snoop-schema-"));
  const schemas = new Map();
  let count = 0;
  try {
    for (const app of ["garageband", "akai", "lmms"]) {
      const flags = Object.fromEntries(
        Object.entries(parityMap.toolsets)
          .filter(([, s]) => s.availability === "owner-opt-in" && s.server === "snoop-" + app + "-mcp")
          .map(([name]) => ["SNOOP_ENABLE_" + name.toUpperCase().replaceAll(".", "_"), "1"]),
      );
      for (const full of [false, true]) {
        const tools = await list(root, app, full ? flags : {});
        const names = [...expected]
          .filter(([, key]) => {
            const set = parityMap.toolsets[key];
            return set.server === "snoop-" + app + "-mcp" && (full || set.availability !== "owner-opt-in");
          })
          .map(([name]) => name);
        assert.deepEqual(tools.map((t) => t.name).sort(), names.sort(), app + " discovery, opt-in " + full);
        if (!full) count += tools.length;
        for (const t of tools) {
          assert.equal(t._meta?.["snoop/toolset"], expected.get(t.name), t.name);
          assert.equal(t.inputSchema.type, "object", t.name);
          const entry = { inputSchema: t.inputSchema };
          if (schemas.has(t.name)) assert.deepEqual(entry, schemas.get(t.name), t.name);
          schemas.set(t.name, entry);
        }
      }
    }
    assert.equal(schemas.size, expected.size);
    const body =
      "{\n" +
      [...schemas.keys()]
        .sort()
        .map((name) => "  " + JSON.stringify(name) + ": " + JSON.stringify(schemas.get(name)))
        .join(",\n") +
      "\n}\n";
    const baseline = "contracts/tool-schemas.json";
    if (write) await writeFile(baseline, body);
    else if ((await readFile(baseline, "utf8")) !== body) {
      const current = join(root, "current.json");
      await writeFile(current, body);
      execFileSync(process.execPath, ["packages/lmms-mcp/.github/scripts/diff-schemas.mjs", baseline, current], {
        stdio: "inherit",
      });
      throw Error("MCP schemas changed. Review the differences before running npm run generate:schemas.");
    }
    console.log("Verified " + count + " default and " + schemas.size + " total app tools over stdio.");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
if (import.meta.main) await checkSchemas(process.argv.includes("--write"));
