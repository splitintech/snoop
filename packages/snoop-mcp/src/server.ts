#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { createHost, hostClient, serveLocal } from "@snoop/host";
import { createServer } from "./index.js";

async function main() {
  const env = process.env;
  const port = Number(env.SNOOP_PORT ?? 0);
  const host = env.SNOOP_MCP_TOKEN ? undefined : await createHost();
  let api;
  try {
    if (host && env.SNOOP_LOCAL_TOKEN) {
      api = await serveLocal(host.dispatcher, { port, ownerToken: env.SNOOP_LOCAL_TOKEN });
      console.error("Snoop owner API", api.url);
    }
    const client = host?.dispatcher ?? (await hostClient(port, env.SNOOP_MCP_TOKEN!));
    const server = createServer(client);
    const done = Promise.withResolvers<void>();
    server.onclose = done.resolve;
    process.once("SIGINT", done.resolve);
    process.once("SIGTERM", done.resolve);
    process.stdin.once("end", done.resolve);
    await server.connect(new StdioServerTransport());
    await done.promise;
    await server.close();
  } finally {
    await api?.close();
    await host?.close();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
