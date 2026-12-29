// Explicit operator commands. The default package path is local and ad hoc.
// Never rebuild, re-sign, or staple a DMG after the owner has reviewed it.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { readFile, readdir, writeFile, mkdir, mkdtemp, rm, lstat, rename } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { parseArgs } from "node:util";
import { fingerprint } from "./phase9/source.mjs";
import { verifyOfflineBundle, detach } from "./phase9/image.mjs";
import { sha, evidence } from "./phase9/gate.mjs";

const tauri = resolve("apps/desktop/src-tauri");
const appPath = join(tauri, "target/release/bundle/macos/Snoop.app");
const repo = "splitintech/snoop";
const run = (bin, args, timeout = 180000) =>
  execFileSync(bin, args, {
    encoding: "utf8",
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const json = async (p) => JSON.parse(await readFile(p, "utf8"));
const fileHash = async (p) => sha(await readFile(p));
const fresh = async (p, bytes) => writeFile(p, bytes, { flag: "wx", mode: 0o600 });
const git = (...args) => run("git", args);
function cleanHead() {
  assert.equal(git("status", "--porcelain", "-uall"), "", "Use a clean committed checkout");
  return git("rev-parse", "HEAD");
}
export function identity(env) {
  const id = env.SNOOP_DEVELOPER_ID?.trim() ?? "";
  const team = env.SNOOP_TEAM_ID?.trim() ?? "";
  assert.match(team, /^[A-Z0-9]{10}$/, "Set SNOOP_TEAM_ID");
  assert.ok(
    /^Developer ID Application: [^\n\r]+ \([A-Z0-9]{10}\)$/.test(id) && id.endsWith("(" + team + ")"),
    "Developer ID Application and team must match",
  );
  return { id, team };
}
export function productionConfig(env) {
  const profile = env.SNOOP_NOTARY_PROFILE ?? "";
  assert.match(profile, /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/, "Use an existing notarytool Keychain profile");
  return { ...identity(env), profile };
}
const submissionId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function accepted(reply) {
  assert.ok(reply.status === "Accepted" && submissionId.test(reply.id), "Notarization not accepted");
  return reply.id;
}
export function signingArgs(file, id, entitlements) {
  return [
    "--force",
    "--sign",
    id,
    "--options",
    "runtime",
    "--timestamp",
    ...(entitlements ? ["--entitlements", entitlements] : []),
    file,
  ];
}
function sign(file, owner, entitlements, container = false) {
  const args = container
    ? ["--force", "--sign", owner.id, "--timestamp", file]
    : signingArgs(file, owner.id, entitlements);
  run("/usr/bin/codesign", args);
  checkSignature(file, owner.team);
}
function checkSignature(file, team) {
  run("/usr/bin/codesign", ["--verify", "--strict", "--deep", file]);
  const requirement =
    'anchor apple generic and certificate leaf[subject.OU] = "' +
    team +
    '" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists';
  run("/usr/bin/codesign", ["--verify", "-R=" + requirement, file]);
}
function notarize(file, profile) {
  return accepted(
    JSON.parse(
      run(
        "/usr/bin/xcrun",
        [
          "notarytool",
          "submit",
          file,
          "--keychain-profile",
          profile,
          "--wait",
          "--timeout",
          "40m",
          "--output-format",
          "json",
        ],
        2500000,
      ),
    ),
  );
}
function staple(file) {
  run("/usr/bin/xcrun", ["stapler", "staple", file]);
  run("/usr/bin/xcrun", ["stapler", "validate", file]);
}
function assess(file, kind, team) {
  checkSignature(file, team);
  run("/usr/bin/xcrun", ["stapler", "validate", file]);
  const ctx = kind === "open" ? ["--context", "context:primary-signature"] : [];
  run("/usr/sbin/spctl", ["--assess", "--type", kind, ...ctx, file]);
}

async function inspect(app, source) {
  const contents = join(app, "Contents");
  await verifyOfflineBundle(contents);
  const plist = join(contents, "Info.plist");
  assert.equal(run("/usr/bin/plutil", ["-extract", "CFBundleIdentifier", "raw", plist]), "com.splitin.snoop");
  const runtime = join(contents, "Resources/runtime");
  assert.equal((await json(join(runtime, "runtime.json"))).sourceSha256, source, "Wrong candidate build");
  return { runtime, plist };
}
async function prepareSigned(app, work, version, source, owner) {
  const { runtime, plist } = await inspect(app, source);
  for (const k of ["CFBundleShortVersionString", "CFBundleVersion"])
    run("/usr/bin/plutil", ["-replace", k, "-string", version, plist]);
  const modules = join(runtime, "node_modules");
  const addons = (await readdir(modules, { recursive: true })).filter((n) => n.endsWith(".node")).sort();
  assert.ok(
    addons.length >= 2 &&
      addons.some((x) => x.startsWith("@julusian/midi/")) &&
      addons.some((x) => x.startsWith("@napi-rs/keyring-")),
    "Native addons missing",
  );
  for (const addon of addons) sign(join(modules, addon), owner);
  for (const helper of [
    "ax/bin/snoop-ax",
    "ax/bin/studio-clock",
    "ax/bin/studio-midi",
    "garageband-mcp/bin/gb-helper",
    "garageband-mcp/bin/tab-ocr",
    "garageband-mcp/bin/gm-render",
  ])
    sign(join(modules, "@snoop", helper), owner, join(tauri, "Entitlements.plist"));
  sign(join(runtime, "node"), owner, join(tauri, "Node.entitlements.plist"));
  sign(app, owner, join(tauri, "Entitlements.plist"));
  const zip = join(work, "Snoop.zip");
  run("/usr/bin/ditto", ["-c", "-k", "--keepParent", app, zip]);
  const submission = notarize(zip, owner.profile);
  staple(app);
  assess(app, "execute", owner.team);
  return submission;
}
export function versionOf(version) {
  assert.match(
    version ?? "",
    /^(?:[1-9]\d{0,3})\.(?:0|[1-9]\d?)\.(?:0|[1-9]\d?)$/,
    "Pass a release version such as 1.0.0",
  );
  return version;
}
// macOS can take several minutes to attach the temporary source volume.
// Keep image creation separate from the shorter read-only checks. A timeout
// leaves this attempt unqualified and never triggers an automatic rebuild.
const imageCreationTimeout = 600000;

// Do not drive Finder to lay out a background image. Headless machines can
// build exactly the same offline preview without an Automation permission.
async function preview() {
  const source = await fingerprint();
  const output = join(tauri, "target/release/bundle/dmg");
  await mkdir(output, { recursive: true });
  const work = await mkdtemp(join(output, ".preview-"));
  try {
    const stage = join(work, "image");
    await mkdir(stage);
    const app = join(stage, "Snoop.app");
    run("/usr/bin/ditto", ["--noextattr", "--norsrc", appPath, app]);
    await inspect(app, source);
    run("/usr/bin/codesign", ["--verify", "--strict", "--deep", app]);
    const filename = "Snoop_0.0.0_aarch64.dmg",
      dmg = join(work, filename);
    run("/usr/bin/hdiutil", ["create", "-volname", "Snoop", "-format", "UDZO", "-srcfolder", stage, dmg], imageCreationTimeout);
    run("/usr/bin/hdiutil", ["verify", dmg]);
    assert.equal(await fingerprint(), source);
    await rename(dmg, join(output, filename));
    console.log("Built local preview", join(output, filename));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
async function packageApp(options) {
  const owner = options.production ? productionConfig(process.env) : undefined;
  const version = owner ? versionOf(options.version) : "0.0.0";
  assert.ok(owner || !options.version, "Preview builds have no release version");
  const head = owner ? cleanHead() : git("rev-parse", "HEAD");
  const source = await fingerprint();
  const root = join(tauri, "target/candidates");
  await mkdir(root, { recursive: true });
  const output = await mkdtemp(join(root, (owner ? "signed-" : "preview-") + source.slice(0, 8) + "-"));
  console.error("New candidate directory", output);
  const work = await mkdtemp(join(tmpdir(), "snoop-distribution-"));
  try {
    const stage = join(work, "image");
    await mkdir(stage);
    const app = join(stage, "Snoop.app");
    run("/usr/bin/ditto", ["--noextattr", "--norsrc", appPath, app]);
    await inspect(app, source);
    run("/usr/bin/codesign", ["--verify", "--strict", "--deep", app]);
    const submissions = [];
    if (owner) submissions.push(await prepareSigned(app, work, version, source, owner));
    const name = "Snoop_" + version + "_aarch64.dmg",
      image = join(output, name);
    run("/usr/bin/hdiutil", ["create", "-volname", "Snoop", "-format", "UDZO", "-srcfolder", stage, image], imageCreationTimeout);
    if (owner) {
      sign(image, owner, undefined, true);
      submissions.push(notarize(image, owner.profile));
      staple(image);
      assess(image, "open", owner.team);
    }
    const check = JSON.parse(run(process.execPath, ["scripts/qualify-desktop.mjs", image], 480000));
    assert.ok(check.offlineBundleVerified && check.signatureVerified && check.webviewReady && check.scopeVerified);
    assert.equal(check.sourceSha256, source);
    assert.equal(check.sha256, await fileHash(image));
    assert.equal(await fingerprint(), source, "Inputs changed during packaging");
    if (owner) assert.equal(cleanHead(), head);
    const result = {
      kind: owner ? "notarized" : "rehearsal",
      version,
      head,
      sourceSha256: source,
      team: owner?.team ?? null,
      submissions,
      name,
      sha256: check.sha256,
      check,
    };
    await fresh(join(output, "candidate.json"), JSON.stringify(result, null, 2) + "\n");
    await fresh(join(output, "SHA256SUMS"), result.sha256 + "  " + name + "\n");
    console.log(JSON.stringify({ image, ...result }, null, 2));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export function validateCandidate(record, review, team, source, digest) {
  const version = versionOf(record.version);
  assert.equal(record.kind, "notarized");
  assert.equal(record.team, team);
  assert.equal(record.name, "Snoop_" + version + "_aarch64.dmg");
  assert.equal(record.sourceSha256, source);
  assert.equal(record.sha256, digest);
  assert.equal(review.dmgSha256, digest, "Use the exact reviewed DMG");
  assert.equal(record.submissions.length, 2);
  for (const id of record.submissions) assert.match(id, submissionId);
  assert.notEqual(record.submissions[0].toLowerCase(), record.submissions[1].toLowerCase());
  assert.ok(
    record.check.offlineBundleVerified &&
      record.check.webviewReady &&
      record.check.scopeVerified &&
      record.check.signatureVerified,
  );
  assert.equal(record.check.sha256, digest);
  assert.equal(record.check.sourceSha256, source);
  return "v" + version;
}
export function requireRun(runs, head, workflow, event) {
  const matching = runs.workflow_runs.filter(
    (r) =>
      r.head_sha === head &&
      r.head_branch === "main" &&
      r.event === event &&
      r.path === ".github/workflows/" + workflow,
  );
  matching.sort((a, b) => b.run_number - a.run_number);
  assert.ok(
    matching[0]?.status === "completed" && matching[0]?.conclusion === "success",
    "Need a successful " + workflow + " on this main commit",
  );
}
export function requireDraft(release, head, tag, name, digest) {
  assert.ok(
    release.draft && release.tag_name === tag && release.target_commitish === head && release.assets.length === 1,
    "Unexpected draft release",
  );
  assert.ok(
    release.assets[0].name === name &&
      release.assets[0].digest === "sha256:" + digest &&
      release.assets[0].state === "uploaded",
    "Release upload checksum mismatch",
  );
}
// Require an independent approval covering the final PR head. A later
// dismissal or request for changes revokes a review from the same person.
export function requireReviewedMerge(head, pulls, reviews) {
  const merged = pulls.filter(
    (p) => p.base?.repo?.full_name === repo && p.base.ref === "main" && p.merged_at && p.merge_commit_sha === head,
  );
  assert.equal(merged.length, 1, "Need one reviewed PR merged to this exact main commit");
  const pr = merged[0];
  const latest = new Map();
  assert.match(pr.head.sha, /^[0-9a-f]{40}$/);
  for (const r of reviews(pr.number).sort((a, b) => a.id - b.id)) {
    if (
      r.user?.type !== "User" ||
      r.user.id === pr.user.id ||
      !r.user.id ||
      !r.submitted_at ||
      Date.parse(r.submitted_at) > Date.parse(pr.merged_at)
    )
      continue;
    if (["APPROVED", "DISMISSED", "CHANGES_REQUESTED"].includes(r.state)) latest.set(r.user.id, r);
  }
  assert.ok(
    [...latest.values()].some((r) => r.state === "APPROVED" && r.commit_id === pr.head.sha),
    "Missing independent approval for the merged PR head",
  );
  return pr.number;
}
export async function verifyDownload(release, tag, name, digest, size, request = fetch) {
  assert.equal(release.draft, false);
  assert.equal(release.tag_name, tag);
  assert.equal(release.assets.length, 1);
  const asset = release.assets[0];
  assert.equal(asset.name, name);
  assert.equal(asset.size, size);
  assert.equal(asset.state, "uploaded");
  assert.equal(asset.digest, "sha256:" + digest);
  const expected = "https://github.com/" + repo + "/releases/download/" + tag + "/" + name;
  assert.equal(asset.browser_download_url, expected);
  const response = await request(expected, { signal: AbortSignal.timeout(600000), credentials: "omit" });
  assert.equal(response.status, 200, "Release download unavailable");
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    assert.ok(bytes <= size, "Oversized public download");
    hash.update(chunk);
  }
  assert.equal(bytes, size, "Truncated public download");
  assert.equal(hash.digest("hex"), digest, "Public DMG checksum mismatch");
}
async function publish(folder) {
  assert.ok(folder && process.stdin.isTTY, "Use an interactive terminal with --candidate DIR");
  const head = cleanHead(),
    { team } = identity(process.env);
  assert.equal(git("branch", "--show-current"), "main", "Publication is restricted to main");
  run(process.execPath, ["scripts/phase9/gate.mjs"]);
  const record = await json(join(folder, "candidate.json"));
  const image = resolve(folder, "Snoop_" + versionOf(record.version) + "_aarch64.dmg");
  assert.ok((await lstat(image)).isFile());
  const src = await fingerprint();
  const tag = validateCandidate(record, await json(join(evidence, "review.json")), team, src, await fileHash(image));
  assess(image, "open", team);
  const mount = await mkdtemp(join(tmpdir(), "snoop-validation-"));
  let mounted = false;
  try {
    run("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", mount, image]);
    mounted = true;
    const app = join(mount, "Snoop.app");
    const { plist } = await inspect(app, src);
    assert.equal(run("/usr/bin/plutil", ["-extract", "CFBundleShortVersionString", "raw", plist]), record.version);
    assess(app, "execute", team);
  } finally {
    if (mounted) await detach(mount);
    await rm(mount, { recursive: true, force: true });
  }
  const api = (path) => JSON.parse(run("gh", ["api", "--hostname", "github.com", "repos/" + repo + "/" + path]));
  const verifyRemote = () => {
    assert.equal(api("commits/main").sha, head);
    const pages = (path) =>
      JSON.parse(
        run("gh", ["api", "--hostname", "github.com", "--paginate", "--slurp", "repos/" + repo + "/" + path]),
      ).flat();
    requireReviewedMerge(head, pages("commits/" + head + "/pulls"), (n) => pages("pulls/" + n + "/reviews"));
    for (const [file, event] of [
      ["ci.yml", "push"],
      ["release-gate.yml", "workflow_dispatch"],
    ])
      requireRun(api("actions/workflows/" + file + "/runs?head_sha=" + head + "&event=" + event), head, file, event);
    assert.equal(
      api("git/matching-refs/tags/" + tag).some((r) => r.ref === "refs/tags/" + tag),
      false,
      "Tag already exists",
    );
  };
  verifyRemote();
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const text = "PUBLISH " + repo + " " + tag + " " + record.sha256;
    assert.equal(await terminal.question("Type " + text + " to create the public release\n"), text);
  } finally {
    terminal.close();
  }
  assert.equal(cleanHead(), head);
  assert.equal(await fileHash(image), record.sha256);
  verifyRemote();
  const release = (...args) => run("gh", ["release", ...args, "--repo", "github.com/" + repo], 600000);
  release(
    "create",
    tag,
    image,
    "--target",
    head,
    "--draft",
    "--title",
    "Snoop " + tag,
    "--notes",
    "Apple Silicon DMG. SHA-256 " + record.sha256 + ". The optional LMMS plugin is excluded.",
  );
  const draft = api("releases?per_page=100").find((r) => r.tag_name === tag);
  requireDraft(draft, head, tag, basename(image), record.sha256);
  verifyRemote();
  requireDraft(api("releases/" + draft.id), head, tag, basename(image), record.sha256);
  release("edit", tag, "--draft=false");
  const live = api("releases/" + draft.id);
  assert.ok(!live.draft && live.tag_name === tag && api("commits/" + tag).sha === head);
  await verifyDownload(live, tag, basename(image), record.sha256, (await lstat(image)).size);
  console.log("Verified release", live.html_url);
}
if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { production: { type: "boolean" }, version: { type: "string" }, candidate: { type: "string" } },
  });
  assert.equal(positionals.length, 1);
  if (positionals[0] === "preview" && !Object.keys(values).length) await preview();
  else if (positionals[0] === "package" && !values.candidate) await packageApp(values);
  else if (positionals[0] === "publish" && !values.production && !values.version) await publish(values.candidate);
  else throw Error("Use package [--production --version VERSION] or publish --candidate DIR");
}
