// Use a unique virtual source and the real Akai worker. The GarageBand
// adapter talks only to the test double, never to a user's session.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { identify } from "./phase9/devices.mjs";
import { coreMidi, openVirtualOutput } from "@snoop/midi";
import { createHost } from "@snoop/host";
import { appPort } from "../packages/host/dist/apps.js";
import { connect, PROJECT } from "../packages/garageband-mcp/dist/snoop/test/harness.js";

const root = await mkdtemp(join(tmpdir(), "snoop-controller-"));
const tag = "Snoop virtual MPK mini IV Software Control " + randomUUID().slice(0, 8);
const backend = coreMidi();
const env = {
  SNOOP_SONGS_DIR: root,
  SNOOP_AKAI_DIR: join(root, "akai"),
  HOME: root,
  TMPDIR: root,
  PATH: process.env.PATH,
};
let output, host, gb, akai;
try {
  output = openVirtualOutput(tag, backend);
  gb = await connect({ state: structuredClone(PROJECT) });
  akai = await appPort("akai", env);
  const dispatched = [];
  const transport = {
    name: "gb_transport",
    provider: "garageband",
    toolset: "gb.core",
    description: "Simulated transport",
    risk: "write",
    inputSchema: { type: "object" },
    validate: async (q) => q,
    run: async (q) => {
      dispatched.push(q.action);
      return gb.client.call("gb_transport", q);
    },
  };
  host = await createHost({ env, ephemeral: true, ports: [akai, { tools: [transport], async close() {} }] });
  const d = host.dispatcher;
  const settle = async (r) => {
    for (let i = 0; i < 200 && ["queued", "running"].includes(r.state); i++) {
      await wait(50);
      r = await d.status(r.id);
    }
    assert.equal(r.state, "succeeded", r.message ?? "Unexpected job outcome");
    return r.result;
  };
  const ports = await settle(await d.submit("akai_detect_mpk", {}));
  const inputs = ports.ports.find((p) => p.kind === "controls").inputs.filter((p) => p.includes(tag));
  assert.equal(inputs.length, 1);
  const port = inputs[0];
  await assert.rejects(identify(port), /device-backed/);
  const bindings = [
    { kind: "cc", number: 110, channel: 1, action: "play" },
    { kind: "note", number: 42, channel: 1, action: "stop" },
    { kind: "cc", number: 111, channel: 1, action: "record" },
  ];
  const sequences = [
    ["play", [176, 110, 127], [176, 110, 0]],
    ["stop", [144, 42, 64], [128, 42, 0]],
    ["record", [176, 111, 127], [176, 111, 0]],
    ["stop", [144, 42, 64], [128, 42, 0]],
  ];
  for (const [i, [action, press, release]] of sequences.entries()) {
    const listen = await d.submit(
      "akai_listen_controls",
      { port, ms: 2500, bindings, dispatch: true },
      "controls-" + randomUUID(),
    );
    assert.equal(listen.state, "awaiting_approval");
    const start = await d.approve(listen.id, listen.inputDigest);
    await wait(350);
    output.send(press);
    output.send(release);
    const { proposal, actions } = await settle(start);
    assert.deepEqual(
      actions.map((a) => a.action),
      [action],
    );
    assert.equal(proposal.operation, "gb_transport");
    assert.equal(proposal.state, "awaiting_approval");
    assert.equal(dispatched.length, i);
    const preview = await d.preview(proposal.id);
    assert.equal(preview.input.params.action, action);
    await settle(await d.approve(proposal.id, preview.inputDigest));
    assert.equal(gb.fake.state.transport.playing, ["play", "record"].includes(action));
    if (action === "record") assert.equal(gb.fake.state.transport.recording, true);
  }
  assert.deepEqual(dispatched, ["play", "stop", "record", "stop"]);
  console.log(
    JSON.stringify({
      kind: "virtual-controller",
      coreMidi: true,
      virtualRejectedForLive: true,
      transport: "simulated GarageBand",
      dispatched,
      approvals: 8,
    }),
  );
} finally {
  output?.close();
  if (host) await host.close();
  else await akai?.close();
  if (gb) {
    await gb.client.close();
    await rm(gb.fake.root, { recursive: true, force: true });
  }
  await rm(root, { recursive: true, force: true });
}
