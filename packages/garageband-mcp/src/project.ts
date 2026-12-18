import { execFile } from "node:child_process";
import { access, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { getStatus } from "./garageband.js";
import { runUiScript } from "./jxa.js";
import { safeName } from "./names.js";
import { UNTITLED_PROJECT } from "./ui.js";

const run = promisify(execFile);

export const PROJECT_DIR = join(homedir(), "Music", "GarageBand");

const exists = (path: string) => access(path).then(() => true, () => false);

/**
 * GarageBand writes files into an untitled project too, but deletes them when
 * it is closed, and reports it as unmodified all along. A project counts as saved
 * only when it has been given a name and its project data is on disk.
 */
export async function isStored(path: string): Promise<boolean> {
  if (UNTITLED_PROJECT.test(basename(path))) return false;
  return stat(join(path, "Alternatives", "000", "ProjectData")).then((s) => s.size > 0, () => false);
}

// File > Save writes a stored project directly. A new one needs File > Save As.
const SAVE_SCRIPT = `
function run([name, folder]) {
  bringToFront();
  delay(0.5);
  const dialog = () => pick(garageBand().windows(), UI.saveDialog);
  if (!dialog()) menuItem(UI.fileMenu, name ? UI.saveAs : UI.save).click();
  if (!name) return;
  const window = until(dialog, "the save dialog");
  goToFolder(window, folder);
  need(pick(window.textFields(), UI.nameField)).value = name;
  delay(0.3);
  need(pick(window.buttons(), UI.save)).click();
  until(() => !dialog(), "the dialog to close");
}
`;

async function openProject() {
  const [project] = (await getStatus()).documents;
  if (!project?.path) throw new Error("No project is open in GarageBand.");
  return { ...project, path: project.path };
}

async function pressSave(...args: string[]): Promise<void> {
  await runUiScript(SAVE_SCRIPT, args);
}

async function waitUntilStored(path: string): Promise<void> {
  for (let i = 0; i < 40; i++) {
    if ((await isStored(path)) && !(await openProject()).modified) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`GarageBand did not save ${path}. Check it for a dialog.`);
}

/** Saves the open project. A project that was never saved needs a title. */
export async function saveProject(title?: string, directory = PROJECT_DIR): Promise<string> {
  const { path } = await openProject();
  if (await isStored(path)) {
    await pressSave();
    await waitUntilStored(path);
    return path;
  }
  if (!title) throw new Error("This project has never been saved. Give a title to save it.");

  const base = safeName(title, "song");
  let name = base;
  for (let i = 2; await exists(join(directory, `${name}.band`)); i++) name = `${base}-${i}`;
  await pressSave(name, directory);
  const saved = join(directory, `${name}.band`);
  await waitUntilStored(saved);
  return saved;
}

/** Closes the open project. Refuses one that was never saved, so nothing is lost. */
export async function closeProject(): Promise<string> {
  const { path } = await openProject();
  if (!(await isStored(path))) {
    throw new Error("This project has never been saved. Call save_project with a title first.");
  }
  await saveProject();
  await run("osascript", ["-e", 'tell application "GarageBand" to close document 1'], { timeout: 40_000 });
  return path;
}
