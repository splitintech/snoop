import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { safeName } from "./names.js";

/** Writes to <dir>/<title>.mid, adding a numeric suffix instead of overwriting. */
export async function saveMidi(dir: string, title: string, data: Buffer): Promise<string> {
  const base = safeName(title, "song");
  await mkdir(dir, { recursive: true });
  for (let i = 1; ; i++) {
    const path = join(dir, i === 1 ? `${base}.mid` : `${base}-${i}.mid`);
    try {
      await writeFile(path, data, { flag: "wx" });
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}
