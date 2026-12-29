import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { credentials } from "@snoop/models";
import { wave, RATE } from "@snoop/song";
import { Music } from "../packages/host/dist/music.js";
import { authorize, settings, generation, generate, verifyEngine, origin } from "../packages/host/dist/generators.js";

const signal = () => AbortSignal.timeout(9000);
const hash = (b) => createHash("sha256").update(b).digest("hex");
const paid = (provider = "lyria-4", extra = {}) =>
  settings.parse({
    provider,
    reviewedTerms: true,
    apiKey: "mock-only-key",
    maxCents: 30,
    requestCents: 20,
    ...extra,
  });
const job = (provider = "ace-step", extra = {}) =>
  generation.parse({
    requestId: randomUUID(),
    provider,
    seconds: provider === "lyria-4" ? 60 : 20,
    prompt: "fixture",
    destination: origin(provider),
    costLimitCents: 0,
    ...extra,
  });
const tool = (m, name, args = {}) =>
  m
    .tools()
    .find((t) => t.name === "snoop_music_" + name)
    .run(args);
const endpoint = "https://gpu.example.test";
async function isolated(t, render) {
  const root = await mkdtemp(join(tmpdir(), "snoop-test-workers-"));
  const m = new Music(root, credentials(true), "test", render);
  t.after(async () => {
    await m.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, m };
}
async function silentClip(root) {
  const id = randomUUID(),
    dir = join(root, ".music", id);
  await mkdir(dir, { recursive: true });
  const data = wave(Buffer.alloc(RATE * 4));
  const sha256 = hash(data);
  await writeFile(join(dir, "take.wav"), data);
  await writeFile(
    join(dir, "job.json"),
    JSON.stringify({
      id,
      provider: "ace-step",
      created: Date.now(),
      state: "complete",
      sha256,
      costLimitCents: 0,
      requestDigest: "fixture",
    }),
  );
  return { id, sha256, start: 0, end: 1 };
}
test("paid GPU estimates enforce both sides of the approved range for every private worker", () => {
  for (const p of ["ace-step", "yue2", "heartmula", "diffrhythm2", "musicgen"]) {
    const c = paid(p, { endpoint });
    for (const cents of [0, 19, 31])
      assert.throws(() => authorize(job(p, { destination: endpoint, costLimitCents: cents }), c), /cost limit/);
    authorize(job(p, { destination: endpoint, costLimitCents: 20 }), c);
  }
});
test("queue serializes jobs, cancellation before dispatch skips the worker and approval changes block queued jobs", async (t) => {
  const hold = Promise.withResolvers();
  const calls = [];
  const { m } = await isolated(t, async (q) => {
    calls.push(q.requestId);
    await hold.promise;
    throw Error("intentional");
  });
  m.configure({ provider: "ace-step" });
  const a = await m.start(job()),
    b = await m.start(job()),
    c = await m.start(job());
  assert.equal(b.state, "queued");
  assert.equal((await m.status(c.id)).position, 3);
  assert.deepEqual(calls, [a.id]);
  const stopped = await tool(m, "cancel", { id: b.id });
  assert.equal(stopped.state, "cancelled");
  assert.match(stopped.message, /before dispatch/);
  m.configure({ provider: "ace-step", endpoint: "http://localhost:8008" });
  hold.resolve();
  await m.tail;
  assert.equal((await m.status(c.id)).state, "failed");
  assert.deepEqual(calls, [a.id]);
});
test("a reviewed off-Mac reference is tied to destination, UUID, digest and exact selection", async (t) => {
  const c = paid();
  let uploads = 0;
  const { root, m } = await isolated(t, async (_q, _c, _s, ref) => {
    uploads++;
    assert.equal(ref.length, 44 + RATE * 4);
    throw Error("no response");
  });
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, origin(c.provider) + "/v1beta/models/lyria-4");
    assert.equal(init.redirect, "error");
    assert.equal(init.body, undefined);
    return Response.json({ name: "models/lyria-4", supportedGenerationMethods: ["generateContent"] });
  });
  m.configure(c);
  const reference = await silentClip(root);
  const q = job("lyria-4", { costLimitCents: 20, reference, instrumentalReference: true });
  const { provider, destination, requestId } = q;
  await assert.rejects(m.start(q), /connection check/);
  assert.ok((await tool(m, "check", { provider, destination })).verified);
  const approval = { provider, destination, requestId, reference, instrumentalReference: true };
  await assert.rejects(m.start(q), /Separate approval/);
  await assert.rejects(tool(m, "authorize_reference", { ...approval, destination: endpoint }), /destination/);
  await assert.rejects(tool(m, "authorize_reference", { ...approval, instrumentalReference: false }), /eligible/);
  await tool(m, "authorize_reference", approval);
  assert.equal((await tool(m, "reference_status", approval)).approved, true);
  assert.equal(
    (await tool(m, "reference_status", { ...approval, reference: { ...reference, start: 0.2 } })).approved,
    false,
  );
  await assert.rejects(m.start({ ...q, requestId: randomUUID() }), /Separate approval/);
  await m.start(q);
  await m.tail;
  assert.equal(uploads, 1);
  await assert.rejects(m.start({ ...q, requestId: randomUUID() }), /possible charges/);
  await assert.rejects(m.start({ ...q, requestId: randomUUID(), repeatOf: requestId }), /possible charges/);
  await tool(m, "check", { provider, destination, job: requestId, history: "owner reviewed fixture reference" });
  assert.equal((await m.status(requestId)).reconciliation.outcome, "owner checked");
  const usage = await tool(m, "usage", { provider });
  assert.equal(usage.uncertain, 1);
  assert.equal(usage.reportedCents, null);
  assert.equal(usage.estimatedCents, 20);
  assert.equal(usage.requests, 1);
  assert.equal((await tool(m, "reference_status", approval)).approved, false);
  assert.equal((await m.status(requestId)).state, "unknown_outcome");
  const file = await readFile(join(root, ".music", requestId, "job.json"), "utf8");
  assert.ok(!file.includes(c.apiKey) && !file.includes(q.prompt));
  await tool(m, "favorite", { id: reference.id, favorite: true });
  assert.equal((await m.status(reference.id)).favorite, true);
  assert.equal((await m.clip(reference)).sha256, reference.sha256);
});
test("Provider reconciliation resumes a pending task by ID without submitting or storing its prompt", async (t) => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const { root, m } = await isolated(t, async (_q,_c,_s,_ref,_fetch,progress) => {
    await progress({stage:"processing",referenceId:"task-94"});
    started.resolve(); await release.promise; throw Error("interrupted");
  });
  m.configure({ provider: "ace-step" });
  const q = job();
  await m.start(q); await started.promise;
  const stored = JSON.parse(await readFile(join(root,".music",q.requestId,"job.json"),"utf8"));
  assert.equal(stored.referenceId,"task-94");
  release.resolve(); await m.tail;
  let calls = 0;
  t.mock.method(globalThis,"fetch",async (url,opts)=>{
    assert.equal(url,q.destination+"/query_result");
    assert.deepEqual(JSON.parse(opts.body),{task_id_list:["task-94"]});
    calls++;
    return Response.json({data:[{task_id:"task-94",status:calls===1?0:2}]});
  });
  const args = {job:q.requestId,provider:q.provider,destination:q.destination};
  assert.equal((await tool(m,"check",args)).reconciliation.outcome,"processing");
  assert.equal((await tool(m,"check",args)).reconciliation.outcome,"failed");
  assert.equal(calls,2);
  assert.equal((await m.status(q.requestId)).state,"failed");
});
test("Lyria request binds the approved bytes and never follows a redirect", async () => {
  const bytes = Buffer.from("mock clip"),
    c = paid(),
    q = job("lyria-4", {
      costLimitCents: 20,
      reference: { id: randomUUID(), sha256: hash(bytes) },
      instrumentalReference: true,
    });
  let calls = 0;
  const send = async (_url, args) => {
    calls++;
    const parts = JSON.parse(args.body).contents[0].parts;
    assert.equal(parts[1].inlineData.data, bytes.toString("base64"));
    assert.equal(args.redirect, "error");
    return Response.json({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/wav", data: "YQ==" } }] } }],
    });
  };
  await assert.rejects(generate(q, c, signal(), Buffer.from("other"), send), /Reference bytes/);
  await generate(q, c, signal(), bytes, send);
  assert.equal(calls, 1);
});
test("each owner-hosted runtime must report the expected identity, input types, capacity and request id", async () => {
  for (const [provider, runtime] of Object.entries({
    musicgen: "AudioCraft",
    heartmula: "HeartMuLa",
    diffrhythm2: "DiffRhythm2",
    yue2: "YuE2",
  })) {
    const c = paid(provider, { endpoint });
    const data = {
      protocol: "snoop.music/1",
      ready: true,
      model: provider,
      runtime,
      version: "1.0",
      license: "fixture",
      inputs: ["text", "lyrics"],
      output: "wav",
      maxSeconds: 30,
      cancellable: true,
      hardware: {
        acceleration: "cuda",
        availableMemoryMiB: 2000,
        requiredMemoryMiB: 1000,
        availableStorageMiB: 300,
        requiredStorageMiB: 20,
      },
    };
    await assert.rejects(
      verifyEngine(c, signal(), async () => Response.json({ ...data, runtime: "wrong" })),
      /Connection/,
    );
    await assert.rejects(
      verifyEngine(c, signal(), async () =>
        Response.json({ ...data, hardware: { ...data.hardware, availableStorageMiB: 1 } }),
      ),
      /Connection/,
    );
    const check = await verifyEngine(c, signal(), async (url, init) => {
      assert.equal(url, endpoint + "/v1/music/capabilities?model=" + provider);
      assert.equal(init.headers.authorization, "Bearer mock-only-key");
      return Response.json(data);
    });
    const q = job(provider, { destination: endpoint, costLimitCents: 20, genre: "test", mood: "fixture" });
    const usage = [];
    const out = await generate(
      q,
      c,
      signal(),
      undefined,
      async (url, init) => {
        assert.equal(url, endpoint + "/v1/music");
        const input = JSON.parse(init.body);
        assert.equal(input.runtime, runtime);
        assert.equal(input.model, provider);
        assert.equal(input.instrumental, true);
        assert.match(input.prompt, /test/);
        return new Response("stub", {
          headers: { "x-snoop-request-id": input.requestId, "x-snoop-billed-cents": "3" },
        });
      },
      (e) => usage.push(e),
      check,
    );
    assert.equal(usage.at(-1).usage.billedCents, 3);
    assert.equal(out.toString(), "stub");
    const abort = new AbortController();
    const attempts = [];
    await assert.rejects(
      generate(
        q,
        c,
        abort.signal,
        undefined,
        async (url, init) => {
          attempts.push(init.method);
          if (init.method === "POST") {
            abort.abort();
            throw Error("aborted");
          }
          assert.equal(url, endpoint + "/v1/music/" + q.requestId);
          return new Response(null, { headers: { "x-snoop-cancelled": q.requestId } });
        },
        (e) => usage.push(e),
        check,
      ),
      /aborted/,
    );
    assert.deepEqual(attempts, ["POST", "DELETE"]);
    assert.equal(usage.at(-1).cancelConfirmed, true);
  }
});
test("official connector invokes only a reviewed and freshly discovered prompt tool", async () => {
  const c = paid("suno", { sunoTool: "create_song" });
  let changed = false;
  let invoked = 0;
  const mock = async (url, init) => {
    assert.equal(url, "https://api.suno.com/mcp");
    assert.equal(init.headers.Authorization, "Bearer mock-only-key");
    assert.equal(init.redirect, "error");
    const rpc = JSON.parse(init.body);
    const reply = (result) => Response.json({ jsonrpc: "2.0", id: rpc.id, result });
    switch (rpc.method) {
      case "initialize":
        return reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} } });
      case "notifications/initialized":
        return new Response(null, { status: 202 });
      case "tools/list":
        return reply({
          tools: ["delete_song", "create_song"].map((name) => ({
            name,
            inputSchema: {
              type: "object",
              properties: { prompt: { type: "string" } },
              required: changed ? ["other"] : ["prompt"],
            },
          })),
        });
      case "tools/call":
        assert.equal(rpc.params.name, c.sunoTool);
        invoked++;
        return reply({ structuredContent: { id: "library-1" } });
      default:
        throw Error("unexpected method");
    }
  };
  const check = await verifyEngine(c, signal(), mock);
  assert.deepEqual(check.tools, ["create_song"]);
  const args = [job("suno", { costLimitCents: 20 }), c, signal(), undefined, mock, () => {}, check];
  assert.equal((await generate(...args)).length, 0);
  changed = true;
  await assert.rejects(generate(...args), /changed/);
  assert.equal(invoked, 1);
});
test("ACE-Step readiness checks health and a loaded 1.5 model", async () => {
  const c = settings.parse({ provider: "ace-step" });
  const get = (name) => async (url) =>
    Response.json({
      data: url.endsWith("/health")
        ? { status: "ok", service: "ACE-Step API", version: "1.0" }
        : { models: [{ name }], default_model: name },
    });
  assert.equal((await verifyEngine(c, signal(), get("acestep-v15-turbo"))).runtime, "acestep-v15-turbo");
  await assert.rejects(verifyEngine(c, signal(), get("other")), /Connection/);
});
test("Stability waits on the same job and accepts only approved audio, while ElevenLabs uses a separate key and usage report", async () => {
  const c = paid("stable-audio");
  const account = await verifyEngine(c, signal(), async (url) => {
    assert.equal(url, "https://api.stability.ai/v1/user/balance");
    return Response.json({ credits: 20 });
  });
  assert.equal(account.scope, "account");
  const posted = [];
  const events = [];
  const audio = await generate(
    job("stable-audio", { costLimitCents: 20 }),
    c,
    signal(),
    undefined,
    async (url, init) => {
      posted.push(url);
      if (posted.length === 1) {
        assert.equal(init.method, "POST");
        assert.equal(init.body.get("duration"), "20");
        assert.equal(init.headers.authorization, "Bearer mock-only-key");
        return Response.json({ id: "test" }, { status: 202 });
      }
      assert.equal(url, "https://api.stability.ai/v2beta/audio/results/test");
      if (posted.length === 2) return new Response("", { status: 202 });
      return new Response("stub", { headers: { "finish-reason": "SUCCESS" } });
    },
    (e) => events.push(e),
    account,
    async () => {},
  );
  assert.equal(audio.toString(), "stub");
  assert.equal(posted.length, 3);
  assert.equal(events[1].referenceId, "test");
  const eleven = paid("elevenlabs");
  const user = await verifyEngine(eleven, signal(), async (url) => {
    assert.equal(url, "https://api.elevenlabs.io/v1/user");
    return Response.json({ user_id: "private-user-id" });
  });
  assert.ok(!JSON.stringify(user).includes("private-user-id"));
  await generate(
    job("elevenlabs", { costLimitCents: 20 }),
    eleven,
    signal(),
    undefined,
    async (url, init) => {
      assert.equal(url, "https://api.elevenlabs.io/v1/music");
      assert.equal(init.headers["xi-api-key"], "mock-only-key");
      assert.equal(JSON.parse(init.body).music_length_ms, 20000);
      return new Response("stub", { headers: { "character-cost": "42" } });
    },
    (e) => events.push(e),
    user,
  );
  assert.equal(events.at(-1).usage.characters, 42);
});
test("Udio stays a guided handoff and never sends a request", async () => {
  const c = paid("udio");
  const calls = [];
  await assert.rejects(
    generate(job("udio", { costLimitCents: 20 }), c, signal(), undefined, async () => calls.push(1)),
    /Configure/,
  );
  assert.deepEqual(calls, []);
});
