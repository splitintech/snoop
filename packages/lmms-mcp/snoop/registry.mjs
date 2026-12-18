// Turns the engine's tool definitions into an MCP server with Snoop's canonical names.
//
// The engine (Sarutobi's server.mjs, its tools/ modules and Snoop's ported modules) registers
// tools under their upstream names, so scripts/check-parity.mjs can still prove every upstream
// tool exists. Here each one becomes `lmms_<name>`, gets its toolset from
// contracts/parity-map.json (copied into toolsets.json by scripts/generate-catalogue.mjs), and
// tool names inside descriptions, guidance and errors are rewritten to match.
import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { flag } from './config.mjs';

export const PREFIX = 'lmms_';
const TOOLSETS = JSON.parse(readFileSync(new URL('./toolsets.json', import.meta.url), 'utf8'));

export const canonicalName = name => (name.startsWith(PREFIX) ? name : PREFIX + name);

// SNOOP_ENABLE_LMMS_NETWORK turns on lmms.network, and so on for every owner-opt-in toolset.
export const optInVariable = toolset => 'SNOOP_ENABLE_' + toolset.toUpperCase().replace(/\./g, '_');

export function toolsetPolicy(env = process.env) {
  const wanted = String(env.SNOOP_LMMS_TOOLSETS ?? '').split(',').map(s => s.trim()).filter(Boolean)
    .map(s => (s.startsWith('lmms.') ? s : 'lmms.' + s));
  for (const name of wanted) {
    if (!TOOLSETS.toolsets[name]) throw new Error(`SNOOP_LMMS_TOOLSETS names an unknown toolset "${name}"`);
  }
  return toolset => {
    const info = TOOLSETS.toolsets[toolset];
    if (info.availability === 'owner-opt-in' && !flag(env, optInVariable(toolset))) return false;
    return wanted.length === 0 || wanted.includes(toolset);
  };
}

function escape(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Rewrites bare tool names to canonical ones. Only names with an underscore are touched, so
// ordinary words such as "undo" in prose are left alone.
export function textRewriter(names) {
  const list = [...new Set(names)].filter(name => name.includes('_') && !name.startsWith(PREFIX))
    .sort((a, b) => b.length - a.length).map(escape);
  if (!list.length) return text => text;
  const pattern = new RegExp(`(?<![\\w/.-])(${list.join('|')})(?![\\w-]|\\.(?:mjs|md|json|py|js)\\b)`, 'g');
  return text => (typeof text === 'string' ? text.replace(pattern, `${PREFIX}$1`) : text);
}

function rewriteContent(result, rewrite) {
  return { ...result, content: result.content.map(item => (item.type === 'text' ? { ...item, text: rewrite(item.text) } : item)) };
}

/**
 * definitions: [{ name, description, inputSchema, handler, rewriteOutput? }] in registration order.
 * Returns { tools, hidden, createServer }.
 */
export function createRegistry({ definitions, instructions, serverName, version, env = process.env }) {
  const seen = new Set();
  const all = definitions.map(definition => {
    const name = canonicalName(definition.name);
    if (seen.has(name)) throw new Error(`Two tools would both be called ${name}`);
    seen.add(name);
    const toolset = TOOLSETS.tools[name];
    if (!toolset) {
      throw new Error(`${name} has no toolset. Add its upstream tool to contracts/parity-map.json and run npm run generate:catalogue.`);
    }
    return { ...definition, canonical: name, toolset };
  });
  const allowed = toolsetPolicy(env);
  const enabled = all.filter(tool => allowed(tool.toolset));
  const rewrite = textRewriter(all.map(tool => tool.name));
  const tools = enabled.map(tool => ({ name: tool.canonical, upstreamName: tool.name, toolset: tool.toolset, description: rewrite(tool.description) }));
  const hidden = all.filter(tool => !allowed(tool.toolset)).map(tool => ({ name: tool.canonical, toolset: tool.toolset }));

  const bindings = enabled.map(tool => ({
    name: tool.canonical, toolset: tool.toolset, description: rewrite(tool.description),
    input: tool.inputSchema instanceof z.ZodType ? tool.inputSchema : z.object(tool.inputSchema ?? {}),
    upstreamName: tool.name,
    async invoke(args) {
      const result = await tool.handler(args);
      return result.isError || tool.rewriteOutput ? rewriteContent(result, rewrite) : result;
    },
  }));

  function createServer() {
    const server = new McpServer({ name: serverName, version }, { instructions: rewrite(instructions) });
    for (const tool of bindings) {
      server.registerTool(tool.name, {
        description: tool.description,
        inputSchema: tool.input,
        _meta: { 'snoop/toolset': tool.toolset, 'snoop/upstream': tool.upstreamName },
      }, tool.invoke);
    }
    return server;
  }

  return { tools, hidden, rewrite, bindings, createServer };
}

export const toolsetInfo = TOOLSETS;
