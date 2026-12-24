import { createHost } from "@snoop/host";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { command } from "../../packages/models/dist/commands.js";
import { requiredTools } from "../check-schemas.mjs";

const json = async (file) => JSON.parse(await readFile(new URL("../../contracts/" + file, import.meta.url), "utf8"));
export async function inventory() {
  const parity = await json("parity-map.json");
  const sets = parity.toolsets;
  const flags = Object.fromEntries(
    Object.entries(sets)
      .filter(([, s]) => s.availability === "owner-opt-in")
      .map(([k]) => ["SNOOP_ENABLE_" + k.toUpperCase().replaceAll(".", "_"), "1"]),
  );
  const expected = requiredTools(parity);
  async function list(optional) {
    const dir = await mkdtemp(join(tmpdir(), "snoop-guide-"));
    try {
      const host = await createHost({
        ephemeral: true,
        key: randomBytes(32),
        env: {
          PATH: process.env.PATH,
          HOME: dir,
          TMPDIR: dir,
          SNOOP_SONGS_DIR: join(dir, "songs"),
          SNOOP_STATE_DIR: dir,
          ...(optional ? flags : {}),
        },
      });
      try {
        return host.dispatcher.list();
      } finally {
        await host.close();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  const standard = await list(false);
  const full = await list(true);
  const core = new Set(standard.map((t) => t.name));
  const tools = full
    .map((t) => ({ ...t, optional: !core.has(t.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
  const names = new Set(tools.map((t) => t.name));
  assert.equal(names.size, tools.length);
  for (const name of [...expected.keys(), ...core]) assert(names.has(name), "Missing tool " + name);
  const help = await command({}, "/help");
  for (const name of Object.values(help.aliases)) assert(core.has(name), name);
  return { tools, standard: core.size, help };
}
