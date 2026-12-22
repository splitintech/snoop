// Active only for the explicit --qualify launch. The operator owns this
// private workspace. It never contains the desktop's owner capability.
import { createHash } from "node:crypto";
import { lstat, readFile, writeFile, unlink, rename } from "node:fs/promises";
import { join, isAbsolute } from "node:path";

export const operations = [
  "snoop_capture_from_akai",
  "snoop_send_to_garageband",
  "snoop_collect_from_garageband",
  "snoop_export",
  "snoop_send_to_mpc",
];
export const modes = ["local", "api", "mcp"];

export async function session(root) {
  const info = await lstat(root);
  if (!isAbsolute(root) || !info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0)
    throw Error("Qualification requires a private directory");
  const { mode, id } = JSON.parse(await readFile(join(root, "session.json"), "utf8"));
  if (!modes.includes(mode) || !/^[a-f0-9]{32}$/.test(id)) throw Error("Invalid qualification session");
  const scope = join(root, "client.json");
  const emit = async (name, record) => {
    const tmp = join(root, "." + name);
    await writeFile(tmp, JSON.stringify(record), { flag: "wx", mode: 0o600 });
    await rename(tmp, join(root, name));
  };
  const attempts = new Map(),
    seen = new Set();
  let stopped = false,
    busy;
  const observe = (origin, r, model) => {
    if (!operations.includes(r.operation) || stopped) return;

    const previous = attempts.get(r.id);
    if (origin === "approved") {
      if (previous?.waiting && previous.inputDigest === r.inputDigest) previous.approved = true;
    } else if (!seen.has(r.id)) {
      seen.add(r.id);
      attempts.set(r.id, {
        origin,
        actionId: r.id,
        operation: r.operation,
        inputDigest: r.inputDigest,
        waiting: r.state === "awaiting_approval",
        approved: false,
        controller: model ? (origin === "api" ? JSON.parse(model)[0] : JSON.parse(model)[2]) : "claude-code",
        modelDigest: model ? createHash("sha256").update(model).digest("hex") : null,
      });
    }
  };
  let timer,
    imported = false;
  return {
    observe,
    env: {
      ...process.env,
      SNOOP_SONGS_DIR: join(root, "songs"),
      SNOOP_STATE_DIR: join(root, "state"),
      GARAGEBAND_MCP_DIR: join(root, "songs/garageband"),
      LMMS_WORKSPACE: join(root, "songs/lmms"),
      SNOOP_AKAI_DIR: join(root, "songs/akai"),
    },
    async start(host, api) {
      await emit("started.json", { id, mode });
      if (mode === "mcp") await emit("client.json", { port: api.port, token: api.mcpToken });
      const poll = async () => {
        if (!imported) {
          const proof = await readFile(join(root, "inspect-mpc.json"), "utf8").catch((e) => {
            if (e.code !== "ENOENT") throw e;
          });
          if (proof) {
            imported = true;
            const expectedTracks = JSON.parse(proof);
            const read = async (name, args = {}) => {
              const r = await host.dispatcher.submit(name, args);
              if (r.state !== "succeeded") throw Error("Could not verify MPC");
              return r.result;
            };
            const app = await read("mpc3_detect_edition");
            const mapping = await read("mpc3_verify_mapping");
            const { placement } = await read("mpcbeats_ax_probe", { expectedTracks });
            if (
              !app.mpc3 ||
              app.edition === "desktop" ||
              !mapping.available ||
              !placement ||
              placement.length !== expectedTracks.length
            )
              throw Error("MPC 3 Beats mapping or placement unverified");
            await emit("placement.json", { session: id, version: app.version, placement });
          }
        }
        for (const [key, record] of attempts) {
          const r = await host.dispatcher.status(key);
          if (["queued", "running", "awaiting_approval"].includes(r.state)) continue;
          if (record.waiting && !record.approved && r.state === "succeeded") continue;
          const { input } = await host.dispatcher.preview(key);
          attempts.delete(key);
          await emit(key + ".receipt.json", {
            ...record,
            params: input.params,
            session: id,
            state: r.state,
            createdAt: r.createdAt,
            completedAt: r.updatedAt,
            manifest: typeof r.result?.manifest === "string" ? r.result.manifest : null,
          });
        }
      };
      timer = setInterval(() => {
        if (stopped || busy || (imported && !attempts.size)) return;
        busy = poll()
          .catch(() => {
            stopped = true;
            console.error("Qualification evidence unavailable. Stop this session.");
          })
          .finally(() => {
            busy = undefined;
          });
      }, 250);
      timer.unref();
    },
    async close() {
      stopped = true;
      clearInterval(timer);
      await busy;
      if (mode === "mcp") await unlink(scope).catch(() => {});
    },
  };
}
