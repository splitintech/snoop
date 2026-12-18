#!/usr/bin/env node
// snoop-garageband-mcp over stdio.
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createGarageBandRegistry } from "./index.js";

const registry = createGarageBandRegistry();
serveStdio(() => registry.createServer());
