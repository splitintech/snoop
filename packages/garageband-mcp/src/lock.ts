import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const LOCK_DIR = join(tmpdir(), "garageband-mcp.lock");

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * GarageBand has one window and one project, so only one caller may drive it at a time,
 * across every running copy of this server.
 */
export async function withLock<T>(task: () => Promise<T>, dir = LOCK_DIR): Promise<T> {
  const busy = "Another agent is operating GarageBand. Try again in a moment.";
  const owner = join(dir, "pid");
  try {
    await mkdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    // Take over only a lock whose owner has exited.
    const pid = Number(await readFile(owner, "utf8").catch(() => ""));
    if (!pid || isAlive(pid)) throw new Error(busy);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir).catch(() => {
      throw new Error(busy);
    });
  }
  try {
    await writeFile(owner, String(process.pid));
    return await task();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
