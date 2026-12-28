import { createHash } from "node:crypto";
import { readFile, writeFile, readdir, readlink, lstat } from "node:fs/promises";
import { join, resolve } from "node:path";

const hash = (data) => createHash("sha256").update(data).digest("hex");

// Include each file-backed arm64 Mach-O section. Keep the complete signed-file digest
// separately since load commands, image UUIDs and embedded signatures may vary.
function sectionHash(bytes) {
  if (bytes.length < 32 || bytes.readUInt32LE() !== 0xfeedfacf) return;
  const sections = [];
  for (let index = 0, pos = 32; index < bytes.readUInt32LE(16); index++) {
    const cmd = bytes.readUInt32LE(pos),
      size = bytes.readUInt32LE(pos + 4);
    if (size < 8 || pos + size > bytes.length) throw Error("Invalid Mach-O load command");
    if (cmd === 0x19) {
      const count = bytes.readUInt32LE(pos + 64);
      if (72 + count * 80 > size) throw Error("Invalid Mach-O section table");
      for (let i = 0; i < count; i++) {
        const section = pos + 72 + i * 80,
          offset = bytes.readUInt32LE(section + 48);
        const length = Number(bytes.readBigUInt64LE(section + 40));
        const kind = bytes.readUInt32LE(section + 64) & 255;
        const name = bytes.subarray(section, section + 32).toString("hex");
        if (!length || [1, 12, 18].includes(kind)) {
          sections.push([name, length, kind]);
          continue;
        }
        if (!offset || offset + length > bytes.length) throw Error("Invalid Mach-O section extent");
        sections.push([name, length, kind, hash(bytes.subarray(offset, offset + length))]);
      }
    }
    pos += size;
  }
  if (!sections.length) throw Error("Missing Mach-O sections");
  return hash(JSON.stringify(sections));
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
        await walk(path);
        continue;
      }
      if (info.isSymbolicLink()) {
        const target = await readlink(absolute);
        files.push({ path, sha: hash("link " + target), target });
        continue;
      }
      if (!info.isFile()) throw Error("Unexpected package entry " + path);
      const bytes = await readFile(absolute);
      files.push({
        path,
        sha: hash(bytes),
        mode: info.mode & 0o777,
        sections: sectionHash(bytes),
        signature: path.split("/").includes("_CodeSignature") || undefined,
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
    if (!x || !y || x.mode !== y.mode || x.target !== y.target) {
      changed.push(key);
      continue;
    }
    if (x.sha === y.sha) continue;
    if ((x.signature && y.signature) || (x.sections && x.sections === y.sections))
      metadata.push({ path: key, first: x.sha, second: y.sha });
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
