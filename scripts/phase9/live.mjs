// Owner-operated qualification. Never auto-approve or issue model calls.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { setTimeout as wait } from "node:timers/promises";
import { modes, operations } from "../../apps/desktop/qualification.mjs";
import { argsFor, seed, verifier } from "./artifacts.mjs";
import { sha, save, validateRun } from "./gate.mjs";
import { identify } from "./devices.mjs";
import { preflight } from "./preflight.mjs";
import { fingerprint } from "./source.mjs";
import { candidateInfo, checkMounted } from "./runtime.mjs";
import { detach } from "./image.mjs";

const command = (cmd, args) => execFileSync(cmd, args, { timeout: 120000, encoding: "utf8" }).trim();
const json = async (path) => JSON.parse(await readFile(path, "utf8"));
const put = (path, value) => writeFile(path, JSON.stringify(value), { flag: "wx", mode: 0o600 });
async function privateFile(path, folder = false) {
  const info = await lstat(path);
  assert.ok(
    (folder ? info.isDirectory() : info.isFile()) && info.uid === process.getuid() && !(info.mode & 0o077),
    "Expected private session",
  );
}
async function claude(root) {
  await privateFile(root, true);
  const client = join(root, "client.json");
  await privateFile(client);
  const { id, mode } = await json(join(root, "session.json"));
  assert.equal(mode, "mcp");
  const { port, token } = await json(client);
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
  const cwd = await mkdtemp(join(root, "claude-"));
  const path = join(root, "transport.json");
  const runtime = join(root, "volume/Snoop.app/Contents/Resources/runtime");
  const args = [join(runtime, "node_modules/@snoop/snoop-mcp/dist/server.js")];
  await put(path, {
    mcpServers: {
      snoop: {
        type: "stdio",
        command: join(runtime, "node"),
        args,
        env: { SNOOP_PORT: String(port), SNOOP_MCP_TOKEN: token },
      },
    },
  });
  try {
    const child = spawn("claude", ["--strict-mcp-config", "--mcp-config", path], { cwd, stdio: "inherit" });
    const exited = once(child, "exit");
    await once(child, "spawn");
    await put(join(root, "launched.json"), { id, pid: child.pid });
    const [code] = await exited;
    if (code !== 0) process.exitCode = 1;
  } finally {
    await unlink(path);
  }
}
async function screenshot(term, what, since) {
  const path = (await term.question("Capture " + what + " now. Enter the absolute PNG path without quotes.\n")).trim();
  assert.ok(path.startsWith("/"), "Absolute screenshot path required");
  const s = await lstat(path);
  assert.ok(
    s.isFile() && s.size > 1024 && s.size < 64 * 1024 * 1024 && s.mtimeMs >= since && s.mtimeMs <= Date.now(),
    "Use a new screenshot",
  );
  const data = await readFile(path);
  assert.equal(data.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.ok(data.readUInt32BE(16) >= 320 && data.readUInt32BE(20) >= 200);
  const metadata = command("/usr/bin/sips", ["-g", "format", "-g", "pixelHeight", path]);
  assert.match(metadata, /format: png\b/);
  return sha(data);
}
async function live(mode, image) {
  assert.ok(modes.includes(mode) && image, "Usage: npm run qualify:session -- local|api|mcp <DMG>");
  const { port, report, device } = await preflight();
  if (mode === "mcp" && !report.claudeCode) report.blockers.push("Install Claude Code");
  if (report.blockers.length) {
    console.error(report.blockers.join("\n"));
    process.exitCode = 2;
    return;
  }
  assert.ok(process.stdin.isTTY, "Run interactively with the owner present");
  const sourceSha256 = await fingerprint();
  const file = await realpath(image);
  const dmgSha256 = sha(await readFile(file));
  const candidate = await candidateInfo(file, sourceSha256, dmgSha256);
  const parent = join(homedir(), "Music", "Snoop-qualification");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  await privateFile(parent, true);
  const root = await mkdtemp(join(parent, mode + "-"));
  const mount = join(root, "volume"),
    app = join(mount, "Snoop.app");
  await mkdir(mount);
  const id = randomBytes(16).toString("hex"),
    songId = "take-" + id;
  await put(join(root, "session.json"), { mode, id });
  const songs = join(root, "songs");
  await seed(songs, songId);
  const proof = await verifier(songs, songId, port);
  const term = createInterface({ input: process.stdin, output: process.stdout });
  const receipts = [],
    manual = {};
  const startedAt = new Date().toISOString();
  let mounted = false,
    child,
    closed = false,
    exit;
  try {
    command("/usr/bin/hdiutil", ["verify", file]);
    command("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", mount, file]);
    mounted = true;
    const { runtimeSha256 } = await checkMounted(mount, file, candidate);
    console.log("Private workspace", root);
    console.log(
      "Close personal projects. Open GarageBand. Stop playback, turn Cycle off and dismiss any dialogs. Use only disposable material.",
    );
    console.log(
      "Verify Snoop Accessibility and Automation in the app. Model use may send data to a provider and incur charges.",
    );
    assert.equal(await term.question("Type START to launch the isolated app. "), "START");
    child = spawn(
      "/usr/bin/open",
      [
        "-n",
        "-W",
        "--env",
        "SNOOP_QUALIFICATION_DIR=" + root,
        ...["MPC_BEATS_APP", "LMMS_EXECUTABLE"].flatMap((key) =>
          process.env[key] ? ["--env", key + "=" + process.env[key]] : [],
        ),
        app,
        "--args",
        "--qualify",
      ],
      { stdio: "inherit" },
    );
    exit = once(child, "exit").then(([code]) => {
      closed = true;
      return code;
    });
    const next = async (match, timeout = 20 * 60 * 1000) => {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline && !closed) {
        const entries = await readdir(root);
        assert.ok(
          !entries.includes("failed.json"),
          "Readback failed. Check permissions, edit visibility and native application state.",
        );
        const files = entries.filter(match);
        assert.ok(files.length <= 1, "Unexpected extra action");
        if (files.length) return json(join(root, files[0]));
        await wait(250);
      }
      throw Error("App closed or timed out. Inspect this session before starting another.");
    };
    assert.deepEqual(await next((f) => f === "started.json", 90000), { id, mode });
    if (mode === "mcp") {
      await next((f) => f === "client.json", 10000);
      console.log("Run in another terminal from the repo", `npm run qualify:claude -- "${root}"`);
      assert.equal((await next((f) => f === "launched.json")).id, id);
    } else {
      console.log(
        "In Model settings, test and select a tool-capable " +
          (mode === "local" ? "Apple on-device loopback model" : "Google Gemini API model") +
          ". Use this profile for all five chat prompts.",
      );
    }
    console.log(
      "Request each step in chat, one at a time. Check all arguments and approve the first three once in Snoop. Do not grant a policy or use slash commands.",
    );
    console.log(
      "Play at 120 BPM for 16 seconds after approval. Include notes in every bar. Use one or two channels, with a short rest before playing.",
    );
    for (const [i, operation] of operations.entries()) {
      if (i === 0) assert.deepEqual(await identify(port), device, "MPK changed before capture");
      const args = argsFor(i, songId, port, proof.project);
      console.log(
        `${i + 1}/5   Please call only ${operation} once with these exact arguments and wait. ${JSON.stringify(args)}`,
      );
      const { manifest, params, controller, ...r } = await next(
        (f) => f.endsWith(".receipt.json") && !receipts.some((a) => a.actionId + ".receipt.json" === f),
      );
      assert.equal(
        controller,
        { local: "apple-on-device", api: "gemini", mcp: "claude-code" }[mode],
        "Unexpected model controller",
      );
      assert.deepEqual(params, args, "Submitted arguments changed");
      assert.ok(
        r.operation === operation && r.session === id && r.origin === mode && r.state === "succeeded",
        "Unexpected receipt. Check Activity.",
      );
      assert.ok(r.approved === i < 3 && r.waiting === r.approved, "Approval path changed");
      if (i === 0) assert.deepEqual(await identify(port), device, "MPK changed during capture");
      await proof.advance(operation, manifest);
      receipts.push({ ...r, controller });
      if (i === 1) {
        console.log(
          "Expose a complete piano roll with one selected track. Keep the same range and track visible during the edit.",
        );
        manual.before = await screenshot(term, "the new GarageBand piano roll before editing", r.completedAt);
        await put(join(root, "check-before.json"), proof.project);
        assert.deepEqual(await next((f) => f === "before.json", 60000), { id, ready: true });
        const after = Date.now();
        console.log("Move one note by hand. Keep the same project open and leave its name unchanged.");
        manual.after = await screenshot(term, "the changed note in the same piano roll", after);
        assert.notEqual(manual.before, manual.after);
        await put(join(root, "check-after.json"), proof.project);
        const { id: readSession, ...delta } = await next((f) => f === "change.json", 60000);
        assert.equal(readSession, id);
        manual.piano = delta;
      }
    }
    console.log(
      "Import the sequence and aligned WAVs into a fresh MPC Beats session. Check track count, start positions and playback.",
      proof.bundleFolder,
    );
    const names = (await term.question("Enter the unique, visible Arrangement track names separated by commas. "))
      .split(",")
      .map((x) => x.trim());
    const bundle = await json(join(proof.bundleFolder, "manifest.json"));
    assert.ok(
      names.every(Boolean) &&
        new Set(names).size === bundle.parts.length + bundle.audio.length &&
        names.length === new Set(names).size,
    );
    console.log(
      "Stop the imported MPC project. In Snoop, inspect and approve the six-second playback measurement for this project only.",
    );
    await put(join(root, "inspect-mpc.json"), names);
    const arrangement = await next((f) => f === "placement.json", 180000);
    assert.equal(arrangement.session, id);
    assert.deepEqual(
      arrangement.placement.map((x) => x.name),
      names,
    );
    assert.ok(arrangement.signal && arrangement.stopped);
    for (const row of arrangement.placement) assert.match(row.start.trim(), /^0*1([.:|])0*1\1(?:0*1\1)?0+$/);
    manual.mpc = {
      measured: arrangement.signal,
      stopped: arrangement.stopped,
      version: arrangement.version,
      tracks: names.length,
      placementDigest: sha(JSON.stringify(arrangement)),
      edition: "beats",
      audible: true,
    };
    manual.imported = await screenshot(term, "the imported MPC Beats arrangement", receipts.at(-1).completedAt);
    manual.confirmed =
      (await term.question(
        "Type CONFIRM if the physical controller, named client, manual edit, activated MPC 3 Beats edition, physical controls, imported rows and audible playback were all correct. ",
      )) === "CONFIRM";
    assert.ok(manual.confirmed);
    console.log("Quit the qualification Snoop window with Command-Q and exit Claude Code if used.");
    assert.equal(await exit, 0);
    assert.equal((await readdir(root)).filter((f) => f.endsWith(".receipt.json")).length, operations.length);
    assert.equal(await fingerprint(), sourceSha256);
    assert.equal(sha(await readFile(file)), dmgSha256);
    const measures = await proof.finish();
    const run = validateRun(
      {
        kind: "live",
        session: id,
        mode,
        sourceSha256,
        dmgSha256,
        startedAt,
        at: new Date().toISOString(),
        deviceBacked: true,
        runtimeSha256,
        portDigest: sha(JSON.stringify({ port, device })),
        claudeCode: mode === "mcp" ? report.claudeCode : null,
        receipts,
        manual,
        measures,
      },
      mode,
      sourceSha256,
    );
    await put(join(root, "verified.json"), run);
    await save(mode, run);
    console.log("Saved sanitized evidence for", mode);
  } finally {
    term.close();
    if (mounted) {
      if (child && !closed) {
        console.error("Quit only the qualification app so its read-only volume can detach.");
        await exit;
      }
      await detach(mount);
    }
  }
}
if (import.meta.main) {
  const [mode, input] = process.argv.slice(2);
  if (mode === "claude") await claude(resolve(input));
  else await live(mode, input);
}
