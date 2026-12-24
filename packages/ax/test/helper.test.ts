import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { AxError, annotate, callHelper, inspect, press, snapshot } from "../src/index.js";

let dir: string;
let env: NodeJS.ProcessEnv;

// A stand-in helper: echoes its argv, fails on request, sleeps, or prints junk.
const FAKE = `#!${process.execPath}
const request = JSON.parse(process.argv[2]);
const reply = (o) => { process.stdout.write(JSON.stringify(o)); process.exit(o.ok ? 0 : 1); };
if (request.sleep) setTimeout(() => {}, 10000);
else if (request.junk) process.stdout.write("not json");
else if (request.fail) reply({ ok: false, error: { code: request.fail, message: "fake " + request.fail } });
else reply({ ok: true, result: { argc: process.argv.length - 2, request } });
`;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "snoop-ax-"));
  await writeFile(join(dir, "fake"), FAKE);
  await chmod(join(dir, "fake"), 0o755);
  env = { SNOOP_AX_HELPER: join(dir, "fake") };
});
after(async () => {
  await rm(dir, { recursive: true, force: true });
});

test("the request travels as one argv string, untouched by a shell", async () => {
  const text = `"; rm -rf ~ ; echo '$(whoami)' \`id\``;
  const result = await callHelper<{ argc: number; request: { text: string } }>({ command: "echo", text }, { env });
  assert.equal(result.argc, 1);
  assert.equal(result.request.text, text);
});

test("the wrappers send targets, expectations and options", async () => {
  const pressed = (await press("com.apple.garageband10", { path: [0, 2], expect: { role: "AXButton" } }, { env })) as unknown as { request: Record<string, unknown> };
  assert.deepEqual(pressed.request, { command: "press", app: "com.apple.garageband10", path: [0, 2], expect: { role: "AXButton" } });
  const snap = (await snapshot("Finder", { env, maxDepth: 2 })) as unknown as { request: Record<string, unknown> };
  assert.deepEqual(snap.request, { command: "snapshot", app: "Finder", maxDepth: 2 });
});

test("inspect and annotate send their targets and areas", async () => {
  const read = (await inspect("com.apple.garageband10", { path: [0, 1], expect: { role: "AXSlider" } }, { env })) as unknown as { request: Record<string, unknown> };
  assert.deepEqual(read.request, { command: "inspect", app: "com.apple.garageband10", path: [0, 1], expect: { role: "AXSlider" } });
  const drawn = (await annotate("/in.png", "/out.png", { width: 10, height: 20, boxes: [{ label: "1", x: 1, y: 2, width: 3, height: 4 }], gridStep: 50 }, { env })) as unknown as { request: Record<string, unknown> };
  assert.deepEqual(drawn.request, { command: "annotate", input: "/in.png", output: "/out.png", width: 10, height: 20, boxes: [{ label: "1", x: 1, y: 2, width: 3, height: 4 }], gridStep: 50 });
});

test("helper errors keep their code", async () => {
  await assert.rejects(callHelper({ command: "press", fail: "stale" }, { env }), (e: unknown) => e instanceof AxError && e.code === "stale" && !e.uncertain);
});

test("a timed-out action is uncertain; a timed-out read is not", async () => {
  await assert.rejects(callHelper({ command: "press", sleep: true }, { env, timeoutMs: 300 }), (e: unknown) => e instanceof AxError && e.code === "timeout" && e.uncertain);
  await assert.rejects(callHelper({ command: "snapshot", sleep: true }, { env, timeoutMs: 300 }), (e: unknown) => e instanceof AxError && e.code === "timeout" && !e.uncertain);
});

test("junk output and a missing helper are reported, and nothing is compiled", async () => {
  await assert.rejects(callHelper({ command: "echo", junk: true }, { env }), (e: unknown) => e instanceof AxError && e.code === "bad-output");
  await assert.rejects(callHelper({ command: "version" }, { env: { SNOOP_AX_HELPER: join(dir, "absent") } }), (e: unknown) => e instanceof AxError && e.code === "no-helper");
});
