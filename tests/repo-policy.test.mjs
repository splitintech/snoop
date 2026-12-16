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
    assert.ok(references.includes(workspace), `${workspace} is in tsconfig.json references`);
  }
});

test("upstream subtrees are not workspaces until they pass the security review", () => {
  const { workspaces } = json("package.json");
  for (const upstream of ["packages/garageband-mcp", "packages/lmms-mcp", "packages/akai-mcp"]) {
    assert.ok(!workspaces.includes(upstream), upstream);
  }
});
