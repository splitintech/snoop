import { readdir } from "node:fs/promises";
import { join } from "node:path";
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
