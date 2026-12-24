// Prepare a local review packet. Only an independent review can supply
// the decision. Nothing here includes a binary in a release or publishes it.
import { createHash } from "node:crypto";
import { lstat, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import assert from "node:assert/strict";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function digest(file) {
  assert.ok((await lstat(file)).isFile(), "Expected an unlinked regular file.");
  return hash(await readFile(file));
}
export async function bridgePacket(plugin, receipt) {
  const root = "bridges/lmms-bridge";
  const files = {};
  for (const entry of (await readdir(root)).sort()) {
    if (!/\.(?:cpp|h|sh|md)$|^LICENSE$/.test(entry)) continue;
    files[entry] = await digest(join(root, entry));
  }
  assert.ok(files.LICENSE && files["build.sh"] && files["README.md"]);
  const test = JSON.parse(await readFile(receipt, "utf8"));
  const binary = await digest(plugin);
  assert.equal(test.pluginSha256, binary, "Qualification refers to a different bridge");
  assert.equal(test.lmms, "1.3.0-alpha.2");
  assert.equal(test.qt, "5.15.19");
  assert.equal(test.platform, "darwin");
  assert.equal(test.socketMode, "0600");
  assert.deepEqual(test.reconnect, {
    partialRequestRejected: true,
    disconnected: true,
    newToken: true,
    staleTokenRejected: true,
    incompatibleEnvelopeRejected: true,
  });
  assert.equal(test.arch, "arm64");
  assert.ok(test.hostApprovalVerified === true && test.projectUnchanged === true);
  const inventory = JSON.parse(await readFile("contracts/tool-schemas.json", "utf8"));
  const names = Object.keys(inventory)
    .filter((name) => name.startsWith("lmms_live_"))
    .sort();
  assert.equal(names.length, 13);
  assert.deepEqual(test.tools.slice().sort(), names);
  const inputs = {
    files,
    notices: await digest("THIRD_PARTY_NOTICES.md"),
    binary,
    qualification: await digest(receipt),
    lmms: test.lmms,
    qt: test.qt,
    arch: test.arch,
    platform: test.platform,
  };
  return { kind: "bridge-review-inputs", inputs, digest: hash(JSON.stringify(inputs)) };
}
export function verifyDecision(packet, decision) {
  const input = z
    .strictObject({
      kind: z.literal("bridge-redistribution-review"),
      digest: z.string().regex(/^[a-f0-9]{64}$/),
      reviewer: z.string().trim().min(1),
      reference: z.string().trim().min(1),
      at: z.iso.datetime(),
      decision: z.literal("approved"),
      sourceAvailability: z.literal(true),
      notices: z.literal(true),
      thirdPartyReview: z.literal(true),
    })
    .parse(decision);
  assert.ok(Date.parse(input.at) <= Date.now(), "Review is in the future");
  assert.equal(input.digest, packet.digest, "Review refers to other inputs");
}
if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      plugin: { type: "string" },
      qualification: { type: "string" },
      packet: { type: "string" },
      decision: { type: "string" },
    },
  });
  if (!values.qualification) {
    console.error("Provide --qualification FILE from npm run qualify:bridge -- --record FILE.");
    process.exitCode = 2;
  } else {
    const packet = await bridgePacket(
      values.plugin ?? join(process.env.BRIDGE_BUILD ?? "bridges/lmms-bridge/build", "libsnoopbridge.so"),
      values.qualification,
    );
    if (values.packet)
      await writeFile(values.packet, JSON.stringify(packet, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    if (values.decision) verifyDecision(packet, JSON.parse(await readFile(values.decision, "utf8")));
    console.log(
      JSON.stringify({
        digest: packet.digest,
        review: values.decision ? "record matches" : "pending",
        includedInDesktop: false,
      }),
    );
    if (!values.decision) process.exitCode = 2;
  }
}
