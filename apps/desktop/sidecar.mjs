// The owner capability is handed to the parent over an anonymous pipe, never logged.
import { session } from "./qualification.mjs";
import { createHost, serveLocal } from "@snoop/host";

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

if (process.stdout.isTTY || process.stdin.isTTY) throw new Error("Launch the sidecar from Snoop.app");
let stop, scratch;
const closed = new Promise((resolve) => {
  stop = resolve;
});
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
process.stdin.once("end", stop);
process.stdin.once("error", stop);
process.stdout.once("error", stop);
process.stdin.resume();
let host, api, proof;
try {
  if (process.env.SNOOP_EPHEMERAL === "1") {
    scratch = await mkdtemp(join(tmpdir(), "snoop-probe-"));
    Object.assign(process.env, {
      HOME: scratch,
      SNOOP_SONGS_DIR: join(scratch, "songs"),
      SNOOP_STATE_DIR: join(scratch, "state"),
    });
  }
  if (!scratch && process.env.SNOOP_QUALIFICATION_DIR) proof = await session(process.env.SNOOP_QUALIFICATION_DIR);
  host = await createHost(proof ? { env: proof.env, ...proof.hostOptions } : {});
  api = await serveLocal(host.dispatcher, { observe: proof?.observe });
  await proof?.start(host, api);
  process.stdout.write(JSON.stringify({ port: api.port, token: api.ownerToken }) + "\n");
  await closed;
} catch (error) {
  process.stderr.write("Snoop host failed. " + String(error.message).slice(0, 512) + "\n");
  process.exitCode = 1;
} finally {
  process.stdin.pause();
  await proof?.close();
  await host?.models.close();
  await api?.close();
  await host?.close();
  if (scratch) await rm(scratch, { recursive: true, force: true });
}
