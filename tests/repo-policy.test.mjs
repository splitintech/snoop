import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const json = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall", "prepare", "prepack", "postpack"];

test("npm never runs dependency install scripts in this repository", () => {
  const npmrc = readFileSync(join(root, ".npmrc"), "utf8");
  assert.match(npmrc, /^ignore-scripts=true$/m);
});

// Snoop's own TypeScript packages are project references. lmms-mcp is plain JavaScript (Sarutobi's
// upstream code), so it is listed here instead, with the dependencies its security review approved.
const JS_WORKSPACES = {
  "packages/lmms-mcp": ["@modelcontextprotocol/server", "@tonejs/midi", "@xmldom/xmldom", "zod"],
};

test("workspace packages have no install scripts, stay private and are TypeScript project references", () => {
  const { workspaces, scripts } = json("package.json");
  for (const name of INSTALL_SCRIPTS) assert.equal(scripts[name], undefined, `root ${name}`);
  const references = json("tsconfig.json").references.map((r) => r.path);
  for (const workspace of workspaces) {
    assert.ok(!workspace.includes("*"), "workspaces are listed one by one, after their security review");
    const pkg = json(`${workspace}/package.json`);
    assert.equal(pkg.private, true, `${workspace} is private`);
    assert.equal(pkg.license, "MIT", `${workspace} is MIT`);
    for (const name of INSTALL_SCRIPTS) assert.equal(pkg.scripts?.[name], undefined, `${workspace} ${name}`);
    if (JS_WORKSPACES[workspace]) continue;
    assert.ok(references.includes(workspace), `${workspace} is in tsconfig.json references`);
  }
});

test("JavaScript workspaces keep exactly the dependencies their security review approved", () => {
  const { workspaces } = json("package.json");
  for (const [workspace, approved] of Object.entries(JS_WORKSPACES)) {
    assert.ok(workspaces.includes(workspace), `${workspace} is a workspace`);
    const pkg = json(`${workspace}/package.json`);
    assert.deepEqual(Object.keys(pkg.dependencies ?? {}).sort(), [...approved].sort(), `${workspace} dependencies`);
    assert.deepEqual(Object.keys(pkg.devDependencies ?? {}), [], `${workspace} has no dev dependencies of its own`);
  }
});

// TypeScript workspaces built on upstream code keep the dependencies their security review approved
// (docs/security-review.md).
const REVIEWED_TS_WORKSPACES = {
  "apps/studio": ["@fontsource-variable/dm-sans", "@tauri-apps/api", "lucide-react", "react", "react-dom"],
  "packages/models": ["@napi-rs/keyring", "zod"],
  "packages/host": ["@snoop/models", "@snoop/akai-mcp", "@snoop/ax", "@snoop/garageband-mcp", "@snoop/lmms-mcp", "@snoop/midi", "@snoop/song", "@splitin/spiderman-contracts", "@splitin/spiderman-core", "@splitin/spiderman-provider-kit", "@splitin/spiderman-store-sqlite", "@splitin/spiderman-vault", "zod"],
  "packages/snoop-mcp": ["@modelcontextprotocol/server", "@snoop/host", "zod"],
  "packages/akai-mcp": ["@modelcontextprotocol/server", "@snoop/ax", "@snoop/midi", "@snoop/song", "@xmldom/xmldom", "midi-file", "zod"],
  "packages/garageband-mcp": ["@modelcontextprotocol/server", "@snoop/ax", "@snoop/midi", "@snoop/song", "@xmldom/xmldom", "zod"],
};

test("TypeScript workspaces built on upstream code keep exactly the dependencies their review approved", () => {
  const { workspaces } = json("package.json");
  for (const [workspace, approved] of Object.entries(REVIEWED_TS_WORKSPACES)) {
    assert.ok(workspaces.includes(workspace), `${workspace} is a workspace`);
    const pkg = json(`${workspace}/package.json`);
    assert.deepEqual(Object.keys(pkg.dependencies ?? {}).sort(), [...approved].sort(), `${workspace} dependencies`);
    assert.deepEqual(Object.keys(pkg.devDependencies ?? {}), [], `${workspace} has no dev dependencies of its own`);
  }
});

test("the GarageBand server never compiles Swift on the user's machine", () => {
  const edit = readFileSync(join(root, "packages/garageband-mcp/src/edit.ts"), "utf8");
  assert.doesNotMatch(edit, /execFile\(\s*["'](xcrun|swiftc)["']/, "the helper is built ahead of time by npm run build:helper");
  assert.match(readFileSync(join(root, "scripts/build-helper.mjs"), "utf8"), /"garageband-mcp", "native", "helper\.swift"/);
});

test("the Akai workspace compiles only Snoop TypeScript and keeps upstream reference files out of the runtime", () => {
  assert.deepEqual(json("packages/akai-mcp/tsconfig.json").include, ["snoop"]);
  assert.deepEqual(json("packages/akai-mcp/package.json").bin, {"snoop-akai-mcp":"dist/snoop/server.js"});
  assert.ok(json("package.json").workspaces.every(name => !name.includes("/derived/")));
});
