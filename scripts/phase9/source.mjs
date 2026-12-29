import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, lstat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const cwd = fileURLToPath(new URL("../../", import.meta.url));
// Include unstaged work and new files. Evidence and generated bundles must
// never participate in their own digest.
export async function fingerprint() {
  const paths = execFileSync(
    "git",
    [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      "apps",
      "bridges",
      "packages",
      "contracts",
      "vendor/spiderman",
      "vendor/midi",
      "LICENSE",
      "THIRD_PARTY_NOTICES.md",
      "package.json",
      "package-lock.json",
      "tsconfig*.json",
      "scripts",
      "tests",
      ".github/workflows/release-gate.yml",
      ".github/workflows/ci.yml",
      ".github/workflows/preview.yml",
      ".npmrc",
      ".oxlintrc.json",
      ".nvmrc",
      "rust-toolchain.toml",
    ],
    { cwd, encoding: "utf8" },
  )
    .split("\0")
    .filter(Boolean);
  const hash = createHash("sha256");
  for (const name of [...new Set(paths)].sort()) {
    const file = join(cwd, name);
    const stat = await lstat(file).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    if (!stat) continue; // tracked deletion in a dirty checkout
    if (!stat.isFile()) throw Error("Unexpected source type " + name);
    hash.update(name + "\0" + stat.size + "\0").update(await readFile(file));
  }
  return hash.digest("hex");
}
