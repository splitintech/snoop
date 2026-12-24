// Exercise the whole chain with a virtual source and an isolated GarageBand
// test double. Neither the synthetic notes nor the client fixtures qualify v1.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { session } from "../../apps/desktop/qualification.mjs";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { serve as onDevice, generate } from "../local-model.mjs";
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { createHost, serveLocal } from "@snoop/host";
import { coreMidi, openVirtualOutput } from "@snoop/midi";
import { wave, RATE } from "@snoop/song";
import { appPort } from "../../packages/host/dist/apps.js";
import { Client, StdioClientTransport } from "../../packages/lmms-mcp/snoop/test-client.mjs";
import { connect } from "../../packages/garageband-mcp/dist/snoop/test/harness.js";
import { saveNew } from "../../packages/garageband-mcp/dist/snoop/gb/files.js";
import { fakeProvider, reply } from "../../tests/fixtures/model-api.mjs";
import { operations, argsFor, seed, verifier } from "./artifacts.mjs";

async function studio(api, protocol, resources, d) {
  const local = protocol === "apple";
  const server = await preview({
    root: resolve("apps/studio"),
    preview: { host: "127.0.0.1", port: 0 },
    logLevel: "silent",
  });
  resources.push(() => server.close());
  const browser = await chromium.launch();
  resources.push(() => browser.close());
  const page = await browser.newPage();
  const provider = local
    ? await onDevice(0, async (job, signal) => {
        const decision = await generate(job, signal);
        console.error("On-device decision", decision.name);
        return decision;
      })
    : await fakeProvider();
  resources.push(() => provider.close());
  let submitted, failure;
  await page.exposeFunction("bridge", async (cmd, { path, method, body }) => {
    if (cmd === "permissions") return { accessibility: false, garageBand: "fixture", systemEvents: "fixture" };
    if (cmd === "studio_ready") return;
    assert.equal(cmd, "host_request");
    assert.match(path, /^\/v1\//);
    const res = await fetch(api.url + path, {
      method,
      body: JSON.stringify(body),
      redirect: "error",
      headers: { authorization: "Bearer " + api.ownerToken, "content-type": "application/json" },
    });
    const data = await res.json();
    if (!res.ok) {
      if (path === "/v1/chat") failure = Error("Chat failed: " + data.error);
      throw Error(data.error);
    }
    if (path === "/v1/chat") {
      if (data.receipts?.length !== 1)
        failure = Error(
          "Expected one tool receipt, got " + (data.receipts?.length ?? 0) + " (" + data.mode + ", " + data.stop + ")",
        );
      else submitted = data.receipts[0];
    }
    return data;
  });
  await page.addInitScript(() => {
    window.__TAURI_INTERNALS__ = { invoke: window.bridge };
  });
  await page.goto(server.resolvedUrls.local[0]);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Commands").waitFor();
  await page.getByRole("button", { name: /LMMS ·/ }).waitFor();
  await button("Model settings").click();
  await page.getByLabel("Provider").selectOption("custom");
  await page.getByLabel("Protocol").selectOption(local ? "openai" : protocol);
  await page.getByLabel("API base URL").fill(provider.baseUrl);
  await page.getByLabel("Model ID").fill(local ? "apple-on-device" : "fixture");
  await page.getByLabel("Profile name").fill("rehearsal");
  await button("Test and save").click();
  await page.getByText("rehearsal", { exact: true }).first().waitFor();
  if (await button("Use model").count()) await button("Use model").click();
  await page.getByText("Active", { exact: true }).waitFor();
  await button("Close").click();
  return async (name, args) => {
    submitted = undefined;
    if (!local)
      provider.config.answer = ({ call, lastResult, claude }) =>
        lastResult ? reply(claude, "Recorded.") : call(name, args);
    const input = page.getByLabel("Message Snoop");
    await input.fill(
      local
        ? "Call " + name + " exactly once with these exact JSON arguments: " + JSON.stringify(args)
        : "Exercise " + name + " in this rehearsal.",
    );
    await input.press("Enter");
    for (let i = 0; !submitted && !failure && i < (local ? 900 : 200); i++) await wait(100);
    if (failure) throw failure;
    assert.equal(submitted?.operation, name, "Model must propose the expected action");
    if (submitted.state === "awaiting_approval") {
      assert.deepEqual((await d.preview(submitted.id)).input.params, args, "Unexpected proposed arguments");
      await button("Approve once").click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    }
    return submitted;
  };
}
async function mcp(api, d, resources) {
  const client = new Client({ name: "snoop-rehearsal", version: "1" }, { toolPrefix: "" });
  resources.push(() => client.close());
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve("packages/snoop-mcp/dist/server.js")],
      env: { SNOOP_PORT: String(api.port), SNOOP_MCP_TOKEN: api.mcpToken },
    }),
  );
  const { tools } = await client.listTools();
  for (const op of operations) assert.ok(tools.some((t) => t.name === op));
  return async (name, args) => {
    const r = await client.callTool({ name, arguments: args });
    const action = JSON.parse(r.content[0].text);
    assert.equal(action.operation, name);
    if (action.state === "awaiting_approval") {
      const p = await d.preview(action.id);
      assert.deepEqual(p.input.params, args);
      const approval = await fetch(api.url + "/v1/actions/" + p.id + "/approve", {
        method: "POST",
        headers: { authorization: "Bearer " + api.ownerToken, "content-type": "application/json" },
        body: JSON.stringify({ inputDigest: p.inputDigest }),
      });
      assert.ok(approval.ok);
    }
    return action;
  };
}
async function run(mode) {
  const root = await mkdtemp(join(tmpdir(), "snoop-rehearsal-"));
  const retain = process.env.SNOOP_KEEP_REHEARSAL === "1";
  if (retain) console.error("Disposable rehearsal folder", root);
  const resources = [];
  let completed = false;
  let renders, result;
  const errors = [];
  try {
    const midi = coreMidi();
    const tag = "Qualification " + process.pid + " " + mode;
    const out = openVirtualOutput(tag, midi);
    resources.push(() => out.close());
    const gb = await connect();
    resources.push(async () => {
      await gb.client.close();
      await rm(gb.fake.root, { recursive: true, force: true });
    });
    const env = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: root,
      SNOOP_SONGS_DIR: root,
      SNOOP_AKAI_DIR: join(root, "akai"),
      LMMS_WORKSPACE: join(root, "lmms"),
      GARAGEBAND_MCP_DIR: join(root, "garageband"),
      SNOOP_EXACT_PORTS: "1",
    };
    gb.fake.ctx.root = env.GARAGEBAND_MCP_DIR;
    let edited = false;
    gb.fake.ctx.gb.exportSong = async (folder, name) => {
      assert.ok(edited);
      const voices = gb.fake.state.tracks.filter((t) => t.soloed);
      const pcm = Buffer.alloc(RATE * 16 * 4);
      for (const { track } of voices.length ? voices : gb.fake.state.tracks) {
        // Both rendered parts follow the first virtual note after the count-in.
        // Keep the quiet opening in every file, including the null test.
        for (let i = Math.round(0.24 * RATE); i < RATE * 16; i++) {
          const hz = track === 1 ? 220 : i < RATE ? 330 : 440;
          const y = Math.round(700 * Math.sin((2 * Math.PI * hz * i) / RATE));
          for (let offset = i * 4; offset < i * 4 + 4; offset += 2)
            pcm.writeInt16LE(pcm.readInt16LE(offset) + y, offset);
        }
      }
      return saveNew(folder, name, ".wav", wave(pcm));
    };
    const fake = {
      tools: ["gb_open_midi_as_new_project", "gb_export_stems"].map((name) => ({
        name,
        description: name,
        provider: "garageband",
        toolset: "gb.core",
        risk: "write",
        inputSchema: { type: "object" },
        validate: async (q) => q,
        run: (q) => gb.client.call(name, q),
      })),
      async close() {},
    };
    const ports = [fake];
    for (const app of ["akai", "lmms"]) ports.push(await appPort(app, env));
    const host = await createHost({ env, ephemeral: true, ports });
    resources.push(() => host.close());
    const d = host.dispatcher;
    const id = randomBytes(16).toString("hex");
    const origin = mode === "mcp" ? "mcp" : "local";
    const evidence = await mkdtemp(join(root, "proof-"));
    await writeFile(join(evidence, "session.json"), JSON.stringify({ id, mode: origin }));
    const journal = await session(evidence);
    const api = await serveLocal(d, { observe: journal.observe });
    await journal.start(host, api);
    resources.push(() => journal.close());
    resources.push(() => api.close());
    const songId = "eight-bars";
    await seed(root, songId);
    const port = midi.inputs().find((n) => n.includes(tag));
    assert.ok(port);
    const proof = await verifier(root, songId, port);
    const send = mode === "mcp" ? await mcp(api, d, resources) : await studio(api, mode, resources, d);
    let notes;
    for (const [i, op] of operations.entries()) {
      console.error(mode, op);
      const a = await send(op, argsFor(i, songId, port, proof.project));
      if (i === 0) {
        notes = (async () => {
          const start = performance.now() + 240;
          for (let n = 0; n < 32; n++) {
            await wait(Math.max(1, start + n * 500 - performance.now()));
            out.noteOn(0, 48 + (n % 4), 64);
            out.noteOn(1, 60 + (n % 5), 67);
            await wait(180);
            out.noteOff(0, 48 + (n % 4));
            out.noteOff(1, 60 + (n % 5));
          }
        })();
      }
      let r;
      for (let j = 0; j < 1800; j++) {
        r = await d.status(a.id);
        if (!["running", "queued", "awaiting_approval"].includes(r.state)) break;
        await wait(200);
      }
      await notes;
      assert.equal(r.state, "succeeded", op + " " + (r.message ?? r.error ?? r.state));
      let receipt;
      for (let n = 0; n < 60 && !receipt; n++) {
        await wait(100);
        const data = await readFile(join(evidence, a.id + ".receipt.json"), "utf8").catch((e) => {
          if (e.code !== "ENOENT") throw e;
        });
        if (data) receipt = JSON.parse(data);
      }
      assert.equal(receipt?.session, id, "Session journal missing");
      assert.equal(receipt.origin, origin);
      assert.deepEqual(receipt.params, argsFor(i, songId, port, proof.project));
      assert.match(receipt.inputDigest, /^[a-f0-9]{64}$/);
      assert.equal(receipt.modelDigest === null, origin === "mcp");
      assert.ok(receipt.completedAt >= receipt.createdAt);
      assert.equal(receipt.approved, i < 3);
      assert.equal(receipt.inputDigest, a.inputDigest);
      assert.equal(receipt.manifest, typeof r.result.manifest === "string" ? r.result.manifest : null);
      if (i === 3) renders = r.result.result.render.attempts.map((a) => a.check);
      await proof.advance(op, receipt.manifest);
      if (i === 1) {
        gb.fake.state.documents[0].modified = true;
        edited = true;
      }
    }
    result = { mode, kind: "rehearsal", renders, ...(await proof.finish()) };
    completed = true;
  } finally {
    const keep = retain || !completed || renders?.some((r) => !r.verified);
    if (keep && !retain) console.error("Retained rehearsal evidence", root);
    for (const close of resources.reverse()) {
      try {
        await close();
      } catch (e) {
        errors.push(e);
      }
    }
    if (!keep) await rm(root, { recursive: true, force: true });
  }
  if (errors.length) throw new AggregateError(errors, "Rehearsal cleanup failed");
  return result;
}
const modes = process.argv.slice(2);
for (const mode of modes.length ? modes : ["mcp", "openai", "anthropic"]) {
  assert.ok(["mcp", "openai", "anthropic", "apple"].includes(mode));
  console.log(JSON.stringify(await run(mode)));
}
