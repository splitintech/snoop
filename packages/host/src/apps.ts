import { Worker } from "node:worker_threads";
import { ConnectorError } from "@splitin/spiderman-contracts";
import type { App, Args, Port, Spec } from "./tools.js";

export function providerEnv(app: App, env: NodeJS.ProcessEnv) {
  const common = "HOME USER LANG LC_ALL PATH TMPDIR TZ SNOOP_SONGS_DIR SNOOP_AX_HELPER";
  const allowed = {
    garageband: "GARAGEBAND_MCP_DIR SNOOP_GB_HELPER SNOOP_GB_TOOLSETS SNOOP_ENABLE_GB_NETWORK SNOOP_ENABLE_GB_MODELS SNOOP_GB_MODELS_DIR SNOOP_GB_ENGINE_DIR",
    akai: "SNOOP_AKAI_DIR SNOOP_AKAI_TOOLSETS MPC_BEATS_APP",
    lmms: "SNOOP_LMMS_TOOLSETS SNOOP_LMMS_BRIDGE_SOCKET SNOOP_ENABLE_LMMS_NETWORK SNOOP_ENABLE_LMMS_VST3 LMMS_WORKSPACE LMMS_EXECUTABLE LMMS_PLUGINS LMMS_PRESETS LMMS_SAMPLES LMMS_FFMPEG LMMS_RENDER_TIMEOUT_SECONDS LMMS_PARALLEL_RENDERS LMMS_VST3_PYTHON LMMS_SURGE_XT_VST3 LMMS_DECENT_SAMPLER_VST3 LMMS_FATHOM_WORKLET LMMS_SAMPLE_LIBRARIES LMMS_ATELIER_DSP LMMS_ATELIER_INSTRUMENTS LMMS_FLUIDSYNTH",
  };
  const names = (common + " " + allowed[app]).split(" ");
  const on = (key: string) => /^(1|yes|true|on)$/i.test(env[key] ?? "");
  if (app === "garageband" && on("SNOOP_ENABLE_GB_NETWORK")) names.push("FREESOUND_API_KEY");
  if (app === "lmms" && on("SNOOP_ENABLE_LMMS_NETWORK"))
    names.push("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET");
  return Object.fromEntries(names.filter((k) => env[k] !== undefined).map((k) => [k, env[k]!]));
}

export async function appPort(app: App, env: NodeJS.ProcessEnv): Promise<Port> {
  const worker = new Worker(new URL("./worker.js", import.meta.url), {
    workerData: app,
    env: { ...providerEnv(app, env), SNOOP_EXACT_PORTS: "1" },
    execArgv: [],
  });
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (err: Error) => void }>();
  let stopped = false,
    next = 0;
  const wait = (id: number) => new Promise<unknown>((resolve, reject) => pending.set(id, { resolve, reject }));
  const ready = wait(0);
  function stop(e: Error) {
    stopped = true;
    for (const p of pending.values()) p.reject(e);
    pending.clear();
  }
  worker.on("error", (e) => stop(new Error("Worker exited: " + String(e))));
  worker.on("exit", () => stop(new Error("Worker exited")));
  worker.on("message", ({ id, result, error, uncertain }) => {
    const p = pending.get(id);
    pending.delete(id);
    if (error) p?.reject(new ConnectorError(error, uncertain));
    else p?.resolve(result);
  });
  async function send(mode: string, name?: string, args?: Args) {
    if (stopped) throw new Error("Provider offline");
    const id = ++next;
    const reply = wait(id);
    worker.postMessage({ id, mode, name, args });
    return reply;
  }
  const specs = (await ready) as Spec[];
  return {
    tools: specs.map((spec) => ({
      ...spec,
      validate: async (args: Args) => (await send("validate", spec.name, args)) as Args,
      run: (args: Args) => send("run", spec.name, args),
    })),
    async close() {
      if (!stopped)
        await Promise.race([send("close"), new Promise((r) => setTimeout(r, 1500).unref())]).catch(() => {});
      await worker.terminate();
    },
  };
}
