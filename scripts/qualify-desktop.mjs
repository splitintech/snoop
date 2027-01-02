// Verify the packaged files in isolation. No personal state, credentials or permission requests.
import { fingerprint } from "./phase9/source.mjs";
import { detach, verifyOfflineBundle } from "./phase9/image.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, access, writeFile, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { createRevision, demoSong, verifyRevision } from "@snoop/song";
import { fileURLToPath } from "node:url";

const bundle = fileURLToPath(new URL("../apps/desktop/src-tauri/target/release/bundle/", import.meta.url));
const { values, positionals } = parseArgs({
  options: { inspector: { type: "boolean", default: false } },
  allowPositionals: true,
});
assert.ok(positionals.length <= 1, "Pass the path to one local Snoop DMG");
const [providedImage] = positionals;
const images = providedImage
  ? []
  : (await readdir(join(bundle, "dmg"))).filter((file) => /^Snoop_.*_aarch64\.dmg$/.test(file));
if (!providedImage) assert.equal(images.length, 1, "Pass the path to one local Snoop DMG");
const image = providedImage ? resolve(providedImage) : join(bundle, "dmg", images[0]);
const scratch = await mkdtemp(join(tmpdir(), "snoop-dmg-"));
const mount = join(scratch, "volume");
const app = join(mount, "Snoop.app");
const resources = join(app, "Contents/Resources/runtime");
const out = join(scratch, "stdout.log"),
  err = join(scratch, "stderr.log");
const run = (cmd, args, timeout = 120000) => execFileSync(cmd, args, { encoding: "utf8", timeout }).trim();
const env = {
  HOME: scratch,
  TMPDIR: scratch,
  PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
  SNOOP_EPHEMERAL: "1",
  SNOOP_SONGS_DIR: join(scratch, "songs"),
  SNOOP_STATE_DIR: join(scratch, "state"),
};

