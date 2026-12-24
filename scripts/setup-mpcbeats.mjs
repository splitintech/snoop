// Owner-supplied media only. No downloader, privilege escalation or settings changes.
import { execFile as exec } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdtemp, readdir, realpath, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, extname, isAbsolute } from "node:path";
import { promisify, parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

const runTool = async (tool, args) => {
  const { stdout, stderr } = await promisify(exec)(
    (["pkgutil", "spctl"].includes(tool) ? "/usr/sbin/" : "/usr/bin/") + tool,
    args,
    { encoding: "utf8" },
  );
  return stdout + "\n" + stderr;
};
async function hash(path) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest("hex");
}
async function local(path, directory) {
  if (!path || !isAbsolute(path) || /[\r\n]/.test(path)) throw Error("Provide an absolute local path.");
  const info = await lstat(path);
  if (!(directory ? info.isDirectory() : info.isFile())) throw Error("Refusing linked or unexpected media.");
  return realpath(path);
}
export async function setup(options, run = runTool) {
  const { team, bundle, sha256, install = false } = options;
  if (!/^[A-Z0-9]{10}$/.test(team ?? "") || !/^[A-Za-z0-9-]+(?:[.][A-Za-z0-9-]+)+$/.test(bundle ?? ""))
    throw Error("Supply the independently verified vendor --team and application --bundle identifiers.");
  const app = async (path) => {
    const source = await local(path, true);
    if (basename(source) !== "MPC Beats.app") throw Error("Expected MPC Beats.app.");
    const validate = async (file) => {
      await run("codesign", ["--verify", "--deep", "--strict", file]);
      const identity = await run("codesign", ["-dv", "--verbose=4", file]);
      if (
        !identity.split(/\r?\n/).includes("TeamIdentifier=" + team) ||
        !identity.split(/\r?\n/).includes("Identifier=" + bundle)
      )
        throw Error("Unexpected MPC Beats signing identity.");
      await run("spctl", ["--assess", "--type", "execute", file]);
      const info = join(file, "Contents/Info.plist");
      const field = async (key) => (await run("plutil", ["-extract", key, "raw", "-o", "-", info])).trim();
      if ((await field("CFBundleIdentifier")) !== bundle || (await field("CFBundleName")) !== "MPC Beats")
        throw Error("Unexpected application.");
      const version = await field("CFBundleShortVersionString");
      if (!version) throw Error("Version missing.");
      return version;
    };
    const version = await validate(source);
    if (!install) return { verified: true, version, installed: false };
    const parent = await local(options.destination, true);
    const folder = await mkdtemp(join(parent, "Snoop-MPC-"));
    const output = join(folder, "MPC Beats.app");
    await run("ditto", [source, output]);
    if ((await validate(output)) !== version) throw Error("Installed app changed during copy.");
    return { verified: true, version, installed: true, MPC_BEATS_APP: output };
  };
  const pkg = async (file) => {
    const path = await local(file, false);
    if (!/MPC[ _-]*Beats.*\.pkg$/i.test(basename(path))) throw Error("Expected an MPC Beats installer.");
    const signature = await run("pkgutil", ["--check-signature", path]);
    if (
      !signature
        .split("\n")
        .some((line) => /^\s*1\.\s*Developer ID Installer:/.test(line) && line.trim().endsWith("(" + team + ")"))
    )
      throw Error("Unexpected installer signer.");
    await run("spctl", ["--assess", "--type", "install", path]);
    if (!install) return { verified: true, installed: false };
    // The owner reviews the package and confirms the installation in Apple's UI.
    // Wait before detaching mounted media. Do not report installation on cancel.
    await run("open", ["-W", "-b", "com.apple.installer", path]);
    return {
      verified: true,
      installerClosed: true,
      installed: null,
      next: "Verify the resulting MPC Beats.app with --source before using it.",
    };
  };
  const ext = extname(options.source ?? "").toLowerCase();
  if (ext === ".app") return app(options.source);
  if (![".dmg", ".pkg"].includes(ext)) throw Error("Supply --source pointing to a vendor .app, .pkg or .dmg.");
  const input = await local(options.source, false);
  if (!/^[a-f0-9]{64}$/.test(sha256 ?? "") || (await hash(input)) !== sha256)
    throw Error("Vendor media SHA-256 mismatch.");
  if (ext === ".pkg") return pkg(input);
  const mount = await mkdtemp(join(tmpdir(), "snoop-mpc-media-"));
  let attached = false;
  try {
    await run("hdiutil", ["attach", "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", mount, input]);
    attached = true;
    const entries = (await readdir(mount)).filter(
      (name) => name === "MPC Beats.app" || /MPC[ _-]*Beats.*\.pkg$/i.test(name),
    );
    if (entries.length !== 1) throw Error("Select one verified app or package directly.");
    const path = join(mount, entries[0]);
    return await (path.endsWith(".app") ? app(path) : pkg(path));
  } finally {
    if (attached) await run("hdiutil", ["detach", mount]);
    await rmdir(mount);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: {
      source: { type: "string" },
      team: { type: "string" },
      bundle: { type: "string" },
      sha256: { type: "string" },
      destination: { type: "string" },
      install: { type: "boolean" },
    },
  });
  if (!values.source) {
    console.error(
      "Supply --source /path/to/vendor/media --team TEAMID --bundle ID and --sha256 HEX for files. Add --install to open Installer or copy the app under --destination DIR.",
    );
    process.exitCode = 2;
  } else console.log(JSON.stringify(await setup(values), null, 2));
}
