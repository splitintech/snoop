// Opening and closing projects without GarageBand's own dialogs.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runAppleScript } from "@snoop/ax";
import { GARAGEBAND_BUNDLE } from "../config.js";

const run = promisify(execFile);

/** Opens a file in GarageBand through Launch Services, which also starts GarageBand if needed. */
export async function openFile(path: string): Promise<void> {
  await run("/usr/bin/open", ["-b", GARAGEBAND_BUNDLE, path], { timeout: 30_000 });
}

/** Closes the open project without saving it. Its unsaved changes are lost. */
export async function closeDiscarding(): Promise<void> {
  await runAppleScript("on run argv\n  tell application id (item 1 of argv) to close document 1 saving no\nend run", [GARAGEBAND_BUNDLE], 40_000);
}
