import { createHash } from "node:crypto";
import { readFile, writeFile, readdir, readlink, lstat } from "node:fs/promises";
import { join, resolve } from "node:path";

const hash = (data) => createHash("sha256").update(data).digest("hex");

// Both apps undergo strict signature verification during packaging. Compare every
// byte of a thin Mach-O except its build UUID and the embedded signature payload.
export function machPayload(bytes) {
  if (bytes.length < 32 || bytes.readUInt32LE() !== 0xfeedfacf) return;
  const commandsEnd = 32 + bytes.readUInt32LE(20);
  if (commandsEnd > bytes.length) throw Error("Invalid Mach-O command table");
  const excluded = [];
  let pos = 32;
  for (let i = 0; i < bytes.readUInt32LE(16); i++) {
    if (pos + 8 > commandsEnd) throw Error("Truncated Mach-O command");
    const command = bytes.readUInt32LE(pos), size = bytes.readUInt32LE(pos + 4);
    if (size < 8 || pos + size > commandsEnd) throw Error("Invalid Mach-O command size");
    if (command === 0x1b) {
      if (size !== 24) throw Error("Invalid Mach-O UUID");
      excluded.push([pos + 8, pos + size]);
    } else if (command === 0x1d) {
      if (size !== 16) throw Error("Invalid Mach-O signature command");
      const at = bytes.readUInt32LE(pos + 8), end = at + bytes.readUInt32LE(pos + 12);
      if (at < commandsEnd || end > bytes.length) throw Error("Invalid Mach-O signature extent");
      excluded.push([at, end]);
    }
    pos += size;
  }
  if (pos !== commandsEnd) throw Error("Mach-O command count mismatch");
  const digest = createHash("sha256");
  let previous = 0;
  for (const [start, end] of excluded.sort((a, b) => a[0] - b[0])) {
    if (start < previous) throw Error("Overlapping Mach-O metadata");
    digest.update(bytes.subarray(previous, start));
    previous = end;
  }
  return digest.update(bytes.subarray(previous)).digest("hex");
}
export async function buildManifest(root, app) {
  const files = [];
  async function walk(rel) {
    const dir = join(app, rel);
    for (const name of (await readdir(dir)).sort()) {
      const path = join(rel, name),
        absolute = join(app, path);
      const info = await lstat(absolute);
      if (info.isDirectory()) {
        files.push({ path, directory: true, mode: info.mode & 0o777 });
        await walk(path);
        continue;
      }
      if (info.isSymbolicLink()) {
        const target = await readlink(absolute);
        files.push({ path, sha: hash("link " + target), mode: info.mode & 0o777, target });
        continue;
      }
      if (!info.isFile()) throw Error("Unexpected package entry " + path);
      const bytes = await readFile(absolute);
      files.push({
        path,
        sha: hash(bytes),
        mode: info.mode & 0o777,
        payload: machPayload(bytes),
        signature: path.endsWith("/_CodeSignature/CodeResources") || undefined,
      });
    }
  }
  await walk("");
  const inputs = {};
  for (const path of [
    "package-lock.json",
    "scripts/inspector/package-lock.json",
    "apps/desktop/src-tauri/Cargo.lock",
    "contracts/tool-schemas.json",
  ])
    inputs[path] = hash(await readFile(join(root, path)));
  const runtime = JSON.parse(await readFile(join(app, "Contents/Resources/runtime/runtime.json"), "utf8"));
  const content = { inputs, source: runtime.sourceSha256, node: runtime.node, modules: runtime.modules, files };
  return { ...content, inventory: hash(JSON.stringify(content)) };
}
export function compareBuilds(first, second) {
  const changed = [],
    metadata = [];
  for (const key of ["inputs", "source", "node", "modules"])
    if (JSON.stringify(first[key]) !== JSON.stringify(second[key])) changed.push(key);
  const a = new Map(first.files.map((f) => [f.path, f])),
    b = new Map(second.files.map((f) => [f.path, f]));
  for (const key of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const x = a.get(key),
      y = b.get(key);
    if (!x || !y || x.directory !== y.directory || x.mode !== y.mode || x.target !== y.target) {
      changed.push(key);
      continue;
    }
    if (x.sha === y.sha) continue;
    if ((x.signature && y.signature) || (x.payload && x.payload === y.payload))
      metadata.push({ path: key, first: x.sha, second: y.sha, kind: x.signature ? "resource signature" : "image UUID or embedded signature" });
    else changed.push(key);
  }
  return { first: first.inventory, second: second.inventory, changed, metadata };
}
if (import.meta.main) {
  const [app, output] = process.argv.slice(2);
  if (!app || !output) throw Error("Pass a Snoop.app path and a new private inventory filename.");
  const manifest = await buildManifest(process.cwd(), resolve(app));
  await writeFile(output, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  console.log("Recorded", manifest.files.length, "package entries", manifest.inventory);
}
