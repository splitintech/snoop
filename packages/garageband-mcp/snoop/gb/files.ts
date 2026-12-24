// Writing files into the output folder without ever overwriting one.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { safeName } from "../../src/names.js";

/** Writes <dir>/<name><ext>, adding -2, -3 … instead of overwriting. Returns the path. */
export async function saveNew(dir: string, name: string, ext: string, data: Uint8Array | string): Promise<string> {
  const base = safeName(name, "file");
  await mkdir(dir, { recursive: true });
  for (let i = 1; ; i++) {
    const path = join(dir, i === 1 ? `${base}${ext}` : `${base}-${i}${ext}`);
    try {
      await writeFile(path, data, { flag: "wx" });
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}
