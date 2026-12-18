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
