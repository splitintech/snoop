import { chmod, lstat, readdir } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { execFileSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";

// LaunchServices and WebKit can retain a reference briefly after open -W.
// Never force an eject or delete a directory while it still contains a mount.
export async function detach(mount) {
  for (let attempt = 0; ; attempt++) {
    try {
      execFileSync("/usr/bin/hdiutil", ["detach", mount], { timeout: 45000, stdio: "pipe" });
      return;
    } catch (e) {
      if (attempt >= 3 || (e.status !== 16 && !String(e.stderr).includes("Resource busy"))) throw e;
      await wait(1500 * (attempt + 1));
    }
  }
}

// npm can set bin permissions before or after TypeScript emits a workspace's CLI.
// The staged runtime includes only the launchers selected by its package allowlist.
export async function setBundledBinModes(directory, bins = {}) {
  const root = resolve(directory);
  for (const bin of new Set(Object.values(bins))) {
    const file = resolve(root, bin);
    if (!file.startsWith(root + sep)) throw Error("CLI outside the staged package");
    const stat = await lstat(file).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!stat) continue;
    if (!stat.isFile()) throw Error("Expected a regular bundled CLI");
    await chmod(file, 0o755);
  }
}

// The preview ships the socket client and offline editor. A native LMMS
// plug-in belongs in a separately reviewed distribution.
export async function verifyOfflineBundle(root) {
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw Error("Unexpected link in Snoop bundle");
      if (/(?:^|lib)(?:snoopbridge|agentbridge)|^lmms-bridge$|\.(?:so|dylib)(?:\.\d+)*$/i.test(entry.name))
        throw Error("Unexpected native plugin in Snoop bundle: " + entry.name);
      if (entry.isDirectory()) await walk(join(directory, entry.name));
    }
  }
  await walk(root);
}

// Keep Finder files created after staging out of the signed app. Tauri's
// recursive directory mapping otherwise takes a second, different inventory.
export async function runtimeResources(root) {
  const files = [];
  async function visit(dir) {
    for (const e of await readdir(join(root, dir), { withFileTypes: true })) {
      if (e.name === ".DS_Store") continue;
      const relative = join(dir, e.name);
      if (e.isDirectory()) await visit(relative);
      else if (e.isFile() && ![..."*?[]"].some(c => relative.includes(c))) files.push(join("runtime", relative));
      else throw Error("Unexpected runtime resource " + relative);
    }
  }
  await visit("");
  return Object.fromEntries(files.sort().map(file => [file, file]));
}
