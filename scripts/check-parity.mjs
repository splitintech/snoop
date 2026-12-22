#!/usr/bin/env node
// Fails when an upstream MCP tool could disappear from Snoop without anyone noticing.
//
// 1. Re-reads the tool names each upstream registers, from the copies in this
//    repository, and compares them with contracts/upstream-tools.json.
// 2. Checks that contracts/parity-map.json gives every upstream tool exactly one
//    entry: a canonical Snoop tool (or one per command for grouped tools) in a
//    declared toolset, or status "excluded" with a reason.
//
//   node scripts/check-parity.mjs

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// How each upstream registers a tool. The capture group is the tool name.
export const EXTRACTORS = {
  // visualfart also registers simple tools in a loop over { name, title, ... } entries.
  "ts-registerTool": {
    ext: ".ts",
    pattern: [/registerTool\(\s*['"]([A-Za-z0-9_]+)['"]/g, /\bname:\s*['"]([A-Za-z0-9_]+)['"],\s*\n\s*title:/g],
  },
  // Sarutobi registers tools with tool() and project edits with edit(); every edit is also a tool.
  "mjs-tool": { ext: ".mjs", pattern: /(?<![\w.])(?:tool|edit)\(\s*'([a-z0-9_]+)'/g },
  "py-tool-call": { ext: ".py", pattern: /_tool\(\s*"([a-z0-9_]+)"/g },
  "py-decorated-def": {
    ext: ".py",
    pattern: /@tool(?:\([^)]*\))?\s*\n\s*(?:async\s+)?def\s+(\w+)/g,
  },
  "rs-tool-fn": {
    ext: ".rs",
    pattern: /#\[tool\((?:[^\]]|\][^\n])*?\)\]\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)/g,
  },
};

const PREFIX_TO_TOOLSET = { gb: "gb.", lmms: "lmms.", akai: "akai.", mpcbeats: "akai.", mpc3: "akai.", inmusic: "akai.", sic: "akai.", snoop: "snoop." };
const CANONICAL = /^(gb|lmms|akai|mpcbeats|mpc3|inmusic|sic|snoop)_[a-z0-9_]+$/;
const STATUSES = new Set(["planned", "implemented", "excluded"]);
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "test", "tests", "__tests__", "fixtures"]);

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function sourceFiles(path, ext) {
  if (!existsSync(path)) return [];
  if (statSync(path).isFile()) return extname(path) === ext ? [path] : [];
  const files = [];
  for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) files.push(...sourceFiles(join(path, entry.name), ext));
    } else if (extname(entry.name) === ext && !/\.(test|spec)\./.test(entry.name)) {
      files.push(join(path, entry.name));
    }
  }
  return files;
}

export function extractTools(text, extractor) {
  const spec = EXTRACTORS[extractor];
  if (!spec) throw new Error(`Unknown extractor ${extractor}`);
  const patterns = Array.isArray(spec.pattern) ? spec.pattern : [spec.pattern];
  return [...new Set(patterns.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[1])))];
}

export function scanUpstream(root, upstream) {
  const spec = EXTRACTORS[upstream.extractor];
  if (!spec) return { names: null, error: `unknown extractor "${upstream.extractor}"` };
  const base = join(root, upstream.path);
  if (!existsSync(base)) return { names: null, error: `${upstream.path} is missing` };
  const names = new Set();
  for (const scan of upstream.scan) {
    const files = sourceFiles(join(base, scan), spec.ext);
    if (!files.length) return { names: null, error: `${upstream.path}/${scan} has no ${spec.ext} files` };
    for (const file of files) for (const name of extractTools(readFileSync(file, "utf8"), upstream.extractor)) names.add(name);
  }
  return { names, error: null };
}

