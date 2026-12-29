import { credentials, type Credentials } from "@snoop/models";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { resolveSongsDir } from "@snoop/song";
import { SqliteStore } from "@splitin/spiderman-store-sqlite";
import { EncryptedVault, masterKey } from "@splitin/spiderman-vault";
import { digest } from "@splitin/spiderman-core";
import { appPort } from "./apps.js";
import { Dispatcher } from "./engine.js";
import { Music } from "./music.js";
import { nativeInput } from "./studio/midi-stream.js";
import { Studio, type ReadyObservation } from "./studio/coordinator.js";
import { Native, type Adapter } from "./studio/native.js";
import { Journal, Library, type Access } from "./studio/repository.js";
import { songTools } from "./songs.js";
import type { Args, Port, Tool } from "./tools.js";
export type { Args, Port, Tool, Spec } from "./tools.js";
export { schema } from "./tools.js";
export { serveLocal, hostClient } from "./http.js";
export type Client = Pick<Dispatcher, "list" | "submit">;
export type Host = Awaited<ReturnType<typeof createHost>>;
type Options = {
  studioAdapter?: Adapter;
  onStudioReady?: (observation: ReadyObservation) => Promise<void>;
  credentialService?: string;
  modelKeys?: Credentials;
  env?: NodeJS.ProcessEnv;
  ports?: Port[];
  key?: Buffer;
  now?: () => number;
  ephemeral?: boolean;
};

