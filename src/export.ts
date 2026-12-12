import { access, mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { runUiScript } from "./jxa.js";
import { safeName } from "./names.js";

export const EXPORT_FORMATS = { wav: "WAVE", m4a: "AAC", mp3: "MP3", aiff: "AIFF" } as const;
export type ExportFormat = keyof typeof EXPORT_FORMATS;
const EXTENSIONS: Record<ExportFormat, string> = { wav: "wav", m4a: "m4a", mp3: "mp3", aiff: "aif" };

// Drives Share > Export Song to Disk.
const SCRIPT = `
function run([name, folder, format]) {
  bringToFront();
  delay(0.5);
  const dialog = () => pick(garageBand().windows(), UI.exportDialog);

  if (!dialog()) menuItem(UI.shareMenu, UI.exportItem).click();
  const window = until(dialog, "the export dialog");
  goToFolder(window, folder);

  need(pick(window.textFields(), UI.nameField)).value = name;
  window.radioButtons.byName(format).click();
  const cycle = window.checkboxes().find((c) => UI.exportCyclePrefix.some((prefix) => c.name().startsWith(prefix)));
  if (cycle && cycle.value() === 1) cycle.click();
  delay(0.3);
  need(pick(window.buttons(), UI.exportButton)).click();
  until(() => !dialog(), "the dialog to close");
}
`;

/** Returns the path of the exported file. Picks a new name rather than overwriting. */
export async function exportSong(folder: string, title: string, format: ExportFormat): Promise<string> {
  const base = safeName(title, "song");
  await mkdir(folder, { recursive: true });
  let name = base;
  let path = join(folder, `${name}.${EXTENSIONS[format]}`);
  for (let i = 2; await exists(path); i++) {
    name = `${base}-${i}`;
    path = join(folder, `${name}.${EXTENSIONS[format]}`);
  }

  await runUiScript(SCRIPT, [name, folder, EXPORT_FORMATS[format]]);

  // The file is still being written after the dialog closes: wait until it stops growing.
  let size = -1;
  for (let i = 0; i < 240; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const next = await stat(path).then((s) => s.size, () => -1);
    if (next > 0 && next === size) return path;
    size = next;
  }
  throw new Error(`GarageBand did not produce ${path}. Check it for a dialog.`);
}

const exists = (path: string) => access(path).then(() => true, () => false);