export function checkParity({ root = repoRoot, upstreamTools, parityMap, scan = true }) {
  const errors = [];
  const known = new Map();

  let total = 0;
  for (const upstream of upstreamTools.upstreams) {
    const listed = new Set(upstream.tools);
    if (listed.size !== upstream.tools.length) errors.push(`${upstream.id}: tool list has duplicates`);
    if (upstream.count !== upstream.tools.length) {
      errors.push(`${upstream.id}: count is ${upstream.count} but ${upstream.tools.length} tools are listed`);
    }
    if (!/^[0-9a-f]{40}$/.test(upstream.commit ?? "")) errors.push(`${upstream.id}: commit must be a full SHA`);
    total += upstream.tools.length;
    known.set(upstream.id, listed);

    if (!scan) continue;
    const { names, error } = scanUpstream(root, upstream);
    if (error) {
      errors.push(`${upstream.id}: ${error}`);
      continue;
    }
    for (const name of names) {
      if (!listed.has(name)) errors.push(`${upstream.id}: the code registers "${name}", which is not in upstream-tools.json`);
    }
    for (const name of listed) {
      if (!names.has(name)) errors.push(`${upstream.id}: "${name}" is in upstream-tools.json but the code no longer registers it`);
    }
  }
  if (upstreamTools.total !== total) errors.push(`upstream-tools.json: total is ${upstreamTools.total} but the lists add up to ${total}`);

  const toolsets = parityMap.toolsets ?? {};
  const availability = parityMap.availability ?? {};
  for (const [name, toolset] of Object.entries(toolsets)) {
    if (!Object.hasOwn(availability, toolset.availability)) {
      errors.push(`toolset ${name}: unknown availability "${toolset.availability}"`);
    }
  }

  const seen = new Set();
  const canonicalToolset = new Map();
  const usedToolsets = new Set();
  let excluded = 0;

  const checkTarget = (where, canonical, toolset) => {
    if (typeof canonical !== "string" || !CANONICAL.test(canonical)) {
      errors.push(`${where}: canonical "${canonical}" must look like gb_, lmms_, akai_, mpcbeats_, mpc3_, sic_, inmusic_ or snoop_ followed by snake_case`);
      return;
    }
    if (!Object.hasOwn(toolsets, toolset)) {
      errors.push(`${where}: toolset "${toolset}" is not declared`);
      return;
    }
    const prefix = canonical.split("_")[0];
    if (!toolset.startsWith(PREFIX_TO_TOOLSET[prefix])) {
      errors.push(`${where}: ${canonical} cannot live in toolset ${toolset}`);
    }
    const previous = canonicalToolset.get(canonical);
    if (previous && previous !== toolset) {
      errors.push(`${where}: ${canonical} is in ${toolset} here but in ${previous} elsewhere`);
    }
    canonicalToolset.set(canonical, toolset);
    usedToolsets.add(toolset);
  };

  for (const entry of parityMap.tools) {
    const key = `${entry.upstream}::${entry.tool}`;
    const where = `${entry.upstream} ${entry.tool}`;
    if (seen.has(key)) errors.push(`${where}: mapped more than once`);
    seen.add(key);
    if (!known.get(entry.upstream)?.has(entry.tool)) {
      errors.push(`${where}: not an upstream tool in upstream-tools.json`);
    }
    if (!STATUSES.has(entry.status)) {
      errors.push(`${where}: status must be planned, implemented or excluded`);
      continue;
    }
    const hasCanonical = entry.canonical !== undefined || entry.toolset !== undefined;
    const hasActions = entry.actions !== undefined;
    if (entry.status === "excluded") {
      excluded += 1;
      if (typeof entry.reason !== "string" || !entry.reason.trim()) errors.push(`${where}: an excluded tool needs a reason`);
      if (hasCanonical || hasActions) errors.push(`${where}: an excluded tool has no canonical tool`);
      continue;
    }
    if (hasCanonical === hasActions) {
      errors.push(`${where}: give either canonical and toolset, or actions`);
      continue;
    }
    if (hasCanonical) checkTarget(where, entry.canonical, entry.toolset);
    else {
      const actions = Object.entries(entry.actions ?? {});
      if (!actions.length) errors.push(`${where}: actions is empty`);
      for (const [action, target] of actions) {
        if (target?.status !== undefined && !["planned","implemented"].includes(target.status)) errors.push(where+" invalid action status");
        checkTarget(`${where} (${action})`, target?.canonical, target?.toolset);
      }
    }
  }

  // Tools Snoop adds that no upstream project has.
  const upstreamCanonical = new Set(canonicalToolset.keys());
  const snoopSeen = new Set();
  for (const entry of parityMap.snoopTools ?? []) {
    const where = `snoopTools ${entry.canonical}`;
    if (snoopSeen.has(entry.canonical)) errors.push(`${where}: listed more than once`);
    snoopSeen.add(entry.canonical);
    if (upstreamCanonical.has(entry.canonical)) errors.push(`${where}: already comes from an upstream tool; map it there instead`);
    if (!["planned", "implemented"].includes(entry.status)) errors.push(`${where}: status must be planned or implemented`);
    if (typeof entry.description !== "string" || !entry.description.trim()) errors.push(`${where}: needs a description`);
    checkTarget(where, entry.canonical, entry.toolset);
  }

  for (const [id, listed] of known) {
    for (const tool of listed) {
      if (!seen.has(`${id}::${tool}`)) errors.push(`${id} ${tool}: no entry in parity-map.json`);
    }
  }
  for (const name of Object.keys(toolsets)) {
    if (!usedToolsets.has(name) && !name.startsWith("snoop.")) errors.push(`toolset ${name}: declared but unused`);
  }

  return {
    errors,
    summary: {
      upstreams: upstreamTools.upstreams.length,
      upstreamTools: total,
      mapped: seen.size - excluded,
      excluded,
      canonicalTools: canonicalToolset.size,
      snoopTools: snoopSeen.size,
      toolsets: usedToolsets.size,
    },
  };
}

export function loadContracts(root = repoRoot) {
  const read = (file) => JSON.parse(readFileSync(join(root, "contracts", file), "utf8"));
  return { upstreamTools: read("upstream-tools.json"), parityMap: read("parity-map.json") };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { errors, summary } = checkParity({ root: repoRoot, ...loadContracts() });
  if (errors.length) {
    for (const error of errors) console.error(`parity: ${error}`);
    console.error(`parity: ${errors.length} problem(s).`);
    process.exit(1);
  }
  console.log(
    `parity: ${summary.upstreamTools} tools from ${summary.upstreams} upstream projects -> ` +
      `${summary.canonicalTools} Snoop tools in ${summary.toolsets} toolsets (${summary.excluded} excluded` +
      `${summary.snoopTools ? `; ${summary.snoopTools} of the tools are new in Snoop` : ""}).`,
  );
}
