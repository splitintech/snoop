import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setup } from "../scripts/setup-mpcbeats.mjs";
const team = "VENDOR0001",
  bundle = "test.mpcbeats";
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "mpc-setup-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "MPC Beats.app");
  await mkdir(source);
  const calls = [];
  const run = async (tool, args) => {
    calls.push(tool);
    if (tool === "codesign") return "Identifier=" + bundle + "\nTeamIdentifier=" + team;
    if (tool === "plutil")
      return { CFBundleName: "MPC Beats", CFBundleShortVersionString: "1.0", CFBundleIdentifier: bundle }[args[1]];
    if (tool === "ditto") await mkdir(args[1]);
    if (tool === "pkgutil") return " 1. Developer ID Installer: Vendor (" + team + ")";
    return "";
  };
  return { args: { team, bundle, source, destination: root }, root, run, calls };
}
test("MPC app verification and opt-in installation require a matching signed vendor and a fresh location", async (t) => {
  const { args, run, calls, root } = await fixture(t);
  await assert.rejects(setup({ ...args, team: "FAKE000000" }, run), /identity/);
  await assert.rejects(setup({ ...args, bundle: "wrong.id" }, run), /identity/);
  const link = join(root, "alias.app");
  await symlink(args.source, link);
  await assert.rejects(setup({ ...args, source: link }, run), /linked/);
  assert.equal((await setup(args, run)).installed, false);
  assert.ok(!calls.includes("ditto"));
  const outputs = [];
  for (let i = 0; i < 2; i++) outputs.push((await setup({ ...args, install: true }, run)).MPC_BEATS_APP);
  assert.notEqual(outputs[0], outputs[1]);
  assert.equal(calls.filter((c) => c === "spctl").length, 5);
});
test("vendor installer checks the digest and signer, never assumes success on Installer exit", async (t) => {
  const { args, root, run, calls } = await fixture(t);
  const source = join(root, "MPC Beats.pkg");
  await writeFile(source, "example");
  const config = { ...args, source, sha256: createHash("sha256").update("example").digest("hex") };
  await assert.rejects(setup({ ...config, sha256: "0".repeat(64) }, run), /mismatch/);
  await assert.rejects(setup({ ...config, team: "FAKE000000" }, run), /signer/);
  assert.equal((await setup(config, run)).installed, false);
  assert.ok(!calls.includes("open"));
  assert.equal((await setup({ ...config, install: true }, run)).installed, null);
  assert.equal(calls.at(-1), "open");
});
test("read-only mounts are detached when media selection fails", async (t) => {
  const { args, root, run, calls } = await fixture(t);
  const source = join(root, "MPC Beats.dmg");
  await writeFile(source, "example");
  await assert.rejects(
    setup({ ...args, source, sha256: createHash("sha256").update("example").digest("hex") }, async (tool, argv) => {
      if (argv[0] === "attach") assert.ok(argv.includes("-readonly"));
      return run(tool, argv);
    }),
    /Select one/,
  );
  assert.deepEqual(calls, ["hdiutil", "hdiutil"]);
});
