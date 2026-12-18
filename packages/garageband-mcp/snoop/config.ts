// Snoop's settings for the GarageBand server: where its files go, which toolsets it lists.
import { lstatSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export const GARAGEBAND_APP = "/Applications/GarageBand.app";
export const GARAGEBAND_BUNDLE = "com.apple.garageband10";

const expandHome = (value: string) => (value === "~" || value.startsWith("~/") ? join(homedir(), value.slice(1)) : value);

/**
 * GARAGEBAND_MCP_DIR wins (yuta-ron's variable). Otherwise Snoop keeps GarageBand files in
 * <songs folder>/garageband, so a client that starts the server from any folder never writes there.
 */
export function outputRoot(env: NodeJS.ProcessEnv = process.env, { create = true } = {}): string {
  const songs = env.SNOOP_SONGS_DIR ? expandHome(env.SNOOP_SONGS_DIR) : join(homedir(), "Music", "Snoop");
  const root = resolve(env.GARAGEBAND_MCP_DIR ? expandHome(env.GARAGEBAND_MCP_DIR) : join(songs, "garageband"));
  if (create) mkdirSync(root, { recursive: true });
  return root;
}

export const flag = (env: NodeJS.ProcessEnv, name: string) => /^(1|true|yes|on)$/i.test(String(env[name] ?? "").trim());

/** A folder or file name given by a client, resolved inside the output root. Absolute paths and .. are refused. */
export function insideRoot(root: string, name: string, what = "name"): string {
  if (!name || isAbsolute(name) || name.split(/[\\/]/).includes("..")) {
    throw new Error(`The ${what} must be a name inside ${root}, without .. or an absolute path`);
  }
  const full = resolve(root, name);
  const rel = relative(root, full);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`The ${what} must stay inside ${root}`);
  // A pre-existing link, including a dangling one, could redirect the next mkdir or save.
  // The configured root itself may be a link to the owner's external drive.
  let component = root;
  for (const part of rel.split(sep)) {
    component = join(component, part);
    const stat = lstatSync(component, { throwIfNoEntry: false });
    if (!stat) break;
    if (stat.isSymbolicLink()) throw new Error("The " + what + " must stay inside the output folder without following symbolic links.");
  }
  return full;
}

/** An existing file the client points at: inside the output root, or an absolute path when allowed. */
export function inputFile(root: string, path: string, { absolute = true } = {}): string {
  if (isAbsolute(path)) {
    if (!absolute) throw new Error("Give a file inside the output folder, not an absolute path");
    return resolve(path);
  }
  return insideRoot(root, path, "file");
}
