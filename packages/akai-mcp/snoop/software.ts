import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { readdir } from "node:fs/promises";
import * as ax from "@snoop/ax";
import { z } from "zod";
import { application, dawId, profileSettings, required, type controller } from "./controller.js";
import { tool } from "./common.js";
import type { detect } from "./live.js";
import type { system } from "./beats.js";

const run = promisify(execFile);
const center = "com.electron.inmusic-software-center";
const apps = ["/Applications", join(homedir(), "Applications")];
async function bundle(path: string) {
  try {
    const p = JSON.parse(
      (
        await run("/usr/bin/plutil", ["-convert", "json", "-o", "-", join(path, "Contents/Info.plist")], {
          timeout: 4000,
        })
      ).stdout,
    );
    const { CFBundleIdentifier: id, CFBundleShortVersionString: version, CFBundleName: name } = p;
    if (typeof id === "string" && typeof version === "string" && typeof name === "string" && /^[\w.-]+$/.test(id))
      return { path, id, version, name };
  } catch {
    /* Unavailable or unreadable bundle */
  }
}
type Bundle = NonNullable<Awaited<ReturnType<typeof bundle>>>;
export function chooseMpc(candidates: Bundle[], explicit?: string) {
  const valid = candidates.filter(
    (b) =>
      /^MPC(?:\s*3)?(?: Beats| Desktop)?$/i.test(b.name) &&
      /^(?:\w+\.)*(?:akai(?:pro|professional)?|inmusic(?:brands)?)\./i.test(b.id),
  );
  const modern = valid.filter((b) => /^3\./.test(b.version));
  const pool = explicit
    ? valid.filter((b) => b.path === resolve(explicit))
    : modern.length
      ? modern
      : valid.filter((b) => /^MPC Beats$/i.test(b.name));
  return { conflict: pool.length > 1, selected: pool.length === 1 ? pool[0] : undefined };
}
export async function locateMpc(env: NodeJS.ProcessEnv) {
  const explicit = env.MPC_BEATS_APP;
  const paths = explicit
    ? [resolve(explicit)]
    : (
        await Promise.all(
          apps.flatMap((dir) =>
            ["", "Akai Professional", "Akai", "inMusic"].map(async (prefix) => {
              const root = join(dir, prefix);
              return (await readdir(root).catch(() => [] as string[]))
                .filter((n) => /^mpc.*\.app$/i.test(n))
                .map((n) => join(root, n));
            }),
          ),
        )
      ).flat();
  return chooseMpc(
    (await Promise.all(paths.map(bundle))).filter((b) => !!b),
    explicit,
  );
}
export async function readCenter() {
  const copies = (
    await Promise.all(
      [...apps, join(homedir(), "Downloads")].map((dir) => bundle(join(dir, "inMusic Software Center.app"))),
    )
  ).filter((b) => b?.id === center) as Bundle[];
  const installed = copies.filter((b) => !b.path.includes("/Downloads/"));
  const processes = (await ax.runningApps()).filter((a) => a.bundleId === center);
  return {
    installed: installed.length === 1,
    downloaded: copies.length > installed.length,
    running: processes.length === 1,
    conflict:
      installed.length > 1 ||
      processes.length > 1 ||
      !!(processes[0] && installed[0] && processes[0].path !== installed[0].path),
    version: installed[0]?.version ?? copies[0]?.version ?? null,
    path: installed[0]?.path,
  };
}
export async function openCenter() {
  const s = await readCenter();
  if (!s.path || s.conflict)
    throw Error("Install one Software Center copy in Applications and close conflicting copies.");
  await run("/usr/bin/codesign", [
    "--verify",
    "--strict",
    "-R",
    'anchor apple generic and identifier "' + center + '" and certificate leaf[subject.OU] = "XV2563R65Q"',
    s.path,
  ]);
  await run("/usr/bin/open", [s.path]);
}
const products = [
  "MPC 3 Beats",
  "MPC 3 Desktop",
  "MPC Beats",
  "Studio Instrument Collection",
  "MPK mini IV",
  "GarageBand Control Script",
];
export function visibleProducts(nodes: ax.AxNode[]) {
  return products.filter((label) =>
    nodes.some(
      (n) =>
        ["AXStaticText", "AXButton", "AXRow"].includes(n.role) &&
        [n.title, n.value].some((v) => typeof v === "string" && v.trim().toLowerCase() === label.toLowerCase()),
    ),
  );
}
export function mpcEdition(nodes: ax.AxNode[]) {
  const captions = nodes
    .filter((n) => ["AXWindow", "AXStaticText"].includes(n.role))
    .flatMap((n) => [n.title, n.value])
    .filter((x): x is string => typeof x === "string");
  const beats = captions.some((x) => /^MPC 3 Beats(?:\s+v?3\.[\d.]+)?$/i.test(x)) || activationEvidence(nodes).seen;
  const full = captions.some((x) => /^MPC 3 Desktop(?:\s+v?3\.[\d.]+)?$/i.test(x));
  return beats === full ? "unknown" : beats ? "beats" : "desktop";
}
function activationEvidence(nodes: ax.AxNode[]) {
  const values = new Set<string>();
  const label = /^MPC 3 Beats\s*[-–—·:]?\s*(?:licen[cs]e|activation)?\s*(?:status)?\s*[:=-]?\s*(not activated|inactive|deactivated|expired|activated|active)$/i;
  for (const node of nodes) {
    if (!["AXStaticText", "AXTextField", "AXRow"].includes(node.role)) continue;
    const parts = [node.title, node.description, node.value].filter((value): value is string => typeof value === "string");
    for (const text of [...parts, parts.join(" ")]) {
      const match = text.trim().match(label);
      if (match) values.add(match[1]!.toLowerCase());
    }
  }
  const active = values.has("active") || values.has("activated");
  const inactive = ["inactive", "not activated", "deactivated", "expired"].some((value) => values.has(value));
  const activation = active === inactive ? "unknown" as const : active ? "active" as const : "inactive" as const;
  return { seen: values.size > 0, activation, conflict: active && inactive };
}
export function beatsActivation(nodes: ax.AxNode[]) {
  return activationEvidence(nodes).activation;
}
export const profiles = {
  garageband: [
    "GarageBand",
    "Close GarageBand and install the control script through Run Setup. Select the red DAW preset and Auto Assign. Check Settings > Audio/MIDI > MIDI Controller.",
  ],
  mpc3: [
    "MPC 3 Beats",
    "Activate Beats in MPC 3. Select the red DAW preset. Test automatic mapping without MIDI Learn.",
  ],
  live: [
    "Ableton Live",
    "Select the MPK mini IV control surface in Link, Tempo & MIDI. Assign its DAW ports and enable Track on MIDI.",
  ],
  logic: [
    "Logic Pro",
    "Install the Logic control surface support and check Control Surfaces > Setup with the DAW ports.",
  ],
  fl: [
    "FL Studio",
    "Open MIDI settings, enable the music input and pair the controller script with matching DAW ports.",
  ],
  cubase: ["Cubase", "Check the MPK script in MIDI Remote and use the DAW port pair for remote control."],
};
type Device = ReturnType<typeof detect>;
export function readiness(d: Device) {
  const port = (kind: string) => d.ports.find((p) => p.kind === kind);
  return {
    music: d.musicReady,
    daw: port("daw")?.inputs.length === 1 && port("daw")?.outputs.length === 1,
    plugin: port("plugin")?.inputs.length === 1,
    controls: port("controls")?.inputs.length === 1,
    din: port("din")?.outputs.length === 1,
  };
}
export function softwareTools(
  sys: ReturnType<typeof system>,
  device: () => Device,
  monitor?: ReturnType<typeof controller>,
) {
  const empty = z.strictObject({});
  const units = async () =>
    (await sys.audioUnits()).filter((u) => u.kind === "instrument" && /studio instrument collection/i.test(u.name));
  const status = async () => {
    const { path, ...s } = await sys.readCenter();
    return s;
  };
  const mpc = async () => {
    const s = await sys.status();
    return { ...s, mpc3: !!s.installed && /^3\./.test(s.version ?? ""), activation: "unknown" };
  };
  const inventory = async () => ({
    center: await status(),
    mpc: await mpc(),
    instruments: await units(),
    ports: readiness(device()),
  });
  const plan = async () => {
    const observed = await inventory();
    const steps = [];
    if (!observed.center.installed || observed.center.conflict)
      steps.push("Resolve installed Software Center copies in Applications. Downloaded copies do not count.");
    if (!observed.ports.music || !observed.ports.daw)
      steps.push("Connect one MPK mini IV with its music and DAW ports.");
    if (!observed.mpc.mpc3 || !observed.instruments.length)
      steps.push(
        "In My Hardware choose MPK mini IV > Run Setup. Install MPC 3, the GarageBand script and Studio Instrument Collection.",
      );
    return {
      observed,
      steps,
      pending: [
        "Confirm registration, firmware and activation in the vendor UI.",
        profiles.garageband[1],
        profiles.mpc3[1],
        "Audition the GarageBand instrument and check DIN with an independent return.",
      ],
    };
  };
  return [
    tool(
      "inmusic_status",
      "Distinguish downloaded, installed, conflicting and running Software Center copies.",
      empty,
      "read",
      status,
    ),
    tool("inmusic_inventory", "Read local Akai applications, Audio Units and port counts.", empty, "read", inventory),
    tool("inmusic_setup_plan", "List missing software and supervised vendor steps.", empty, "read", plan),
    tool(
      "inmusic_verify_setup",
      "Rescan installation and separate observed readiness from manual checks.",
      empty,
      "read",
      plan,
    ),
    tool(
      "inmusic_open",
      "Open one verified installed Software Center copy. Leave all account and setup actions to the owner.",
      empty,
      "write",
      async () => {
        await sys.openCenter();
        return { requested: true };
      },
    ),
    tool(
      "inmusic_visible_products",
      "Read only known product labels from the foreground Software Center. Never infer a license.",
      empty,
      "write",
      async () => {
        if (!(await sys.trusted()) || !(await sys.runningApps()).some((a) => a.bundleId === center && a.active))
          throw Error("Open Software Center products and allow Accessibility.");
        const { nodes, truncated } = await sys.snapshot(center, { maxDepth: 14, maxNodes: 3500 });
        return { products: visibleProducts(nodes), truncated, activation: "unknown" };
      },
    ),
    tool(
      "mpc3_status",
      "Inspect configured or discovered MPC application version without inferring activation.",
      empty,
      "read",
      mpc,
    ),
    tool(
      "mpc3_detect_edition",
      "Read the visible MPC 3 edition. Activation must be confirmed in MPC.",
      empty,
      "read",
      async () => {
        const s = await mpc();
        if (!s.mpc3 || !s.running || !s.bundleId || !(await sys.trusted())) return { ...s, edition: "unknown" };
        const tree = await sys.snapshot(s.bundleId, { maxDepth: 10, maxNodes: 2000 });
        const evidence = activationEvidence(tree.nodes);
        return { ...s, edition: tree.truncated ? "unknown" : mpcEdition(tree.nodes),
          activation: tree.truncated ? "unknown" : evidence.activation, activationConflict: evidence.conflict };
      },
    ),
    tool(
      "mpc3_verify_mapping",
      "Check the current physical controller responses measured by akai_listen_controls in MPC 3.",
      empty,
      "read",
      async () => {
        const app = await mpc(),
          ports = readiness(device());
        return {
          automatic: true,
          available: app.mpc3 && app.running && ports.daw && ports.music,
          ports,
          ...(monitor ? await monitor.status("mpc3") : { verified: false, passed: [], required: required("mpc3") }),
          checks: ["red DAW preset", "Play and Stop", "pads", "track selection", "mute", "Q-Link"],
        };
      },
    ),
    tool(
      "akai_daw_profile",
      "Read controller setup and port diagnostics for one supported DAW.",
      z.strictObject({ daw: dawId }),
      "read",
      async ({ daw }) => {
        const [name, setup] = profiles[daw];
        const ports = readiness(device());
        const proc = await application(sys, daw);
        const settings = await profileSettings(sys, daw, proc);
        return {
          settings,
          application: proc ? { running: true, active: proc.active, version: proc.version } : { running: false },
          observations: await monitor?.status(daw),
          name,
          setup,
          ports,
          readyForTest: !!proc?.version && !settings?.conflict && ports.music && ports.daw && (await sys.trusted()),
          guide: "https://www.akaipro.com/mpk-download/#guidesmanuals",
          test: required(daw),
          mode: "DAW",
          dispatch: false,
        };
      },
    ),
  ];
}
