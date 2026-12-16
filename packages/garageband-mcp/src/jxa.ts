import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { UI, UNSUPPORTED_UI } from "./ui.js";

const run = promisify(execFile);

/** Helpers available to every script that drives GarageBand's user interface. */
const HELPERS = `
const UI = ${JSON.stringify(UI)};
const se = Application("System Events");

function garageBand() {
  const process = se.processes.byName("GarageBand");
  if (!process.exists()) throw new Error("GarageBand is not running.");
  return process;
}

function until(find, what) {
  for (let i = 0; i < 80; i++) {
    try { const found = find(); if (found) return found; } catch (e) {}
    delay(0.25);
  }
  throw new Error("Timed out waiting for " + what);
}

// First element whose name (or description) is one of the given ones.
function pick(elements, names, property) {
  return elements.find((e) => names.includes(e[property || "name"]()));
}

function need(element) {
  if (!element) throw new Error(${JSON.stringify(UNSUPPORTED_UI)});
  return element;
}

function tracksWindow() {
  const pattern = new RegExp(UI.tracksWindow);
  return need(garageBand().windows().find((w) => pattern.test(w.name())));
}

function controlBar() {
  return need(pick(tracksWindow().groups(), UI.controlBar, "description"));
}

function menuItem(menu, item) {
  const bar = need(pick(garageBand().menuBars[0].menuBarItems(), menu));
  return need(pick(bar.menus[0].menuItems(), item));
}

// Menu items are disabled while GarageBand is in the background, and macOS often ignores
// activate() from a background process. Launch Services (open -a) does bring it forward.
function bringToFront() {
  const shell = Application.currentApplication();
  shell.includeStandardAdditions = true;
  shell.doShellScript("/usr/bin/open -a GarageBand");
  const process = garageBand();
  until(() => process.frontmost(), "GarageBand to come to the front");
}

// Keystrokes go to whichever app is in front, so send one only after confirming it
// is GarageBand. Key codes keep the active input method from changing them.
function press(code, options) {
  if (!garageBand().frontmost()) bringToFront();
  if (options) se.keyCode(code, options);
  else se.keyCode(code);
}

function goToFolder(window, folder) {
  press(5, { using: ["command down", "shift down"] });
  const sheet = until(() => window.sheets()[0], "the Go to Folder sheet");
  sheet.textFields()[0].value = folder;
  delay(0.5);
  // Return is sometimes swallowed while the sheet is still filling in suggestions.
  for (let attempt = 0; attempt < 3 && window.sheets().length > 0; attempt++) {
    press(36);
    delay(1.5);
  }
  until(() => window.sheets().length === 0, "the folder to open");
}
`;

/** Turns osascript's failure output, which echoes the whole script, into the message alone. */
export function explain(stderr: string): string {
  if (/assistive access|not allowed|-1719|-25211|-1743/i.test(stderr)) {
    return (
      "macOS denied access. Ask the user to allow the app running this server (the terminal) in " +
      "System Settings > Privacy & Security, under both Accessibility and Automation."
    );
  }
  const message = /execution error: (?:Error: )*(.*?)(?: \(-?\d+\))?\s*$/s.exec(stderr)?.[1];
  return message || stderr.trim() || "osascript failed";
}

/** Runs a JXA script that defines run(argv) and returns what it prints. */
export async function runUiScript(script: string, args: string[] = [], timeout = 90_000): Promise<string> {
  try {
    const { stdout } = await run("osascript", ["-l", "JavaScript", "-e", HELPERS + script, ...args], { timeout });
    return stdout;
  } catch (error) {
    const { stderr, killed } = error as { stderr?: string; killed?: boolean };
    throw new Error(killed ? "GarageBand did not respond in time. Check it for a dialog." : explain(stderr ?? String(error)));
  }
}