export async function createHost(options: Options = {}) {
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now;
  const expand = (path: string) => resolve(resolveSongsDir(path, env));
  const songs = resolve(resolveSongsDir(undefined, env));
  const roots = {
    songs,
    lmms: expand(env.LMMS_WORKSPACE || join(songs, "lmms")),
    garageband: expand(env.GARAGEBAND_MCP_DIR || join(songs, "garageband")),
    akai: expand(env.SNOOP_AKAI_DIR || join(songs, "akai")),
  };
  const socket = env.SNOOP_LMMS_BRIDGE_SOCKET || "/private/tmp/snoop-" + randomUUID() + "/bridge.sock";
  const config = {
    ...env,
    SNOOP_LMMS_BRIDGE_SOCKET: socket,
    SNOOP_SONGS_DIR: songs,
    LMMS_WORKSPACE: roots.lmms,
    GARAGEBAND_MCP_DIR: roots.garageband,
    SNOOP_AKAI_DIR: roots.akai,
  };
  const ephemeral = options.ephemeral ?? env.SNOOP_EPHEMERAL === "1";
  let state = expand(env.SNOOP_STATE_DIR || join(homedir(), "Library", "Application Support", "Snoop"));
  if (!ephemeral) {
    await mkdir(state, { recursive: true, mode: 0o700 });
    state = await realpath(state);
  }
  const store = new SqliteStore(ephemeral ? ":memory:" : join(state, "host.sqlite"));
  const lock = { pid: process.pid, nonce: randomUUID() };
  const ports: Port[] = [];
  let acquired = false;
  async function release() {
    await Promise.allSettled(ports.map((p) => p.close()));
    try {
      if (acquired)
        await store.transaction(async (tx) => {
          if ((await tx.get<typeof lock>("runtime", "host"))?.nonce === lock.nonce) await tx.remove("runtime", "host");
        });
    } finally {
      await store.close();
    }
  }
  try {
    await store.transaction(async (tx) => {
      const active = await tx.get<typeof lock>("runtime", "host");
      if (active) {
        let alive = true;
        try {
          process.kill(active.pid, 0);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === "ESRCH") alive = false;
        }
        if (alive) throw new Error("Snoop host already running. Connect with SNOOP_MCP_TOKEN.");
      }
      await tx.put("runtime", "host", "local", lock);
    });
    acquired = true;
    const vault = new EncryptedVault(
      store,
      options.key ?? (ephemeral ? randomBytes(32) : masterKey("snoop-" + digest(state).slice(0, 16), true)),
      now,
    );
    if (options.ports) ports.push(...options.ports);
    else {
      // Start independently, but account for every worker before releasing the
      // state lock on a partial startup failure. Preserve registry order.
      const apps = ["garageband", "akai", "lmms"] as const;
      const loaded = await Promise.allSettled(apps.map((app) => appPort(app, config)));
      for (const result of loaded) if (result.status === "fulfilled") ports.push(result.value);
      const failure = loaded.find((result) => result.status === "rejected");
      if (failure) throw failure.reason;
    }
    const apps = ports.flatMap((p) => p.tools);
    const byName = new Map(apps.map((t) => [t.name, t]));
    // These calls are private steps in a fixed, approved song operation. No caller
    // can supply a tool name or a nested request to a song handler.
    const call = async (name: string, args: Args) => {
      const tool = byName.get(name);
      if (!tool) throw new Error("Required tool disabled: " + name);
      await tool.validate(args);
      return tool.run(args);
    };
    let dispatcher: Dispatcher;
    const keys = options.modelKeys ?? credentials(ephemeral || !!options.key, options.credentialService);
    const music = new Music(roots.songs, keys, digest(state).slice(0, 16));
    let access!: Access;
    const song = songTools(
      roots,
      vault,
      call,
      (id) => dispatcher.status(id),
      apps,
      music,
      now,
      (a) => {
        access = a;
      },
    );
    let taking = false;
    const guard = (tool: Tool): Tool => {
      if (tool.name === "akai_listen_controls")
        return {
          ...tool,
          job: true,
          risk: "write",
          run: async (args) => {
            const result = (await tool.run(args)) as { truncated: boolean; actions: { action: string }[] };
            if (!args.dispatch || !result.actions.length) return result;
            if (result.truncated) throw new Error("Truncated capture. No action sent.");
            const { action } = result.actions[0]!;
            if (!["play", "continue", "stop", "rewind", "record", "panic"].includes(action))
              throw new Error("Invalid transport action.");
            if (action !== "panic" && byName.has("gb_midi_controller_status")) {
              const controller = (await call("gb_midi_controller_status", { openSettings: false })) as {
                mpkMiniIV: boolean | null;
              };
              if (controller.mpkMiniIV !== false)
                return {
                  ...result,
                  dispatch: controller.mpkMiniIV === true ? "native-controller" : "check-native-assignment",
                  proposal: null,
                };
            }
            if (args.paired && action !== "panic" && action !== "record") {
              const paired = args.paired as { songId: string; revision: number; bar: number };
              const proposal = await dispatcher.submit("snoop_session_transport", {
                songId: paired.songId,
                revision: paired.revision,
                bar: action === "rewind" ? 1 : paired.bar,
                action: action === "rewind" ? "seek" : action === "continue" ? "play" : action,
              });
              return { ...result, proposal, dispatch: "review-pair" };
            }
            const proposal =
              action === "panic"
                ? await dispatcher.submit("gb_all_notes_off", {})
                : await dispatcher.submit("gb_transport", { action });
            return { ...result, proposal };
          },
        };
      if (!["snoop_capture_from_akai", "akai_start_recording", "akai_stop_recording"].includes(tool.name)) return tool;
      return {
        ...tool,
        run: async (args) => {
          if (taking) throw new Error("Another recording operation is active");
          taking = true;
          try {
            return await tool.run(args);
          } finally {
            taking = false;
          }
        },
      };
    };
    dispatcher = new Dispatcher(store, vault, [...apps, ...song].map(guard), keys, music, now);
    const studio = (dispatcher.studio = new Studio(
      new Library(roots.songs, access),
      new Journal(store, vault),
      options.studioAdapter ?? new Native(call, roots, socket, join(state, "Bridge")),
      dispatcher.models,
      options.onStudioReady,
      ephemeral ? undefined : state,
      (jobId) => music.status(jobId),
      options.studioAdapter ? undefined : nativeInput,
    ));
    await dispatcher.init();
    await studio.init();
    const cleanup = setInterval(() => void vault.purge().catch(() => {}), 60000);
    cleanup.unref();
    let closing: Promise<void> | undefined;
    return {
      dispatcher,
      models: dispatcher.models,
      roots,
      close() {
        clearInterval(cleanup);
        return (closing ??= studio
          .close()
          .finally(() => dispatcher.drain())
          .finally(() => music.close())
          .finally(release));
      },
    };
  } catch (e) {
    await release();
    throw e;
  }
}
export async function doctor(env = process.env) {
  const host = await createHost({ env, ephemeral: true });
  try {
    const d = host.dispatcher;
    const checks: Args = {};
    for (const name of [
      "snoop_capabilities",
      "gb_check_permissions",
      "akai_detect_mpk",
      "akai_studio_instruments",
      "mpcbeats_status",
      "lmms_environment",
    ]) {
      try {
        const receipt = await d.submit(name);
        checks[name] =
          receipt.state === "succeeded"
            ? receipt.result
            : { state: receipt.state, error: receipt.message ?? receipt.error };
      } catch (e) {
        checks[name] = { error: (e as Error).message };
      }
    }
    return { platform: process.platform, arch: process.arch, roots: host.roots, tools: d.list().length, checks };
  } finally {
    await host.close();
  }
}
