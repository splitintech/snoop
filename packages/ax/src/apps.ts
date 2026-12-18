import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export class ScriptError extends Error {
  constructor(
    readonly code: "not-permitted" | "timeout" | "failed",
    message: string,
  ) {
    super(message);
    this.name = "ScriptError";
  }
}

/** Turns osascript's failure output, which echoes the script, into the message alone. */
export function explainScriptError(stderr: string): ScriptError {
  if (/assistive access|not allowed|-1719|-25211|-1743/i.test(stderr)) {
    return new ScriptError(
      "not-permitted",
      "macOS denied access. Allow the app running Snoop in System Settings > Privacy & Security, under Accessibility and Automation.",
    );
  }
  const message = /execution error: (?:Error: )*(.*?)(?: \(-?\d+\))?\s*$/s.exec(stderr)?.[1];
  return new ScriptError("failed", message || stderr.trim() || "osascript failed");
}

async function osascript(language: "AppleScript" | "JavaScript", source: string, args: string[], timeoutMs: number): Promise<string> {
  try {
    const { stdout } = await run("/usr/bin/osascript", ["-l", language, "-e", source, ...args], { timeout: timeoutMs });
    return stdout.replace(/\n$/, "");
  } catch (error) {
    const { stderr, killed } = error as { stderr?: string; killed?: boolean };
    if (killed) throw new ScriptError("timeout", "The script did not finish in time. Check the app for a dialog.");
    throw explainScriptError(stderr ?? String(error));
  }
}

/**
 * Runs AppleScript that reads its inputs from `on run argv`. Inputs are never pasted into the
 * script text, so a value cannot change what the script does.
 */
export function runAppleScript(source: string, args: string[] = [], timeoutMs = 30_000): Promise<string> {
  return osascript("AppleScript", source, args, timeoutMs);
}

/** Runs JXA that defines `function run(argv)`. Same argv rule as runAppleScript. */
export function runJxa(source: string, args: string[] = [], timeoutMs = 30_000): Promise<string> {
  return osascript("JavaScript", source, args, timeoutMs);
}

/** Launches an app by bundle identifier through Launch Services, without bringing it forward. */
export async function launch(bundleId: string, options: { activate?: boolean } = {}): Promise<void> {
  await run("/usr/bin/open", [...(options.activate ? [] : ["-g"]), "-b", bundleId], { timeout: 30_000 });
}

/** Asks an app to quit. It may show a save dialog; Snoop does not answer one for the owner. */
export async function quit(bundleId: string): Promise<void> {
  await runAppleScript("on run argv\n  tell application id (item 1 of argv) to quit\nend run", [bundleId]);
}

/** CFBundleShortVersionString from an app bundle, or null when it cannot be read. */
export async function appVersion(appPath: string): Promise<string | null> {
  try {
    const { stdout } = await run("/usr/bin/plutil", ["-extract", "CFBundleShortVersionString", "raw", "-o", "-", `${appPath}/Contents/Info.plist`]);
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Saves a screenshot with screencapture, of the whole screen or a rectangle in screen points.
 * Capturing other apps' windows needs the Screen Recording permission.
 */
export async function screenshot(file: string, rect?: { x: number; y: number; width: number; height: number }): Promise<string> {
  const area = rect ? ["-R", [rect.x, rect.y, rect.width, rect.height].map((n) => Math.round(n)).join(",")] : [];
  await run("/usr/sbin/screencapture", ["-x", ...area, file], { timeout: 30_000 });
  return file;
}

/** Query the registered Audio Units without opening a host or instantiating any plug-in. */
export async function audioUnits() {
  const {stdout}=await run("/usr/bin/auval",["-a"],{timeout:30000,maxBuffer:8*1024*1024});
  return stdout.split("\n").flatMap(line=>{
    const m=/^(.{4}) (.{4}) (.{4})\s+-\s+([^:]+):\s*(.+)$/.exec(line);
    if(!m)return [];
    const [,type,subtype,code,manufacturer,name]=m;
    return [{type,subtype,code,manufacturer:manufacturer!.trim(),name:name!.trim(),
      kind:type==="aumu"?"instrument":type==="aumf"?"midi_effect":type==="augn"?"generator":type==="aufx"?"effect":"other"}];
  });
}
