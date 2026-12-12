import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface Status {
  running: boolean;
  documents: { name: string; modified: boolean; path: string | null }[];
}

// Checks running() first so that asking for the status never launches GarageBand.
const STATUS_SCRIPT = `
const app = Application("GarageBand");
const running = app.running();
JSON.stringify({
  running,
  documents: running
    ? app.documents().map((d) => ({ name: d.name(), modified: d.modified(), path: d.path() ?? null }))
    : [],
});
`;

export async function getStatus(): Promise<Status> {
  const { stdout } = await run("osascript", ["-l", "JavaScript", "-e", STATUS_SCRIPT], { timeout: 20_000 });
  return JSON.parse(stdout);
}

export async function openMidi(path: string): Promise<void> {
  const file = resolve(path);
  if (![".mid", ".midi"].includes(extname(file).toLowerCase())) throw new Error(`Not a MIDI file: ${file}`);
  await access(file);

  // Any open project blocks: a new import reports itself unmodified although it is not saved.
  const [open] = (await getStatus()).documents;
  if (open) {
    throw new Error(`GarageBand already has "${open.name}" open. Save and close it first.`);
  }
  await run("open", ["-a", "GarageBand", file], { timeout: 20_000 });
}
