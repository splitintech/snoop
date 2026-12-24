// Only a named, supervised check may produce a receipt. Never run a whole
// batch from a gate, or persist the user's port names, log output or keys.
import assert from "node:assert/strict";
import { z } from "zod";
export const checks = {
  inmusic: ["qualify-studio.mjs", "inmusic", "--live"],
  akai: ["qualify-akai.mjs", "--live", "--din-usb"],
  garageband: ["qualify-garageband.mjs", "--controller", "--native", "--live"],
  mpc3: ["qualify-mpcbeats.mjs", "--mpc3", "--native", "--live"],
  sic: ["qualify-studio.mjs", "sic", "--live"],
  inspector: ["phase9/servers.mjs", "--inspector"],
  keychain: ["qualify-keychain.mjs"],
  reliability: ["qualify-reliability.mjs"],
  "ace-step": ["qualify-music.mjs", "ace-step", "--live"],
  "lyria-4": ["qualify-music.mjs", "lyria-4", "--live"],
};
export const criteria = Object.keys(checks);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const base = z.strictObject({
  kind: z.literal("qualification"),
  check: z.enum(criteria),
  at: z.iso.datetime(),
  sourceSha256: hash,
  dmgSha256: hash,
  outputSha256: hash,
  runtimeSha256: hash,
  passed: z.literal(true),
});
const native = base.extend({
  sessions: z
    .array(
      z.strictObject({
        lmms: z.string().regex(/^\d+\.\d+\.\d+(?:[-.][a-z0-9.]+)?$/i),
        comparisons: z.literal(10),
        worstDb: z.number().min(-150).max(-60),
        peak: z.int().min(0).max(4),
        reportSha256: hash,
      }),
    )
    .length(3),
});
export function criterion(value, name, source, image, now = Date.now()) {
  const result = (name === "reliability" ? native : base).parse(value);
  assert.equal(result.check, name);
  assert.equal(result.sourceSha256, source, "Qualification source changed");
  assert.equal(result.dmgSha256, image, "Qualification image changed");
  assert.ok(Date.parse(result.at) <= now, "Future qualification receipt");
  if (result.sessions) {
    assert.equal(new Set(result.sessions.map((x) => x.lmms)).size, 1, "Mixed LMMS versions");
    assert.equal(new Set(result.sessions.map((x) => x.reportSha256)).size, 3, "Reused native session");
  }
  return result;
}
export function command(name, args) {
  assert.ok(Object.hasOwn(checks, name), "Choose one of " + criteria.join(", "));
  const [script, ...params] = checks[name];
  if (name === "akai") {
    assert.ok(args.length === 2 || args.length === 4, "Supply --return-port followed by the physical return port name");
    assert.ok(args[0] === "--return-port" && args[1]?.trim() && !args[1].startsWith("--"));
    if (args.length === 4) assert.ok(args[2] === "--bindings" && Array.isArray(JSON.parse(args[3])));
  } else assert.equal(args.length, 0, "Unexpected arguments");
  return ["scripts/" + script, ...params, ...args];
}
