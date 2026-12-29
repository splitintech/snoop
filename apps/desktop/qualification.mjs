// Active only for the explicit --qualify launch. The operator owns this
// private workspace. It never contains the desktop's owner capability.
import { capturePiano, pianoChange } from "./readback.mjs";
import { createHash, randomUUID } from "node:crypto";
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
  const binding = await readFile(join(root, "binding.json"), "utf8")
    .then(JSON.parse)
    .catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  let launch;
  const boot = randomUUID(),
    actions = [];
  if (binding) {
    const runtime = await readFile(new URL("runtime.json", import.meta.url));
    const runtimeSha = createHash("sha256").update(runtime).digest("hex");
    if (
      binding.kind !== "unified-desktop" ||
      binding.id !== id ||
      binding.mode !== mode ||
      !/^[a-f0-9]{64}$/.test(binding.candidate) ||
      binding.runtimeSha !== runtimeSha ||
      JSON.parse(runtime).sourceSha256 !== binding.source
    )
      throw Error("Candidate launch binding changed");
    launch = { id, mode, candidate: binding.candidate, runtimeSha };
  }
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
    imported = false,
    before,
    changed = false,
    playback;
  return {
    observe,
    hostOptions: launch
      ? {
          ephemeral: false,
          credentialService: "net.splitin.snoop.qualification." + id,
          async onStudioReady(observation) {
            if (Object.keys(observation.projects).sort().join(",") !== "garageband,lmms,mpc") return;
            const path = join(root, "ready-" + observation.production + ".json");
            const record = { ...launch, ...observation };
            try {
              await writeFile(path, JSON.stringify(record), { flag: "wx", mode: 0o600 });
            } catch (error) {
              if (error.code !== "EEXIST") throw error;
              const prior = JSON.parse(await readFile(path, "utf8"));
              if (
                prior.id !== id ||
                prior.song !== record.song ||
                prior.candidate !== record.candidate ||
                ["garageband", "lmms", "mpc"].some((peer) => prior.projects?.[peer] !== record.projects[peer])
              )
                throw Error("Production changed since its first verified attachment");
            }
          },
        }
      : { ephemeral: true },
    env: {
      ...process.env,
      SNOOP_SONGS_DIR: join(root, "songs"),
      SNOOP_STATE_DIR: join(root, "state"),
      GARAGEBAND_MCP_DIR: join(root, "songs/garageband"),
      LMMS_WORKSPACE: join(root, "songs/lmms"),
      SNOOP_AKAI_DIR: join(root, "songs/akai"),
    },
    async start(host, api) {
      if (launch) {
        const studio = host.dispatcher.studio;
        if (!studio) throw Error("The unified desktop must expose Studio.");
        const invoke = studio.command.bind(studio);
        studio.command = async (input) => {
          const v = await invoke(input);
          // Preserve only the outcome. No command arguments, audio, credentials or project paths.
          if (!["inspect", "devices", "inventory"].includes(input.action)) {
            actions.push({
              action: input.action,
              stage: v.stage,
              at: Date.now(),
              armed: !!v.capture?.armed,
              song: v.run?.id && createHash("sha256").update(v.run.id).digest("hex"),
              revision: v.revision,
              selected: v.run?.selected,
            });
          }
          return v;
        };
      }
      await emit("started.json", launch ?? { id, mode });
      if (mode === "mcp") await emit("client.json", { port: api.port, token: api.mcpToken });
      const poll = async () => {
        const read = async (name, args = {}) => {
          const r = await host.dispatcher.submit(name, args);
          if (r.state !== "succeeded") throw Error("Missing application readback");
          return r.result;
        };
        const requested = async (name) =>
          readFile(join(root, name), "utf8").catch((e) => {
            if (e.code !== "ENOENT") throw e;
          });
        if (!changed) {
          const request = await requested(before ? "check-after.json" : "check-before.json");
          if (request) {
            const observed = await capturePiano(read, JSON.parse(request));
            if (!before) {
              before = observed;
              await emit("before.json", { id, ready: true });
            } else {
              await emit("change.json", { id, ...pianoChange(before, observed) });
              changed = true;
            }
          }
        }
        if (playback) {
          const r = await host.dispatcher.status(playback.id);
          if (!["queued", "running", "awaiting_approval"].includes(r.state)) {
            const levels = r.result?.levels;
            if (r.state !== "succeeded" || !r.result.stopped || !(levels?.aboveThreshold > 0))
              throw Error("Playback measurement failed");
            const { placement, version, expectedTracks, title } = playback;
            const after = await read("mpcbeats_ax_probe", { expectedTracks });
            if (title !== after.mainTitle || JSON.stringify(after.placement) !== JSON.stringify(placement))
              throw Error("MPC placement changed during playback");
            await emit("placement.json", { session: id, version, placement, signal: true, stopped: true });
            playback = undefined;
            imported = true;
          }
        } else if (!imported && changed) {
          const proof = await requested("inspect-mpc.json");
          if (proof) {
            const expectedTracks = JSON.parse(proof);
            const app = await read("mpc3_detect_edition");
            const mapping = await read("mpc3_verify_mapping");
            const { placement, mainTitle } = await read("mpcbeats_ax_probe", { expectedTracks });
            if (
              !app.mpc3 ||
              app.edition !== "beats" ||
              !mapping.available ||
              !mainTitle ||
              !placement ||
              placement.length !== expectedTracks.length
            )
              throw Error("MPC 3 Beats mapping or placement unverified");
            const proposal = await host.dispatcher.submit("mpcbeats_verify_playback", {
              windowTitle: mainTitle,
              ms: 6000,
            });
            if (proposal.state !== "awaiting_approval") throw Error("Playback must be reviewed");
            playback = { id: proposal.id, expectedTracks, title: mainTitle, placement, version: app.version };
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
          .catch(async () => {
            stopped = true;
            await emit("failed.json", { id });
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
      if (launch) await emit("closed-" + boot + ".json", { ...launch, boot, actions });
      if (mode === "mcp") await unlink(scope).catch(() => {});
    },
  };
}
