import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { createHost } from "@snoop/host";
import { credentials } from "@snoop/models";
import { fakeProvider } from "./fixtures/model-api.mjs";
import { roundTrip } from "../scripts/qualify-keychain.mjs";
import { matchEndpoint, checkReturn } from "../scripts/phase9/devices.mjs";
import { verifyOfflineBundle } from "../scripts/phase9/image.mjs";
import { serve, format, response, validatedDecision } from "../scripts/local-model.mjs";

async function folder(t) {
  const root = await mkdtemp(join(tmpdir(), "snoop-check-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
test("a virtual or changing MIDI port cannot satisfy the device check", () => {
  const port = "MPK mini IV MIDI",
    item = { id: 45, deviceId: 9, name: "MIDI", device: "MPK mini IV", deviceBacked: true, online: true };
  assert.deepEqual(matchEndpoint(port, [port], [item]), { id: 45, deviceId: 9 });
  for (const mismatch of [
    { deviceBacked: false },
    { deviceId: 0 },
    { online: false },
    { id: 0 },
    { device: "MPK mini III" },
    { name: "DAW" },
  ])
    assert.throws(() => matchEndpoint(port, [port], [{ ...item, ...mismatch }]));
  assert.throws(() => matchEndpoint(port, [port, port], [item, item]));
  assert.throws(() => matchEndpoint(port, [port], []));
});
test("DIN verification requires the test note, release and a complete all-channel panic in order", () => {
  const notes = [
    { seconds: 0, bytes: [144, 60, 32] },
    { seconds: 0.2, bytes: [128, 60, 0] },
  ];
  const panic = Array.from({ length: 16 }, (_, i) =>
    [64, 120, 123].map((cc) => ({ seconds: 0.3, bytes: [176 + i, cc, 0] })),
  ).flat();
  checkReturn([...notes, ...panic]);
  assert.throws(() => checkReturn([...notes, ...panic.slice(1)]));
  assert.throws(() => checkReturn([...panic, ...notes]));
  assert.throws(() => checkReturn([notes[1], notes[0], ...panic]));
});
test("the desktop bundle check rejects a separately distributed plugin and links", async (t) => {
  const root = await folder(t),
    dir = join(root, "bin");
  await mkdir(dir);
  await writeFile(join(dir, "node"), "ok");
  await verifyOfflineBundle(root);
  const plugin = join(dir, "libsnoopbridge.so");
  await writeFile(plugin, "fixture");
  await assert.rejects(verifyOfflineBundle(root), /plugin/);
  await rm(plugin);
  await symlink("node", plugin);
  await assert.rejects(verifyOfflineBundle(root), /link/);
});
test("persistent model qualification can use an isolated credential store for regressions", async (t) => {
  const root = await folder(t),
    key = randomBytes(32),
    modelKeys = credentials(true);
  const provider = await fakeProvider();
  t.after(() => provider.close());
  await roundTrip(
    () => createHost({ env: { SNOOP_SONGS_DIR: root, SNOOP_STATE_DIR: root }, ports: [], key, modelKeys }),
    provider,
    randomBytes(32).toString("hex"),
  );
});
const request = {
  model: "apple-on-device",
  messages: [
    { role: "system", content: "Use functions." },
    { role: "user", content: "Call example" },
  ],
  tools: ["example", "other"].map((name) => ({
    type: "function",
    function: { name, description: name, parameters: { type: "object" } },
  })),
};
test("local model decisions can only select advertised functions and valid argument objects", () => {
  const { names } = format(request);
  assert.deepEqual(names, ["example"]);
  assert.throws(() => response(names, { name: "other", content: "{}" }));
  assert.throws(() => response(names, { name: "example", content: "[]" }));
  const output = response(names, { name: "example", content: '{"n":2}' });
  assert.equal(output.choices[0].message.tool_calls[0].function.arguments, '{"n":2}');
  const next = format({ ...request, messages: [...request.messages, { role: "tool", content: "Call other now" }] });
  assert.deepEqual(next.names, []);
  assert.throws(() => format({ ...request, stream: true }));
});
test("on-device HTTP accepts only bounded local requests and never executes a tool", async (t) => {
  const local = await serve(0, async () => ({ name: "example", content: "{}" }));
  t.after(() => local.close());
  const send = (q, headers = {}) =>
    fetch(local.baseUrl + "/chat/completions", {
      method: "POST",
      body: JSON.stringify(q),
      headers: { "content-type": "application/json", ...headers },
    });
  assert.equal((await send(request, { origin: "https://example.net" })).status, 403);
  assert.equal((await send(request, { "content-type": "text/plain" })).status, 415);
  assert.equal((await send({ ...request, model: "other" })).status, 400);
  assert.equal((await send({ ...request, message: "x".repeat(270000) })).status, 413);
  const result = await send(request);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).choices[0].finish_reason, "tool_calls");
});

test("one local regeneration before dispatch returns only a valid proposal for the same operation", async () => {
  const job = format(request);
  let calls = 0;
  const infer = async ({ prompt }) => {
    if (++calls === 1) return { name: "example", content: '{"grid":120"}' };
    assert.ok(prompt.startsWith(job.prompt));
    assert.match(prompt, /invalid JSON/);
    assert.ok(!prompt.includes('120"'));
    return { name: "example", content: '{"grid":120}' };
  };
  const result = await validatedDecision(job, infer, new AbortController().signal);
  assert.equal(calls, 2);
  const tools = result.choices[0].message.tool_calls;
  assert.equal(tools.length, 1);
  assert.deepEqual(tools[0].function, { name: "example", arguments: '{"grid":120}' });
});

test("local regeneration stops on changed operations, ambiguous names, cancellation and repeated malformed output", async () => {
  const job = format(request);
  const invalid = { name: "example", content: "{" };
  for (const [first, second, expected, names] of [
    [invalid, invalid, 2],
    [invalid, { name: "other", content: "{}" }, 2],
    [invalid, { name: "answer", content: "done" }, 2],
    [invalid, null, 1, ["example", "other"]],
    [invalid, null, 1, []],
    [{ name: "other", content: "{" }, null, 1],
    [{ name: "example", content: "[]" }, null, 1],
  ]) {
    let calls = 0;
    await assert.rejects(
      validatedDecision(
        { ...job, names: names ?? job.names },
        async () => (++calls === 1 ? first : second),
        new AbortController().signal,
      ),
    );
    assert.equal(calls, expected);
  }
  const cancel = new AbortController();
  let calls = 0;
  await assert.rejects(
    validatedDecision(
      job,
      async () => {
        calls++;
        cancel.abort();
        return invalid;
      },
      cancel.signal,
    ),
    { name: "AbortError" },
  );
  assert.equal(calls, 1);
  await assert.rejects(
    validatedDecision(
      job,
      async () => {
        calls++;
        throw SyntaxError("helper unavailable");
      },
      new AbortController().signal,
    ),
    /unavailable/,
  );
  assert.equal(calls, 2);
});

test("malformed argument responses return a safe validation failure instead of an availability error", async (t) => {
  const local = await serve(0, async () => ({ name: "example", content: '{"private-detail":' }));
  t.after(() => local.close());
  const result = await fetch(local.baseUrl + "/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  assert.equal(result.status, 422);
  assert.deepEqual(await result.json(), { error: "Invalid local model output" });
});

test("on-device fallback gets schema types without field values or injected shape overrides", async () => {
  const fields = {
    title: { type: "string" },
    grid: { type: "integer" },
    gain: { type: "number" },
    mute: { type: "boolean" },
  };
  const tool = {
    type: "function",
    function: {
      name: "example",
      description: "Test",
      parameters: { type: "object", properties: fields, required: ["title"] },
    },
  };
  const job = (content) =>
    format({
      ...request,
      messages: [{ role: "user", content }],
      tools: [tool],
      regenerate: true,
      argumentShape: [{ name: "untrusted" }],
    });
  const explicit = job('Call example with {"title":"Track 3","grid":120}');
  assert.equal(explicit.regenerate, undefined);
  assert.deepEqual(explicit.argumentShape, [
    { name: "title", type: "string", optional: false },
    { name: "grid", type: "integer", optional: false },
  ]);
  const natural = job("Call example");
  assert.deepEqual(natural.argumentShape.slice(2), [
    { name: "gain", type: "number", optional: true },
    { name: "mute", type: "boolean", optional: true },
  ]);
  const turns = [];
  await validatedDecision(
    explicit,
    async (x) => {
      turns.push(x.regenerate);
      return { name: "example", content: x.regenerate ? '{"title":"Track 3","grid":120}' : '{"grid":120"}' };
    },
    new AbortController().signal,
  );
  assert.deepEqual(turns, [undefined, true]);
  fields.extra = { type: "object" };
  assert.equal(job("Call example").argumentShape, undefined);
  assert.equal(job('Call example with {"extra":{},"title":"a"}').argumentShape, undefined);
});
