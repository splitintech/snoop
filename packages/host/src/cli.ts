#!/usr/bin/env node
import { createHost, doctor, serveLocal } from "./index.js";
async function main() {
  const cmd = process.argv[2];
  if (cmd === "doctor") {
    console.log(JSON.stringify(await doctor(), null, 2));
    return;
  }
  if (cmd === "models" || cmd === "command" || cmd === "chat") {
    const { modelCli } = await import("./model-cli.js");
    return modelCli(cmd, process.argv.slice(3));
  }
  if (cmd !== "local") throw new Error("Usage: snoop doctor | local | models | chat | command");
  const env = process.env;
  if (!env.SNOOP_LOCAL_TOKEN && !process.stderr.isTTY)
    throw new Error("Provide SNOOP_LOCAL_TOKEN for noninteractive startup");
  const host = await createHost();
  try {
    const server = await serveLocal(host.dispatcher, {
      port: Number(env.SNOOP_PORT ?? 0),
      ownerToken: env.SNOOP_LOCAL_TOKEN,
      mcpToken: env.SNOOP_MCP_TOKEN,
    });
    console.error("Snoop local", server.url);
    if (process.stderr.isTTY) {
      if (!env.SNOOP_LOCAL_TOKEN) console.error("Private owner token", server.ownerToken);
      if (!env.SNOOP_MCP_TOKEN) console.error("Scoped MCP token", server.mcpToken);
    }
    await new Promise<void>((resolve) => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    });
    await host.models.close();
    await server.close();
  } finally {
    await host.close();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
