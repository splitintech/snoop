#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createAkaiRegistry } from "./index.js";
const registry = createAkaiRegistry();
process.stdin.once("end", registry.close);
process.once("exit", registry.close);
for (const sig of ["SIGTERM", "SIGINT"] as const)
  process.once(sig, () => {
    registry.close();
    process.exit(0);
  });
serveStdio(() => registry.createServer());
