import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { identify } from "./devices.mjs";
import { createHost } from "@snoop/host";

// Never start a DAW, send MIDI, read a saved model profile or prompt for TCC.
export async function preflight() {
  const root = await mkdtemp(join(tmpdir(), "snoop-ready-"));
  let host;
  try {
    host = await createHost({
      ephemeral: true,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        SNOOP_SONGS_DIR: root,
        ...(process.env.MPC_BEATS_APP ? { MPC_BEATS_APP: process.env.MPC_BEATS_APP } : {}),
        ...(process.env.LMMS_EXECUTABLE ? { LMMS_EXECUTABLE: process.env.LMMS_EXECUTABLE } : {}),
      },
    });
    const get = async (name, args = {}) => {
      const r = await host.dispatcher.submit(name, args);
      if (r.state !== "succeeded") throw Error("Preflight failed for " + name);
      return r.result;
    };
    const gb = await get("gb_check_permissions", { passive: true });
    const mpk = await get("akai_detect_mpk");
    const mpc = await get("mpc3_status");
    const lmms = await get("lmms_environment");
    const ports = mpk.ports.find((p) => p.kind === "midi").inputs;
    const version =
      spawnSync("claude", ["--version"], { encoding: "utf8", timeout: 10000 }).stdout?.match(
        /\b\d+\.\d+\.\d+\b/,
      )?.[0] ?? null;
    const blockers = [];
    let device = null;
    if (mpk.service === "unavailable") blockers.push("Restore the CoreMIDI service and check the physical MPK input.");
    else if (ports.length !== 1) blockers.push("Connect one MPK mini IV MIDI input");
    else {
      try {
        device = await identify(ports[0]);
      } catch {
        blockers.push("Verify the MPK mini IV input is a unique connected CoreMIDI device");
      }
    }
    if (!Object.values(gb.helpers).every(Boolean)) blockers.push("Build all native helpers");
    if (!gb.garageBand.installed) blockers.push("Install GarageBand");
    if (!mpc.installed || !mpc.mpc3) blockers.push("Install and select MPC 3 Beats");
    if (!lmms.lmmsFound) blockers.push("Install LMMS");
    return {
      device,
      port: device ? ports[0] : null,
      report: {
        kind: "preflight",
        at: new Date().toISOString(),
        midiService: mpk.service ?? "unverified",
        mpkInputs: ports.length,
        mpkPorts: mpk.ports.map(({ kind, inputs, outputs }) => ({
          kind,
          inputs: inputs.length,
          outputs: outputs.length,
        })),
        mpkDeviceBacked: Boolean(device),
        garageBand: gb.garageBand,
        terminalAccessibility: gb.accessibility,
        helpers: gb.helpers,
        mpcBeats: { installed: mpc.installed, running: mpc.running, version: mpc.version ?? null },
        lmms: lmms.lmmsFound ? lmms.lmmsVersion : null,
        claudeCode: version,
        blockers,
        pending: [
          "Snoop.app Accessibility and Automation",
          "Actual model tool calls",
          "Manual note change and MPC Beats import",
        ],
      },
    };
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  const { report } = await preflight();
  console.log(JSON.stringify(report, null, 2));
  if (report.blockers.length) process.exitCode = 2;
}
