import { spawn } from "node:child_process";
import { once } from "node:events";
import { helperPath } from "./helper.js";
import { targetOf, normalizeLabel, type AxNode, type Target } from "./tree.js";

export type Levels = {
  app: string;
  pid: number;
  samples: number;
  aboveThreshold: number;
  peak: number;
  baselinePeak: number;
};

// Start the action only after the native app-only stream has an idle baseline.
// Closing stdin ends collection. No audio bytes cross the process boundary.
export async function measurePlayback(app: string, play: () => Promise<void>): Promise<Levels> {
  const child = spawn(helperPath(), [JSON.stringify({ command: "measureApplication", app })], {
    stdio: "pipe",
    timeout: 30000,
    killSignal: "SIGKILL",
  });
  let stdout = "",
    log = "",
    action: Promise<void> | undefined;
  let actionError: unknown;
  child.stdout.setEncoding("utf8").on("data", (s: string) => {
    stdout += s;
  });
  child.stdin.on("error", () => {
    /* The result below reports premature helper exit. */
  });
  child.stderr.setEncoding("utf8").on("data", (s: string) => {
    log += s;
    if (!action && log.includes("SNOOP_METER_READY\n") && child.exitCode === null && !child.killed) {
      action = Promise.resolve()
        .then(play)
        .catch((e: unknown) => {
          actionError = e;
        })
        .finally(() => child.stdin.end());
    }
  });
  const [status] = await once(child, "close");
  await action;
  if (actionError) throw actionError;
  const result = JSON.parse(stdout || "{}");
  if (!action || status !== 0 || !result.ok) throw new Error(result.error?.message || "Application meter failed");
  return verifyLevels(app, result.result);
}
export function verifyLevels(app: string, levels: Levels) {
  if (
    levels?.app !== app ||
    !Number.isInteger(levels.pid) ||
    levels.pid < 1 ||
    ![levels.peak, levels.samples, levels.aboveThreshold, levels.baselinePeak].every(Number.isFinite) ||
    levels.baselinePeak < 0 ||
    levels.baselinePeak >= 0.001 ||
    levels.samples < 1920 ||
    levels.aboveThreshold < 960 ||
    levels.aboveThreshold > levels.samples ||
    levels.peak <= 0.001
  )
    throw new Error("Application output was silent, too short, or unverified.");
  return levels;
}

export const labelMatches = (n: AxNode, s: string) =>
  [n.title, n.description, n.identifier, typeof n.value === "string" ? n.value : ""].some(
    (v) => !!v && normalizeLabel(v) === normalizeLabel(s),
  );
export function onlyNode(nodes: AxNode[], description: string) {
  if (nodes.length !== 1 || nodes[0]!.enabled === false) throw Error("Expected one enabled " + description);
  return nodes[0]!;
}
export const below = (parent: AxNode, node: AxNode) =>
  parent.path.length < node.path.length && parent.path.every((x, i) => node.path[i] === x);
export function noDialogs(nodes: AxNode[]) {
  if (
    nodes.some(
      (n) => n.role === "AXSheet" || n.role === "AXDialog" || /^(AXDialog|AXSystemDialog)$/.test(n.subrole ?? ""),
    )
  )
    throw Error("Unexpected dialog. Inspect the application.");
}

export type MenuDriver = {
  read: () => Promise<AxNode[]>;
  press: (target: Target) => Promise<unknown>;
  wait: (ms: number) => Promise<void>;
};
// Follow only visible, unique items in the popup opened by this operation.
// A parent menu may stay open, so scope child lookups to the new submenu.
export async function choosePopup(driver: MenuDriver, button: AxNode, labels: string[]) {
  const path = (n: AxNode) => n.path.join(".");
  const old = new Set((await driver.read()).filter((n) => n.role === "AXMenu").map(path));
  await driver.press(targetOf(button));
  for (const label of labels) {
    let found: AxNode | undefined;
    for (let i = 0; i < 15; i++) {
      const nodes = await driver.read();
      const menus = nodes.filter((n) => n.role === "AXMenu" && !old.has(path(n)));
      const matches = nodes.filter(
        (n) => n.role === "AXMenuItem" && labelMatches(n, label) && menus.some((menu) => below(menu, n)),
      );
      if (matches.length) {
        found = onlyNode(matches, "menu item " + label);
        for (const menu of menus) old.add(path(menu));
        break;
      }
      await driver.wait(80);
    }
    if (!found) throw Error("No visible menu item " + label + ". Inspect the open menu.");
    await driver.press(targetOf(found));
  }
}
