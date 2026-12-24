// Preloaded only for the isolated candidate checks. Keep the same resolution
// for subprocesses launched by the native reliability runner.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const runtime = realpathSync(process.env.SNOOP_VERIFIED_RUNTIME);
assert.equal(realpathSync(process.execPath), join(runtime, "node"));
const sidecar = pathToFileURL(join(runtime, "sidecar.mjs")).href;
const prefix = pathToFileURL(join(runtime, "node_modules") + "/").href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^(@snoop\/|@splitin\/|@napi-rs\/|@julusian\/|zod(?:\/|$))/.test(specifier)) {
      const result = nextResolve(specifier, { ...context, parentURL: sidecar });
      assert.ok(result.url.startsWith(prefix), "Unbundled product dependency");
      return result;
    }
    if (/^(?:\.\.\/)+packages\/host\/dist\/transfers\.js$/.test(specifier))
      return { url: prefix + "@snoop/host/dist/transfers.js", shortCircuit: true };
    if (/^(?:\.\.\/)+apps\/desktop\/readback\.mjs$/.test(specifier))
      return { url: pathToFileURL(join(runtime, "readback.mjs")).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
