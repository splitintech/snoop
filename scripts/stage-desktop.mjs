// Build a closed set of resources. Never follow npm workspace links or copy a developer's HOME.
import {
  cp,
  copyFile,
  mkdir,
  readFile,
  mkdtemp,
  rm,
  rename,
  writeFile,
  access,
  lstat,
  readdir,
} from "node:fs/promises";
import { constants, existsSync } from "node:fs";
import { dirname, join, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import { setBundledBinModes, verifyOfflineBundle, runtimeResources } from "./phase9/image.mjs";
import { fingerprint } from "./phase9/source.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const native = join(root, "apps/desktop/src-tauri");
const output = join(native, "runtime");
if (process.arch !== "arm64" || process.platform !== "darwin" || !/^v24\./.test(process.version))
  throw new Error("Build the Mac app on arm64 with Node 24.");
const lock = JSON.parse(await readFile(join(root, "package-lock.json"), "utf8")).packages;
const stage = await mkdtemp(join(native, ".runtime-"));
const modules = join(stage, "node_modules");
const copied = new Set();
function include(source) {
  const name = basename(source);
  return (
    !name.startsWith(".") &&
    !/^(test|tests|coverage|node_modules|src-cpp|vendor)$/.test(name) &&
    !/\.(?:test\.m?js|map|tsbuildinfo|d\.ts)$/.test(name) &&
    (!source.includes("/midi/prebuilds/") || source.includes("/midi/prebuilds/midi-darwin-arm64"))
  );
}
async function install(name) {
  if (copied.has(name)) return;
  const place = "node_modules/" + name;
  const entry = lock[place];
  if (!entry) throw new Error("Missing runtime package " + name);
  copied.add(name);
  const relative = entry.link ? entry.resolved : place;
  if (entry.link && !/^packages\/[a-z-]+$/.test(relative)) throw new Error("Invalid workspace " + name);
  const pkg = lock[relative],
    from = join(root, relative),
    dest = join(modules, name);
  if (!pkg || !from.startsWith(root) || !dest.startsWith(modules + "/")) throw new Error("Invalid dependency path");
  const copy = async (file) => {
    await mkdir(dirname(join(dest, file)), { recursive: true });
    await cp(join(from, file), join(dest, file), {
      recursive: true,
      filter: async (path) => {
        if (path !== join(from, file) && !include(path)) return false;
        if ((await lstat(path)).isSymbolicLink()) throw new Error("Unexpected symlink in " + name);
        return true;
      },
    });
  };
  if (!entry.link) await copy("");
  else {
    await copy("package.json");
    if (name === "@snoop/lmms-mcp") {
      // The LMMS adapter executes source modules directly. Exclude private projects,
      // test recordings and anything else not in the reviewed runtime inventory.
      const files = JSON.parse(await readFile(join(root, "apps/desktop/lmms-resources.json"), "utf8"));
      for (const file of files) {
        if (!/^[a-zA-Z0-9_./-]+$/.test(file) || file.split("/").some((part) => !part || part.startsWith(".")))
          throw new Error("Invalid LMMS resource");
        await copy(file);
      }
    } else {
      await copy("dist");
      if (["@snoop/ax", "@snoop/garageband-mcp"].includes(name))
        for (const bin of name === "@snoop/ax" ? ["snoop-ax", "studio-clock", "studio-midi"] : ["gb-helper", "tab-ocr", "gm-render"])
          await copy("bin/" + bin);
      if (["@snoop/garageband-mcp", "@snoop/akai-mcp"].includes(name)) await copy("snoop/toolsets.json");
      if (name === "@snoop/akai-mcp") await copy("templates");
    }
    await setBundledBinModes(dest, pkg.bin);
  }
  for (const dep of Object.keys(pkg.dependencies ?? {})) {
    if (lock[relative + "/node_modules/" + dep]) throw new Error("Review nested dependency before bundling " + dep);
    await install(dep);
  }
}
try {
  await install("@snoop/host");
  await install("@snoop/snoop-mcp");
  await install("@napi-rs/keyring-darwin-arm64");
  await copyFile(process.execPath, join(stage, "node"));
  for (const entry of ["sidecar.mjs", "qualification.mjs", "readback.mjs"])
    await copyFile(join(root, "apps/desktop", entry), join(stage, entry));
  for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) await copyFile(join(root, file), join(stage, file));
  const notices = join(stage, "notices");
  await mkdir(notices);
  const studio = createRequire(join(root, "apps/studio/package.json"));
  for (const name of [
    "react",
    "react-dom",
    "scheduler",
    "lucide-react",
    "@fontsource-variable/dm-sans",
    "@tauri-apps/api",
  ]) {
    const dir = studio.resolve
      .paths(name)
      .map((p) => join(p, name))
      .find((p) => existsSync(join(p, "package.json")));
    if (!dir) throw new Error("Missing studio dependency " + name);
    await copyFile(
      join(dir, name === "@tauri-apps/api" ? "LICENSE-MIT" : "LICENSE"),
      join(notices, name.replace("/", "-") + "-LICENSE"),
    );
  }
  for (const pkg of ["garageband-mcp", "akai-mcp"]) {
    const base = join(root, "packages", pkg, "derived");
    for (const dir of await readdir(base))
      await copyFile(join(base, dir, "LICENSE"), join(notices, pkg + "-" + dir + "-LICENSE"));
  }
  await copyFile(join(root, "packages/garageband-mcp/LICENSE"), join(notices, "garageband-mcp-LICENSE"));
  await copyFile(join(root, "apps/studio/public/Snoop-Manual.pdf"), join(stage, "Snoop-Manual.pdf"));
  const license = resolve(dirname(process.execPath), "../LICENSE");
  await copyFile(license, join(stage, "NODE-LICENSE"));
  for (const file of [
    "node",
    "node_modules/@snoop/ax/bin/snoop-ax",
    "node_modules/@snoop/ax/bin/studio-clock",
    "node_modules/@snoop/ax/bin/studio-midi",
    "node_modules/@snoop/garageband-mcp/bin/gb-helper",
    "node_modules/@snoop/garageband-mcp/bin/gm-render",
    "node_modules/@snoop/garageband-mcp/bin/tab-ocr",
  ])
    await access(join(stage, file), constants.X_OK);
  const load = createRequire(join(stage, "sidecar.mjs"));
  for (const mod of ["@julusian/midi", "@napi-rs/keyring"])
    if (!load.resolve(mod).startsWith(modules + "/")) throw new Error("Unbundled native module");
  await writeFile(
    join(stage, "runtime.json"),
    JSON.stringify({ node: process.version, sourceSha256: await fingerprint(), modules: [...copied].sort() }, null, 2),
  );
  await verifyOfflineBundle(stage);
  const config = JSON.parse(await readFile(join(native, "bundle.json"), "utf8"));
  config.bundle.resources = await runtimeResources(stage);
  await mkdir(join(native, "target"), { recursive: true });
  await writeFile(join(native, "target", "snoop-resources.json"), JSON.stringify(config));
  await rm(output, { recursive: true, force: true });
  await rename(stage, output);
  console.log("Staged Node " + process.version + " with " + copied.size + " packages and five Swift helpers.");
} finally {
  await rm(stage, { recursive: true, force: true });
}