function editorProcesses() {
  const rows = run("/bin/ps", ["-axo", "pid=,comm="]).split("\n");
  return rows.map((row) => row.trim()).filter((row) =>
    /\/Applications\/(?:GarageBand|LMMS|MPC(?: Beats)?)\.app\/Contents\/MacOS\//.test(row)).sort();
}
async function documentInventory(folder) {
  const documents = [];
  async function walk(dir, rel) {
    const entries = await readdir(dir, { withFileTypes: true }).catch((e) => { if(e.code === "ENOENT") return []; throw e; });
    for (const entry of entries) {
      const name = join(rel, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (/\.(?:band|mmpz?|xpj)$/i.test(entry.name) || /^rev-\d+$/.test(entry.name)) documents.push(name);
      else if (entry.isDirectory()) await walk(join(dir, entry.name), name);
    }
  }
  await walk(folder, "");
  return documents.sort();
}
async function qualifyInspector(node, client, toolbox, request) {
  const cli = process.env.SNOOP_INSPECTOR_BIN || resolve("scripts/inspector/node_modules/.bin/mcp-inspector");
  await access(cli, constants.X_OK).catch(() => {
    throw Error("Run npm run inspector:setup or set SNOOP_INSPECTOR_BIN");
  });
  const config = join(scratch, "inspector.json");
  await writeFile(config, JSON.stringify({
    mcpServers: {
      snoop: {
        command: node,
        args: [join(resources, "node_modules/@snoop/snoop-mcp/dist/server.js")],
        env: { ...env, SNOOP_PORT: String(client.port), SNOOP_MCP_TOKEN: client.token },
      },
    },
  }), { flag: "wx", mode: 0o600 });
  const invoke = (method, extra = []) => {
    try {
      // Use the raw MCP response, as in the standalone Inspector qualification.
      const stdout = execFileSync(cli, ["--cli", "--config", config, "--server", "snoop", "--method", method, ...extra], {
        env: { ...env, PATH: process.env.PATH },
        cwd: scratch,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 60000,
        maxBuffer: 16 * 1024 * 1024,
      });
      return JSON.parse(stdout);
    } catch (error) {
      throw Error("Packaged MCP Inspector " + method + " failed (" + (error.code ?? error.signal ?? error.status ?? error.name) + ")");
    }
  };
  const call = (tool, args) => {
    const result = invoke("tools/call", ["--tool-name", tool, "--tool-args-json", JSON.stringify(args)]);
    assert.ok(!result.isError, tool);
    return JSON.parse(result.content.find((item) => item.type === "text").text);
  };
  const inventory = invoke("tools/list");
  const tools = Array.isArray(inventory) ? inventory : inventory.tools;
  assert.ok(Array.isArray(tools), "Inspector did not return a tool inventory");
  const exposed = tools.filter((tool) => tool._meta?.["snoop/toolset"]);
  const core = toolbox.filter((tool) => tool.toolset.endsWith(".core"));
  assert.deepEqual(exposed.map((tool) => tool.name).sort(), core.map((tool) => tool.name).sort());
  const session = call("snoop_search_tools", { query: "snoop_session_", limit: 100 });
  const sessionNames = toolbox.filter((tool) => tool.toolset === "snoop.session").map((tool) => tool.name).sort();
  assert.deepEqual(session.tools.map((tool) => tool.name).sort(), sessionNames);

  const song = { ...demoSong(), id: "inspector-smoke" };
  await createRevision({ songsDir: env.SNOOP_SONGS_DIR, song, expectedLatest: null });
  const source = { songId: song.id, revision: 1 };
  const read = call("snoop_call_tool", { name: "snoop_session_inspect", arguments: source });
  assert.equal(read.state, "succeeded");
  assert.equal(read.result.session, null);
  assert.deepEqual(read.result.lanes.map((lane) => lane.id), song.parts.map((part) => part.id));

  const proposed = call("snoop_send_to_garageband", source);
  assert.equal(proposed.state, "awaiting_approval");
  const preview = await request("actions/" + proposed.id + "/preview");
  assert.equal(preview.inputDigest, proposed.inputDigest);
  assert.deepEqual(preview.input.params, source);
  assert.equal((await request("actions/" + proposed.id + "/cancel", {})).state, "cancelled");
  const final = call("snoop_status", { id: proposed.id });
  assert.equal(final.state, "succeeded");
  assert.equal(final.result.state, "cancelled");
  assert.ok((await verifyRevision(env.SNOOP_SONGS_DIR, song.id, source.revision)).ok);
  return {
    client: "MCP Inspector CLI",
    exposedTools: tools.length,
    sessionTools: sessionNames.length,
    inspectedLanes: read.result.lanes.length,
    garageBandProposal: final.result.state,
    originalVerified: true,
  };
}
async function probe() {
  const manual = await readFile(join(resources, "Snoop-Manual.pdf"));
  assert.equal(manual.subarray(0, 5).toString(), "%PDF-");
  assert.ok(
    manual.equals(await readFile(new URL("../apps/studio/public/Snoop-Manual.pdf", import.meta.url))),
    "Packaged user manual differs from the Studio PDF",
  );
  const node = join(resources, "node");
  const manifest = JSON.parse(await readFile(join(resources, "runtime.json"), "utf8"));
  assert.equal(manifest.sourceSha256, await fingerprint(), "DMG differs from current Snoop sources");
  assert.match(manifest.node, /^v24\./);
  for (const path of [
    "node",
    "node_modules/@snoop/akai-mcp/dist/snoop/server.js",
    "node_modules/@snoop/garageband-mcp/dist/snoop/server.js",
    "node_modules/@snoop/lmms-mcp/server.mjs",
    "node_modules/@snoop/ax/bin/snoop-ax",
    "node_modules/@snoop/ax/bin/studio-clock",
    "node_modules/@snoop/ax/bin/studio-midi",
    "node_modules/@snoop/garageband-mcp/bin/gb-helper",
    "node_modules/@snoop/garageband-mcp/bin/tab-ocr",
    "node_modules/@snoop/garageband-mcp/bin/gm-render",
  ])
    await access(join(resources, path), constants.X_OK);
  for (const path of [
    "readback.mjs",
    "node_modules/@snoop/snoop-mcp/dist/server.js",
    "NODE-LICENSE",
    "notices/@fontsource-variable-dm-sans-LICENSE",
    "notices/lucide-react-LICENSE",
  ])
    await access(join(resources, path));
  // A mounted volume has no workspace node_modules ancestor.
  execFileSync(node, ["-e", 'require("@julusian/midi");require("@napi-rs/keyring");'], {
    cwd: resources,
    env,
    timeout: 15000,
  });
  const session = { mode: "mcp", id: "0".repeat(32) };
  await writeFile(join(scratch, "session.json"), JSON.stringify(session), { flag: "wx", mode: 0o600 });
  const scope = join(scratch, "client.json");
  const before = editorProcesses(), documentsBefore = await documentInventory(env.SNOOP_SONGS_DIR);
  const child = spawn(node, [join(resources, "sidecar.mjs")], {
    cwd: scratch,
    env: { ...env, SNOOP_EPHEMERAL: "0", SNOOP_QUALIFICATION_DIR: scratch },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exit = once(child, "exit");
  const timer = setTimeout(() => child.kill("SIGKILL"), values.inspector ? 360000 : 60000);
  try {
    const [line] = await Promise.race([once(createInterface({ input: child.stdout }), "line"), exit]);
    assert.equal(typeof line, "string", "Sidecar did not start");
    const { token, port } = JSON.parse(line);
    assert.ok(
      /^[a-f0-9]{64}$/.test(token) && Number.isInteger(port) && port > 0 && port <= 65535,
      "Invalid startup handshake",
    );
    const url = "http://127.0.0.1:" + port + "/v1/";
    assert.deepEqual(JSON.parse(await readFile(join(scratch, "started.json"), "utf8")), session);
    assert.equal((await stat(scope)).mode & 0o777, 0o600);
    const client = JSON.parse(await readFile(scope, "utf8"));
    assert.equal(port, client.port);
    assert.ok(client.token !== token && /^[a-f0-9]{64}$/.test(client.token));
    const rejected = await fetch(url + "actions", { headers: { authorization: "Bearer " + client.token } });
    assert.equal(rejected.status, 403);
    const denied = await fetch(url + "tools", { redirect: "error" });
    assert.ok([401, 403].includes(denied.status));
    async function request(route, body) {
      const r = await fetch(url + route, {
        headers: { authorization: "Bearer " + token, "content-type": "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(30000),
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
      assert.ok(r.ok, route + " failed");
      return r.json();
    }
    const tools = await request("tools");
    const automation = [
      "gb_move_piano_note",
      "gb_insert_audio_unit",
      "gb_audition_audio_unit",
      "mpcbeats_import_bundle",
      "mpcbeats_activate_mapping",
      "mpcbeats_open_project",
      "mpcbeats_verify_playback",
      "snoop_master",
    ];
    for (const name of automation) {
      const tool = tools.find((t) => t.name === name);
      assert.ok(
        tool && ["write", "destructive"].includes(tool.risk) && tool.job,
        name + " must be an approval-gated job",
      );
    }
    const sessionTools = tools.filter((t) => t.toolset === "snoop.session");
    const reads = ["inspect", "preview", "watch"];
    for (const op of [
      ...reads,
      "arrange",
      "collect_lmms",
      "bind",
      "disconnect",
      "extract",
      "import",
      "notes",
      "mix",
      "preset",
      "settings",
      "snapshot",
      "tempo",
      "transport",
    ]) {
      const name = "snoop_session_" + op;
      const tool = sessionTools.find((t) => t.name === name);
      assert.equal(tool?.risk, reads.includes(op) ? "read" : "write", name + " missing or wrong access level");
    }
    assert.equal(tools.find((t) => t.name === "snoop_master_review")?.risk, "read");
    const checks = {};
    for (const name of [
      "snoop_list_songs",
      "lmms_environment",
      "akai_detect_mpk",
      "mpcbeats_status",
      "akai_midi_ports",
      "snoop_capabilities",
      "gb_check_permissions",
    ]) {
      assert.ok(tools.some((t) => t.name === name));
      const r = await request(
        "call",
        name === "gb_check_permissions" ? { name, arguments: { passive: true } } : { name },
      );
      assert.equal(r.state, "succeeded", name);
      if (name === "snoop_list_songs") assert.deepEqual(r.result, []);
      if (name === "gb_check_permissions")
        assert.ok(Object.values(r.result.helpers).length === 4 && Object.values(r.result.helpers).every(Boolean));
      checks[name] = r.state;
    }
    const after = editorProcesses(), documentsAfter = await documentInventory(env.SNOOP_SONGS_DIR);
    assert.deepEqual(after, before, "Passive startup changed the running editors");
    assert.deepEqual(documentsAfter, documentsBefore, "Passive startup created a document");
    const inspector = values.inspector ? await qualifyInspector(node, client, tools, request) : undefined;
    if (inspector) assert.deepEqual(editorProcesses(), before, "Cancelled MCP proposal changed the running editors");
    return {
      passiveStartup: { editorCount: after.length, newProcesses: 0, newDocuments: 0 },
      sourceSha256: manifest.sourceSha256,
      scopeVerified: true,
      inspector,
      node: manifest.node,
      packages: manifest.modules.length,
      tools: tools.length,
      automation,
      sessionTools: sessionTools.map((t) => t.name),
      checks,
    };
  } finally {
    child.stdin.end();
    const [code] = await exit;
    clearTimeout(timer);
    assert.equal(code, 0, "Sidecar must stop on parent pipe closure");
    await assert.rejects(access(scope), { code: "ENOENT" });
  }
}
// Correlate only this launch. Some macOS configurations redact log entries.
// Return observations, never raw system logs, paths, PIDs or consent decisions.
function attribution(pid) {
  try {
    const entries = run(
      "/usr/bin/log",
      [
        "show",
        "--info",
        "--last",
        "3m",
        "--style",
        "compact",
        "--predicate",
        'process == "tccd" AND eventMessage CONTAINS "com.splitin.snoop" AND eventMessage CONTAINS "pid=' + pid + ',"',
      ],
      30000,
    ).split("\n");
    const match = (...terms) =>
      entries.some((line) => terms.every((term) => line.includes(term))) ? "com.splitin.snoop" : "unobserved";
    return {
      accessibility: match("kTCCServiceAccessibility", "Sub:{com.splitin.snoop}"),
      helperResponsible: match("responsible={TCCDProcess: identifier=com.splitin.snoop", "identifier=dev.snoop.ax"),
      appleEvents: match(
        "accessing={TCCDProcess: identifier=com.splitin.snoop",
        "requesting={TCCDProcess: identifier=com.apple.appleeventsd",
      ),
    };
  } catch {
    return { status: "unobserved" };
  }
}
let attached = false;
try {
  await mkdir(mount);
  run("/usr/bin/hdiutil", ["verify", image]);
  run("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", mount, image]);
  attached = true;
  run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
  const signature = spawnSync("/usr/bin/codesign", ["--display", "--verbose=2", app], { encoding: "utf8", timeout: 15000 });
  assert.equal(signature.status, 0, "Unable to identify the app signature");
  const signing = /^Signature=adhoc$/m.test(signature.stderr)
    ? "ad-hoc"
    : /^Authority=Developer ID Application:/m.test(signature.stderr) ? "developer-id" : "other";
  const identifier = run("/usr/bin/plutil", [
    "-extract",
    "CFBundleIdentifier",
    "raw",
    join(app, "Contents/Info.plist"),
  ]);
  assert.equal(identifier, "com.splitin.snoop");
  assert.ok(
    run("/usr/bin/plutil", [
      "-extract",
      "NSAppleEventsUsageDescription",
      "raw",
      join(app, "Contents/Info.plist"),
    ]).includes("Automation"),
  );
  await verifyOfflineBundle(join(app, "Contents"));
  const result = await probe();
  // LaunchServices assigns the bundle identity. The app exits after the actual WebView has initialized.
  run("/usr/bin/open", ["-n", "-W", "-g", "--stdout", out, "--stderr", err, app, "--args", "--smoke-test"]);
  const log = await readFile(out, "utf8");
  const launchPid = Number(log.match(/Snoop smoke PID (\d+)/)?.[1]);
  assert.ok(launchPid > 0, "No confirmation of app launch");
  const visibleTools = log.match(/Snoop WebView connected to (\d+) tools/)?.[1];
  const timeout = (await readFile(err, "utf8")).includes("readiness timed out");
  assert(visibleTools !== undefined, "Packaged WebView did not acknowledge startup" + (timeout ? " before its deadline" : ""));
  assert.equal(Number(visibleTools), result.tools, "Packaged WebView and sidecar must expose the same tool count");
  console.log(
    JSON.stringify(
      {
        identifier,
        sha256: createHash("sha256")
          .update(await readFile(image))
          .digest("hex"),
        ...result,
        signatureVerified: true,
        signing,
        offlineBundleVerified: true,
        manualVerified: true,
        webviewReady: true,
        passiveAttribution: attribution(launchPid),
      },
      null,
      2,
    ),
  );
} finally {
  if (attached) await detach(mount);
  await rm(scratch, { recursive: true, force: true });
}
