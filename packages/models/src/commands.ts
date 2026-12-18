import { z } from "zod";
import type { ToolDefinition } from "./protocol.js";
export type Args = Record<string, unknown>;
export interface Dispatch {
  list(): Array<ToolDefinition & { toolset: string; risk: string }>;
  validate(name: string, params: Args): Promise<void>;
  submit(name: string, params: Args): Promise<Args>;
}
const aliases = new Map(
  Object.entries({
    capabilities: "snoop_capabilities",
    songs: "snoop_list_songs",
    inspect: "snoop_inspect_song",
    plan: "snoop_plan",
    apply: "snoop_apply_to_copy",
    status: "snoop_status",
    export: "snoop_export",
    capture: "snoop_capture_from_akai",
    collect: "snoop_collect_from_garageband",
    garageband: "snoop_send_to_garageband",
    lmms: "snoop_send_to_lmms",
    mpc: "snoop_send_to_mpc",
    ports: "akai_midi_ports",
  }),
);
function argumentsOf(value: string): Args {
  if (!value) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch {
    throw new Error("Expected a JSON object. Use /schema TOOL for its inputs.");
  }
  return z.record(z.string(), z.json()).parse(raw);
}
export async function command(client: Dispatch, input: string) {
  const line = z.string().max(4000000).parse(input).trim();
  const match = /^\/([a-z0-9_]+)(?:\s+([\s\S]*))?$/.exec(line);
  if (!match) throw new Error("Expected /command. Use /help.");
  const op = match[1]!,
    rest = match[2]?.trim() ?? "";
  if (op === "help")
    return {
      commands: [
        "/tools [filter]",
        "/schema TOOL",
        "/call TOOL [JSON]",
        "/apply PLAN_ID",
        "/status RECEIPT_ID",
        "/send garageband|lmms|mpc JSON",
      ],
      aliases: Object.fromEntries(aliases),
    };
  if (op === "tools")
    return client
      .list()
      .filter((t) => (t.name + " " + t.toolset + " " + t.description).toLowerCase().includes(rest.toLowerCase()))
      .map(({ name, toolset, risk }) => ({ name, toolset, risk }));
  if (op === "schema") {
    const spec = client.list().find((t) => t.name === (aliases.get(rest) ?? rest));
    if (!spec) throw new Error("Unknown or disabled tool");
    return spec;
  }
  let name = aliases.get(op),
    value = rest;
  if (op === "call" || op === "send") {
    const [part] = rest.split(/\s+/);
    name = op === "call" ? part : part && ["garageband", "lmms", "mpc"].includes(part) ? aliases.get(part) : undefined;
    value = rest.slice(part?.length ?? 0).trim();
  }
  if (!name || !client.list().some((t) => t.name === name))
    throw new Error("Unknown or disabled command. Use /help or /tools.");
  const params =
    (op === "status" || op === "apply") && !value.startsWith("{")
      ? { [op === "status" ? "id" : "planId"]: value }
      : argumentsOf(value);
  return client.submit(name, params);
}
