// Checks that run before a tool acts, so it never acts on the wrong thing: GarageBand running, a
// project open (or not), Accessibility granted. Each reads the state fresh rather than trusting an
// earlier call, because the owner, or an MPK mini IV in DAW mode, can change GarageBand in between.
import { GARAGEBAND_BUNDLE } from "../config.js";
import type { Context } from "../context.js";

export async function isRunning(ctx: Context): Promise<boolean> {
  return (await ctx.ax.runningApps()).some((app) => app.bundleId === GARAGEBAND_BUNDLE);
}

export async function requireTrusted(ctx: Context): Promise<void> {
  if (!(await ctx.ax.isTrusted())) {
    throw new Error(
      "macOS has not given this app Accessibility access, so it cannot drive GarageBand's window. Allow the app running this " +
        "server in System Settings > Privacy & Security > Accessibility (and Automation), then try again.",
    );
  }
}

/** Never press a dialog button on behalf of an unrelated operation. */
export async function requireNoDialog(ctx: Context) {
  if ((await windowTitles(ctx)).some(title => CHOOSER.test(title)))
    throw new Error("Dismiss the GarageBand project chooser before continuing.");
  const { nodes, truncated } = await ctx.ax.snapshot(GARAGEBAND_BUNDLE, { maxDepth: 3, maxNodes: 5000 });
  const dialog = nodes.some(n => n.role === "AXSheet" || n.subrole === "AXDialog" || n.subrole === "AXSystemDialog");
  if (dialog || truncated) throw new Error("Inspect GarageBand for an unexpected dialog before continuing.");
}

/** The project GarageBand has open. Throws when it is not running or has no project. */
export async function requireProject(ctx: Context) {
  const status = await ctx.gb.getStatus();
  if (!status.running) throw new Error("GarageBand is not running. Start it with gb_launch.");
  const [project] = status.documents;
  if (!project) throw new Error("No project is open in GarageBand. Open one with gb_open_project, gb_open_midi_as_new_project or gb_new_project.");
  return project;
}

/** GarageBand holds one project at a time; opening another would ask about the open one. */
export async function requireNoProject(ctx: Context): Promise<void> {
  const [open] = (await ctx.gb.getStatus()).documents;
  if (open) throw new Error(`GarageBand already has "${open.name}" open. Save and close it first (gb_save_project, gb_close_project).`);
}

/** The project chooser is modal and blocks GarageBand's Apple Events, so it is found through Accessibility. */
export const CHOOSER = /choose a project|project chooser|プロジェクトを選択/i;

export async function windowTitles(ctx: Context): Promise<string[]> {
  if (!(await isRunning(ctx))) return [];
  return (await ctx.ax.windows(GARAGEBAND_BUNDLE)).map((w) => w.title ?? "");
}

/** Polls until `check` returns a value, every `ms`, at most `tries` times. */
export async function poll<T>(ctx: Context, check: () => Promise<T | undefined | null | false>, { tries = 60, ms = 500 } = {}): Promise<T | undefined> {
  for (let i = 0; i < tries; i++) {
    const value = await check();
    if (value) return value;
    await ctx.sleep(ms);
  }
  return undefined;
}
