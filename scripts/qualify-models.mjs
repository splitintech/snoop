// Exercise the real host and both provider wire formats with synthetic local
// data. The optional live mode uses only loopback and the capabilities tool.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createHost, serveLocal } from "@snoop/host";
import { endpoint } from "@snoop/models";
import { fakeProvider } from "../tests/fixtures/model-api.mjs";

const { values } = parseArgs({
  options: { record: { type: "string" }, local: { type: "string" }, model: { type: "string" } },
});
if (!!values.local !== !!values.model) throw new Error("Supply --local BASE_URL and --model ID together.");
const root = await mkdtemp(join(tmpdir(), "snoop-model-qualification-"));
const env = { HOME: process.env.HOME, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, SNOOP_SONGS_DIR: root };
let host, api, fixture;
const report = {
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  mode: values.local ? "live loopback" : "synthetic HTTP providers",
  checks: [],
};
try {
  host = await createHost({ env, ephemeral: true });
  api = await serveLocal(host.dispatcher);
  const post = async (route, body) => {
    const response = await fetch(api.url + "/v1/" + route, {
      method: "POST",
      headers: { authorization: "Bearer " + api.ownerToken, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  };
  if (values.local) {
    const target = endpoint({ provider: "custom", baseUrl: values.local });
    if (!target.local) throw new Error("Live qualification accepts loopback only");
    const profile = await post("models", {
      provider: "custom",
      id: "live",
      model: values.model,
      baseUrl: values.local,
    });
    report.capability = profile.mode;
    const result = await post("chat", {
      message: "Call snoop_capabilities once and report what it supports.",
      tools: ["snoop_capabilities"],
    });
    if (profile.mode === "tools") {
      assert.deepEqual(
        result.receipts.map((r) => [r.operation, r.state]),
        [["snoop_capabilities", "succeeded"]],
      );
      report.checks.push("Live model made one read-only capabilities call");
    } else {
      assert.equal(result.receipts.length, 0);
      assert.equal(result.stop, "answer");
      report.checks.push("Chat-only response without dispatch");
    }
  } else {
    fixture = await fakeProvider();
    const setup = (id, protocol) =>
      post("models", { provider: "custom", id, protocol, baseUrl: fixture.baseUrl, model: "fixture" });
    for (const protocol of ["openai", "anthropic"]) {
      assert.equal((await setup(protocol, protocol)).mode, "tools");
      report.checks.push(protocol + " synthetic call and result probe");
    }
    assert.equal((await host.dispatcher.receipts()).length, 0);
    const prompts = ["What can Snoop do?", "Launch GarageBand"];
    const runs = [];
    for (const profile of ["openai", "anthropic"]) {
      const steps = [];
      for (const message of prompts) {
        const result = await post("chat", { profile, message, tools: ["gb_launch", "snoop_capabilities"] });
        assert.equal(result.receipts.length, 1);
        const { operation, inputDigest, state } = result.receipts[0];
        steps.push({ operation, inputDigest, state });
      }
      runs.push(steps);
    }
    assert.deepEqual(runs[0], runs[1]);
    assert.deepEqual(
      runs[0].map((x) => [x.operation, x.state]),
      [
        ["snoop_capabilities", "succeeded"],
        ["gb_launch", "awaiting_approval"],
      ],
    );
    report.checks.push("Identical prompts produced the same typed inputs and approval decisions");
    const actions = await host.dispatcher.receipts();
    const pending = actions.filter((a) => a.state === "awaiting_approval");
    assert.equal(pending.length, 1);
    assert.equal(pending[0].attempts, 0);
    await host.dispatcher.cancel(pending[0].id);
    report.checks.push("One deduplicated GarageBand proposal cancelled before dispatch");
    fixture.config.probe = "wrong-result";
    assert.equal((await setup("unreliable", "openai")).mode, "chat-only");
    const refused = await post("chat", { profile: "unreliable", message: prompts[1] });
    assert.equal(refused.receipts.length, 0);
    assert.equal((await host.dispatcher.receipts()).length, actions.length);
    report.checks.push("Unreliable model could not trigger an action");
    const requests = fixture.log.length;
    assert.equal((await post("chat", { message: "/songs" })).result.state, "succeeded");
    assert.equal(fixture.log.length, requests);
    report.checks.push("Slash commands bypassed both model providers");
  }
  const json = JSON.stringify(report, null, 2) + "\n";
  if (values.record) await writeFile(values.record, json, { flag: "wx" });
  process.stdout.write(json);
} finally {
  await api?.close();
  await host?.close();
  await fixture?.close();
  await rm(root, { recursive: true, force: true });
}
