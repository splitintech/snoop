// Build the two corrected macOS prebuilds from the exact upstream npm release.
// npm pack @julusian/midi@3.9.0, then pass that tarball as the only argument.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../", import.meta.url));
const vendor = join(root, "vendor/midi");
const upstream = "sha512-nn5ry0YLfJ+u/cxuaGIpsM8XqnkLRIQp9ZNGC+NbOxuTYIZuJmkojLkKFZr+g040P9uAZDUwBevAxWswsyheFA==";
const archive = "julusian-midi-3.9.0-snoop.1.tgz";
const integrity = (path) => "sha512-" + createHash("sha512").update(readFileSync(path)).digest("base64");
const arg = process.argv[2];
if (arg === "--verify") {
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  const entry = lock.packages["node_modules/@julusian/midi"];
  assert.equal(entry.resolved, "file:vendor/midi/" + archive);
  assert.equal(entry.integrity, integrity(join(vendor, archive)));
  console.log("Verified the pinned MIDI driver archive.");
} else {
  if (!arg || process.platform !== "darwin") throw Error("Pass the upstream 3.9.0 tarball on macOS.");
  const input = resolve(arg);
  assert.equal(integrity(input), upstream, "Expected the locked upstream npm release");
  const work = mkdtempSync(join(tmpdir(), "snoop-midi-build-"));
  const pkg = join(work, "package");
  const run = (bin, args, cwd = pkg) => execFileSync(bin, args, { cwd, stdio: "inherit" });
  try {
    run("/usr/bin/tar", ["-xzf", input], work);
    const source = join(pkg, "vendor/rtmidi/RtMidi.cpp");
    const original = readFileSync(source, "utf8");
    const old = "getCoreMidiClientSingleton(const std::string& clientName) throw()";
    assert.equal(original.split(old).length, 5, "Inspect the two declarations and definitions on upgrades");
    let patched = original.replaceAll(old, "getCoreMidiClientSingleton(const std::string& clientName)");
    const create = "OSStatus result = MIDIClientCreate(name, NULL, NULL, &client );";
    const release = "      CFRelease( name );\n\n      CoreMidiClientSingleton = client;";
    assert.equal(patched.split(create).length, 3);
    assert.equal(patched.split(release).length, 3);
    patched = patched
      .replaceAll(release, "      CoreMidiClientSingleton = client;")
      .replaceAll(create, create + "\n      CFRelease( name );");
    writeFileSync(source, patched);
    const cpp = join(pkg, "src-cpp");
    const headers = join(dirname(dirname(process.execPath)), "include/node");
    const require = createRequire(join(root, "package.json"));
    const addonHeaders = dirname(require.resolve("node-addon-api/package.json"));
    const sources = [source, ...["input.cpp", "output.cpp", "midi.cpp"].map((file) => join(cpp, file))];
    const flags = [
      "clang++",
      "-std=c++17",
      "-O2",
      "-fexceptions",
      "-bundle",
      "-undefined",
      "dynamic_lookup",
      "-DNAPI_VERSION=7",
      "-D__MACOSX_CORE__",
      "-I",
      headers,
      "-I",
      addonHeaders,
      "-I",
      join(pkg, "vendor/rtmidi"),
      "-I",
      cpp,
      "-ffile-prefix-map=" + work + "=/snoop-midi",
      "-framework",
      "CoreMIDI",
      "-framework",
      "CoreFoundation",
      "-framework",
      "CoreAudio",
    ];
    for (const [arch, target] of [
      ["arm64", "arm64"],
      ["x64", "x86_64"],
    ]) {
      const output = join(pkg, "prebuilds", "midi-darwin-" + arch, "node-napi-v7.node");
      run("/usr/bin/xcrun", [...flags, "-target", target + "-apple-macos14.0", ...sources, "-o", output]);
      run("/usr/bin/codesign", ["--force", "--sign", "-", "--identifier", "dev.snoop.rtmidi." + arch, output]);
    }
    // Simulate only the operating-system refusal in a disposable build. No device is opened.
    const stub = join(work, "unavailable.cpp");
    writeFileSync(
      stub,
      '#include <CoreMIDI/CoreMIDI.h>\nextern "C" OSStatus SnoopUnavailableClient(CFStringRef, MIDINotifyProc, void*, MIDIClientRef*) { return -304; }\n',
    );
    const probe = join(work, "probe.node");
    run("/usr/bin/xcrun", [...flags, "-DMIDIClientCreate=SnoopUnavailableClient", ...sources, stub, "-o", probe]);
    run(process.execPath, [
      "-e",
      [
        'const assert=require("node:assert/strict"), driver=require(process.argv[1]);',
        "for (const op of [()=>driver.getInputPortNames(),()=>driver.getOutputPortNames(),()=>new driver.Input(()=>{}),()=>new driver.Output()]) assert.throws(op,/initialise RtMidi/);",
        'console.log("CoreMIDI unavailable: input/output discovery and opens returned recoverable errors.");',
      ].join("\n"),
      probe,
    ]);
    const meta = join(pkg, "package.json"),
      data = JSON.parse(readFileSync(meta, "utf8"));
    data.version = "3.9.0-snoop.1";
    writeFileSync(meta, JSON.stringify(data, null, 2) + "\n");
    mkdirSync(vendor, { recursive: true });
    run("npm", ["pack", "--ignore-scripts", "--silent", "--pack-destination", vendor]);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
