import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHost, serveLocal } from "@snoop/host";
import { endpoint, modelAdapter, presets, credentials } from "@snoop/models";
import { demoSong } from "@snoop/song";
import { fakeProvider, reply } from "./fixtures/model-api.mjs";

const secret = "test-only-credential-9760";
const model = "studio-test";
const cli = promisify(execFile);
async function fixture(t, extra = {}) {
  const provider = await fakeProvider();
  t.after(() => provider.close());
  const dir = await mkdtemp(join(tmpdir(), "snoop-models-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = [];
  const tools = ["gb_launch", "gb_status", "gb_delete_track"].map((name, i) => ({
    name,
    description: name,
    risk: ["write", "read", "destructive"][i],
    provider: "garageband",
    toolset: "gb.core",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    validate: async (args) => {
      if (Object.keys(args).length) throw new Error("Unexpected input");
      return args;
    },
    run: async () => {
      calls.push(name);
      return {
        project: "local-file-path",
        password: "hidden",
        token: "hidden",
        data: "raw image",
        nested: { apiKey: "secret" },
      };
    },
  }));
  const modelKeys = credentials(true);
  const options = {
    env: { SNOOP_STATE_DIR: dir, SNOOP_SONGS_DIR: dir },
    key: randomBytes(32),
    modelKeys,
    ports: [{ tools, async close() {} }],
    ...extra,
  };
  const host = await createHost(options);
  t.after(() => host.close());
  const handle = (method, path, q) => host.models.handle(method, "/v1/" + path, q);
  const post = (path, q) => handle("POST", path, q);
  const add = (id = "local", protocol = "openai", other = {}) =>
    post("models", { id, model, provider: "custom", protocol, baseUrl: provider.baseUrl, apiKey: secret, ...other });
  const chat = (message, other) => post("chat", { message, ...other });
  const command = (command) => post("commands", { command });
  return { dir, provider, host, options, handle, post, add, chat, command, calls };
}

test("preset destinations, custom origins and API key routing fail closed", async () => {
  for (const [provider, baseUrl] of Object.entries(presets))
    if (provider !== "custom") assert.equal(endpoint({ provider }).baseUrl, baseUrl);
  for (const baseUrl of [
    "http://example.org/v1",
    "http://127.0.0.1.evil.test/v1",
    "file:///tmp/test",
    "https://user:password@api.example/v1",
    "https://api.example/v1?key=x",
    "https://example.org/#x",
  ]) {
    assert.throws(() => endpoint({ provider: "custom", baseUrl }));
  }
  assert.throws(() => endpoint({ provider: "openai", baseUrl: "https://other.example/v1" }));
  assert.throws(() => endpoint({ provider: "ollama", baseUrl: "https://remote.example/v1" }));
  assert.throws(() => modelAdapter(endpoint({ provider: "anthropic" })), /key/);
  for (const provider of ["lm-studio", "ollama", "llama.cpp", "openai", "openrouter", "anthropic"]) {
    const cloud = ["openai", "openrouter", "anthropic"].includes(provider);
    const adapter = modelAdapter(endpoint({ provider }), cloud ? secret : undefined, async (url, opts) => {
      assert.equal(url, presets[provider] + (provider === "anthropic" ? "/messages" : "/chat/completions"));
      assert.equal(opts.redirect, "error");
      assert.equal(opts.headers.authorization, cloud && provider !== "anthropic" ? "Bearer " + secret : undefined);
      assert.equal(opts.headers["x-api-key"], provider === "anthropic" ? secret : undefined);
      return Response.json(reply(provider === "anthropic", "ok"));
    });
    assert.equal((await adapter.complete(model, "test", [{ role: "user", text: "Hello" }])).text, "ok");
  }
});

for (const protocol of ["openai", "anthropic"])
  test(protocol + " completes a real HTTP probe, tool call, tool result and follow-up", async (t) => {
    const { provider, add, chat, post, host, calls } = await fixture(t);
    const models = await post("models/discover", {
      provider: "custom",
      baseUrl: provider.baseUrl,
      protocol,
      apiKey: secret,
    });
    assert.deepEqual(models.models, ["music-model", "test-model"]);
    const p = await add("studio", protocol);
    assert.equal(p.mode, "tools");
    assert.equal(p.hasKey, true);
    assert.equal(JSON.stringify(p).includes(secret), false);
    assert.equal(provider.log.length, 3);
    assert.equal((await host.dispatcher.receipts()).length, 0);
    const res = await chat("What can Snoop do?");
    assert.equal(res.text, "Checked.");
    assert.equal(res.receipts.length, 1);
    assert.equal(res.receipts[0].operation, "snoop_capabilities");
    const { headers, body, path } = provider.log.at(-1);
    const last = body.messages.at(-1);
    if (protocol === "anthropic") {
      assert.equal(path, "/v1/messages");
      assert.equal(headers["x-api-key"], secret);
      assert.equal(headers["anthropic-version"], "2023-06-01");
      assert.ok(body.system);
      assert.equal(body.tools[0].input_schema.type, "object");
      assert.equal(last.role, "user");
      assert.equal(last.content[0].type, "tool_result");
      assert.equal(last.content[0].tool_use_id, "call_1");
    } else {
      assert.equal(path, "/v1/chat/completions");
      assert.equal(headers.authorization, "Bearer " + secret);
      assert.equal(body.messages[0].role, "system");
      assert.equal(body.tools[0].function.parameters.type, "object");
      assert.equal(last.role, "tool");
      assert.equal(last.tool_call_id, "call_1");
    }
    const action = await chat("Launch GarageBand", { conversationId: res.conversationId, tools: ["gb_launch"] });
    assert.equal(action.stop, "awaiting_approval");
    assert.equal(action.receipts[0].risk, "write");
    assert.equal(
      provider.log.at(-1).body.messages.find((m) => m.content === "Checked.")?.role ??
        provider.log.at(-1).body.messages.at(-2).role,
      "assistant",
    );
    assert.deepEqual(calls, []);
    const a = action.receipts[0];
    assert.equal((await host.dispatcher.approve(a.id, a.inputDigest)).state, "succeeded");
    assert.deepEqual(calls, ["gb_launch"]);
  });

test("unsupported, malformed or inaccurate probes leave chat available without any actions", async (t) => {
  const { provider, add, chat, calls, host } = await fixture(t);
  for (const mode of ["unsupported", "wrong-argument", "wrong-result", "malformed", "text"]) {
    provider.config.probe = mode;
    const p = await add(mode);
    assert.equal(p.mode, "chat-only");
    provider.config.answer = ({ claude }) => reply(claude, "/call gb_launch {}");
    const response = await chat("Please act", { profile: mode });
    assert.equal(response.text, "/call gb_launch {}");
    assert.equal(provider.log.at(-1).body.tools, undefined);
    provider.config.answer = ({ call }) => call("gb_launch");
    const injected = await chat("Please act", { profile: mode, tools: ["gb_launch"] });
    assert.equal(injected.stop, "invalid_tool_request");
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(await host.dispatcher.receipts(), []);
});

test("a failed re-probe revokes capabilities, successful re-probe restores them, secrets stay out of SQLite", async (t) => {
  const { provider, add, host, options, dir, post, handle } = await fixture(t);
  await add();
  await assert.rejects(add(), /already exists/);
  await add("two", "anthropic");
  await post("models/two/select", {});
  provider.config.probe = "unauthorized";
  await assert.rejects(
    post("models/two/probe", {}),
    (e) => e.message.includes("401") && !e.message.includes("private"),
  );
  const result = await handle("GET", "models");
  assert.equal(result.active, "two");
  assert.equal(result.profiles[1].mode, "chat-only");
  assert.ok(!JSON.stringify(result).includes(secret));
  provider.config.probe = "normal";
  assert.equal((await post("models/two/probe", {})).mode, "tools");
  await host.close();
  const bytes = await readFile(join(dir, "host.sqlite"));
  assert.equal(bytes.includes(secret), false);
  assert.equal(bytes.includes(model), false);
  const next = await createHost(options);
  t.after(() => next.close());
  const saved = await next.models.handle("GET", "/v1/models");
  assert.equal(saved.active, "two");
  assert.equal((await next.models.handle("POST", "/v1/chat", { message: "Hi" })).text, "Hello.");
  await next.models.handle("DELETE", "/v1/models/two");
  assert.equal((await next.models.handle("GET", "/v1/models")).active, null);
  await assert.rejects(next.models.handle("POST", "/v1/chat", { message: "Hi" }), /Select/);
});

test("only complete, validated tool batches run, with no cross-profile history or policy bypass", async (t) => {
  const { add, provider, chat, host, post } = await fixture(t);
  await add();
  await add("other");
  const { conversationId } = await chat("hello");
  await assert.rejects(chat("different model", { conversationId, profile: "other" }), /conversation/);
  await assert.rejects(chat("Hello", { tools: ["snoop_approve"] }), /disabled/);
  for (const mode of ["partial", "invalid", "repeat-id", "truncated", "approval"]) {
    provider.config.answer = ({ claude }) => {
      const r = reply(claude, "", [
        { id: "one", name: "gb_status", args: {} },
        {
          id: mode === "repeat-id" ? "one" : "two",
          name: mode === "approval" ? "snoop_approve" : "gb_launch",
          args: mode === "invalid" ? { bad: true } : {},
        },
      ]);
      if (mode === "partial") r.choices[0].message.tool_calls[1].function.arguments = "{";
      if (mode === "truncated") r.choices[0].finish_reason = "length";
      return r;
    };
    const r = await chat("act", { tools: ["gb_status", "gb_launch"] });
    assert.equal(r.stop, "invalid_tool_request");
    assert.equal((await host.dispatcher.receipts()).length, 0);
    assert.equal((await host.models.handle("GET", "/v1/models")).profiles[0].mode, "chat-only");
    await post("models/local/probe", {});
  }
});

test("search exposes registered operations, result disclosure is scoped and repeated calls stop", async (t) => {
  const { provider, chat, add, calls } = await fixture(t);
  await add("safe", "openai", { shareResults: false });
  await add("local");
  for (const profile of ["safe", "local"]) {
    let step = 0;
    provider.config.answer = ({ call, body, claude }) => {
      if (step++ === 0) return call("snoop_search_tools", { query: "gb_status" }, "one");
      if (step === 2) {
        assert.ok(body.tools.some((t) => t.function.name === "gb_status"));
        return call("gb_status", {}, "two");
      }
      return reply(claude, "status complete");
    };
    const response = await chat("Check status", { profile });
    assert.equal(response.text, "status complete");
    const submitted = JSON.stringify(provider.log.at(-1).body);
    assert.equal(submitted.includes("local-file-path"), profile === "local");
    assert.ok(!submitted.includes("hidden") && !submitted.includes("raw image"));
  }
  let i = 0;
  provider.config.answer = ({ call }) => call("gb_status", {}, "id" + ++i);
  assert.equal((await chat("Repeat", { tools: ["gb_status"] })).stop, "duplicate");
  assert.equal(calls.length, 3);
});

test("owner-only endpoints and installed CLI share the same model and command session", async (t) => {
  const { host, provider, dir, calls } = await fixture(t);
  const api = await serveLocal(host.dispatcher);
  t.after(() => api.close());
  for (const [path, method] of [
    ["models", "GET"],
    ["models", "POST"],
    ["models/discover", "POST"],
    ["models/test", "DELETE"],
    ["models/test/select", "POST"],
    ["models/test/probe", "POST"],
    ["chat", "POST"],
    ["commands", "POST"],
  ]) {
    const r = await fetch(api.url + "/v1/" + path, {
      method,
      headers: { authorization: "Bearer " + api.mcpToken, "content-type": "application/json" },
    });
    assert.equal(r.status, 403);
  }
  assert.equal(provider.log.length, 0);
  const run = async (args, input) => {
    const task = cli(process.execPath, [join(import.meta.dirname, "../packages/host/dist/cli.js"), ...args], {
      env: { PATH: process.env.PATH, HOME: dir, SNOOP_PORT: String(api.port), SNOOP_LOCAL_TOKEN: api.ownerToken },
    });
    task.child.stdin.end(input);
    return JSON.parse((await task).stdout);
  };
  const config = { id: "cli", provider: "custom", baseUrl: provider.baseUrl, model };
  assert.equal((await run(["models", "add", JSON.stringify(config), "--key-stdin"], secret)).mode, "tools");
  assert.equal((await run(["models", "list"])).active, "cli");
  assert.equal((await run(["chat", "What can Snoop do?"])).text, "Checked.");
  assert.equal((await run(["command", "/call", "gb_launch", "{}"])).state, "awaiting_approval");
  assert.deepEqual(calls, []);
  assert.equal((await run(["models", "remove", "cli"])).removed, true);
  assert.equal((await run(["chat", "/songs"])).mode, "command");
});

test("model-free commands apply a revision and export MIDI without a key, model or provider request", async (t) => {
  const { command, provider, chat, host } = await fixture(t);
  assert.equal((await chat("/help")).mode, "command");
  assert.equal((await command("/tools gb_status")).length, 1);
  assert.equal((await command("/schema plan")).name, "snoop_plan");
  assert.deepEqual((await command("/songs")).result, []);
  const song = demoSong();
  const plan = await command("/plan " + JSON.stringify({ song }));
  async function wait(ticket) {
    for (let i = 0; ticket.state === "running" && i < 300; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      ticket = (await command("/status " + ticket.id)).result;
    }
    assert.equal(ticket.state, "succeeded", JSON.stringify(ticket));
    return ticket.result;
  }
  const revision = await wait(await command("/apply " + plan.result.planId));
  assert.equal(revision.revision, 1);
  const ref = { songId: song.id, revision: 1 };
  assert.equal((await command("/inspect " + JSON.stringify(ref))).result.song.title, song.title);
  const exported = await wait(await command("/export " + JSON.stringify({ ...ref, format: "midi" })));
  assert.equal((await readFile(exported.sequence)).toString("ascii", 0, 4), "MThd");
  assert.equal((await command("/send garageband " + JSON.stringify(ref))).state, "awaiting_approval");
  for (const text of [
    "/call snoop_approve {}",
    "/models add {}",
    "/call gb_launch null",
    "/send unsupported {}",
    "/apply not-a-plan",
    "/call gb_launch {bad}",
  ]) {
    await assert.rejects(command(text));
  }
  assert.equal((await host.dispatcher.receipts()).filter((t) => t.state === "awaiting_approval").length, 1);
  assert.equal(provider.log.length, 0);
});

test("provider failures never leak secrets, redirect credentials or silently retry", async () => {
  const target = endpoint({ provider: "openai" });
  for (const [status, body] of [
    [401, secret],
    [429, "private"],
    [302, "moved"],
    [200, secret],
    [200, "x".repeat(2 * 1024 * 1024)],
  ]) {
    let attempts = 0;
    const client = modelAdapter(target, secret, async (_, init) => {
      assert.equal(init.redirect, "error");
      attempts++;
      return Response.json(reply(false, body), { status });
    });
    await assert.rejects(
      client.complete(model, "test", [{ role: "user", text: "Hello" }]),
      (e) => !e.message.includes(secret) && !e.message.includes("private"),
    );
    assert.equal(attempts, 1);
  }
  const failing = modelAdapter(target, secret, async () => {
    throw new Error(secret);
  });
  await assert.rejects(failing.discover(), (e) => !e.message.includes(secret));
});

test("a model cannot change its own permissions or continue after a write or a pending approval", async (t) => {
  const { add, provider, chat, calls, host } = await fixture(t);
  await add();
  provider.config.answer = ({ claude }) =>
    reply(claude, "", [
      { id: "one", name: "gb_delete_track", args: {} },
      { id: "two", name: "gb_status", args: {} },
    ]);
  const r = await chat("delete", { tools: ["gb_delete_track", "gb_status"] });
  assert.equal(r.receipts.length, 1);
  assert.equal(r.receipts[0].state, "awaiting_approval");
  assert.equal(r.receipts[0].risk, "destructive");
  assert.equal((await host.dispatcher.receipts()).length, 1);
  assert.equal(calls.length, 0);
  provider.config.answer = ({ call }) => call("gb_launch");
  const disabled = await chat("Try an action", { tools: [] });
  assert.equal(disabled.stop, "invalid_tool_request");
  assert.equal((await host.dispatcher.receipts()).length, 1);
});

test("bounded agent loop stops unique requests, and close cancels a blocked network turn", async (t) => {
  const { add, chat, provider, host } = await fixture(t);
  await add();
  let n = 0;
  provider.config.answer = ({ call }) => call("snoop_search_tools", { query: "tools" + ++n }, "q" + n);
  assert.equal((await chat("keep looking")).stop, "limit");
  assert.equal(n, 6);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  provider.config.answer = async ({ claude }) => {
    entered.resolve();
    await release.promise;
    return reply(claude, "hi");
  };
  const turn = chat("Wait");
  const stopped = assert.rejects(turn, /cancelled/);
  await entered.promise;
  await assert.rejects(chat("race"), /already in progress/);
  await host.close();
  release.resolve();
  await stopped;
});
