import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdir, mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { wave, RATE } from "@snoop/song";
import { evaluate } from "../scripts/qualify-integrations.mjs";
import { checkAudioWorker } from "../scripts/qualify-audio-workers.mjs";
import { verifyDecision } from "../scripts/review-bridge.mjs";
import { review } from "../scripts/supervised.mjs";

test("all four optional tests and all four Inspector reads must actually run", () => {
  const titles = [
    "optional Atelier tools build a grid, load a kit and render WAV and MIDI",
    "linked Atelier tools read MIDI, render presets and curves, and pad aligned WAV stems",
    "tools render, process and return notes through a real checkout",
    "a sampled action demo renders through Decent Sampler with the open library",
  ];
  const output = titles.map((s, i) => "ok " + (i + 1) + " - " + s).join("\n");
  const tap = { status: 0, stdout: output };
  const cli = {
    status: 0,
    stdout: JSON.stringify(["garageband", "akai", "lmms", "snoop"].map((server) => ({ server, ok: true, tools: 1 }))),
  };
  assert.equal(evaluate(tap, cli).exit, 0);
  for (const name of titles) {
    assert.equal(evaluate({ ...tap, stdout: output.replace(name, name + " # SKIP") }, cli, {}).exit, 2);
    assert.equal(evaluate({ ...tap, stdout: output.replace(name, "other") }, cli).exit, 1);
  }
  assert.equal(evaluate(tap, { status: 1, stderr: "Local MCP Inspector CLI unavailable." }).exit, 2);
  assert.equal(evaluate(tap, { status: 0, stdout: "[]" }).exit, 1);
  assert.equal(evaluate({ ...tap, status: null }, cli).exit, 1);
});
test("a missing or unrelated bridge decision cannot qualify the current binary", () => {
  const digest = "1".repeat(64);
  const item = {
    kind: "bridge-redistribution-review",
    decision: "approved",
    reviewer: "fixture",
    reference: "test",
    at: "2020-01-01T00:00:00.000Z",
    sourceAvailability: true,
    notices: true,
    thirdPartyReview: true,
    digest,
  };
  assert.doesNotThrow(() => verifyDecision({ digest }, item));
  for (const bad of [
    null,
    { ...item, digest: "2".repeat(64) },
    { ...item, decision: "pending" },
    { ...item, notices: false },
    { ...item, at: "2800-01-01T00:00:00.000Z" },
  ])
    assert.throws(() => verifyDecision({ digest }, bad));
});
async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), "snoop-optional-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
test("an accepted generation job alone cannot qualify an audio engine", async (t) => {
  for (const engine of ["ace_step", "mulacover"]) {
    const dir = await folder(t);
    let polls = 0;
    const call = async (tool, args) => {
      if (tool === "gb_generate_audio") {
        assert.equal(args.engine, engine);
        if (engine === "mulacover")
          assert.equal((await readFile(join(dir, args.midi))).subarray(0, 4).toString(), "MThd");
        return { job: "example" };
      }
      assert.equal(tool, "gb_generate_audio_status");
      if (!polls++) return { state: "running", job: args.job };
      await mkdir(join(dir, "gen"));
      const out = join(dir, "gen", "qualification.wav");
      await writeFile(out, wave(Buffer.alloc(RATE * 4, 3)));
      return { job: args.job, state: "done", out };
    };
    assert.equal((await checkAudioWorker(engine, call, dir, async () => {})).audible, true);
    assert.equal(polls, 2);
  }
  await assert.rejects(checkAudioWorker("ace_step", async () => ({ job: "bad", state: "failed" }), await folder(t)));
});
test("the separation check requires separate real files, aligned length and audible samples", async (t) => {
  for (const engine of ["htdemucs", "roformer"]) {
    const dir = await folder(t);
    const result = await checkAudioWorker(
      engine,
      async (name, args) => {
        assert.equal(name, "gb_separate_stems");
        const stems = {};
        for (let i = 0; i < (engine === "roformer" ? 5 : 4); i++) {
          const file = join(dir, i + ".wav");
          await writeFile(file, await readFile(join(dir, args.path)));
          stems[i] = file;
        }
        return { stems };
      },
      dir,
    );
    assert.ok(result.audible && result.sourceUnchanged);
  }
  await assert.rejects(checkAudioWorker("htdemucs", async () => ({ stems: {} }), await folder(t)));
});
test("supervised changes stop on refusal and a headless provider invocation cannot send a prompt", async () => {
  await assert.rejects(review({ question: async () => "NO" }, "test", {}, "fixture"), /declined/);
  const cmd = spawnSync(process.execPath, ["scripts/qualify-models.mjs", "--remote", "openai", "--model", "fixture"], {
    env: { PATH: process.env.PATH, SNOOP_TEST_API_KEY: "local-test-value" },
    encoding: "utf8",
    timeout: 10000,
  });
  assert.equal(cmd.status, 1);
  assert.match(cmd.stderr, /terminal and SNOOP_TEST_API_KEY/);
  assert.ok(!cmd.stderr.includes("local-test-value"));
});
