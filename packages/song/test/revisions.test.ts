import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  createRevision,
  demoSong,
  latestRevision,
  listRevisions,
  readRevision,
  resolveSongsDir,
  RevisionError,
  verifyRevision,
} from "../src/index.js";

let songsDir: string;
beforeEach(async () => {
  songsDir = await mkdtemp(join(tmpdir(), "snoop-songs-"));
});
afterEach(async () => {
  await rm(songsDir, { recursive: true, force: true });
});

test("revisions are numbered, linked to their parent and read-only", async () => {
  const first = await createRevision({ songsDir, song: demoSong(), note: "start" });
  assert.equal(first.revision, 1);
  assert.equal(first.manifest.parent, null);
  assert.deepEqual(first.manifest.parts.map((p) => p.state), ["editable-midi", "editable-midi", "editable-midi"]);

  const second = await createRevision({ songsDir, song: demoSong(), files: [{ path: "parts/bass.mid", data: new Uint8Array([1, 2, 3]) }] });
  assert.equal(second.revision, 2);
  assert.equal(second.manifest.parent, 1);
  assert.equal(second.manifest.parts.find((p) => p.id === "bass")?.file, "parts/bass.mid");

  assert.deepEqual(await listRevisions(songsDir, "demo-124"), [1, 2]);
  assert.equal(await latestRevision(songsDir, "demo-124"), 2);
  assert.equal((await stat(join(second.dir, "song.json"))).mode & 0o222, 0, "song.json is read-only");
  const read = await readRevision(songsDir, "demo-124", 2);
  assert.equal(read.song.title, "Demo 124");
  assert.deepEqual((await verifyRevision(songsDir, "demo-124", 2)).problems, []);
  assert.deepEqual((await readdir(join(songsDir, "demo-124"))).sort(), ["rev-001", "rev-002"], "no leftovers");
});

test("concurrent writers each get their own revision", async () => {
  const results = await Promise.all(Array.from({ length: 6 }, () => createRevision({ songsDir, song: demoSong() })));
  assert.deepEqual(results.map((r) => r.revision).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(await listRevisions(songsDir, "demo-124"), [1, 2, 3, 4, 5, 6]);
});

test("audio parts are committed only when the file and hash match", async () => {
  const wav = new Uint8Array([82, 73, 70, 70]);
  const hash = createHash("sha256").update(wav).digest("hex");
  const song = demoSong();
  const withAudio = (sha256: string) => ({
    ...song,
    parts: [...song.parts, { id: "vox", name: "Vox", kind: "audio" as const, file: "audio/vox.wav", sha256, startTick: 0 }],
  });
  const ok = await createRevision({ songsDir, song: withAudio(hash), files: [{ path: "audio/vox.wav", data: wav }] });
  assert.equal(ok.manifest.parts.at(-1)?.state, "committed-audio");
  const absent = await createRevision({ songsDir, song: withAudio(hash) });
  assert.equal(absent.manifest.parts.at(-1)?.state, "missing");
  const wrong = await createRevision({ songsDir, song: withAudio("f".repeat(64)), files: [{ path: "audio/vox.wav", data: wav }] });
  assert.match(wrong.manifest.parts.at(-1)?.detail ?? "", /does not match/);
  const marked = await createRevision({ songsDir, song: demoSong(), missing: { bass: "GarageBand export failed" } });
  assert.deepEqual(marked.manifest.parts.find((p) => p.id === "bass"), { id: "bass", state: "missing", detail: "GarageBand export failed" });
});

test("unsafe or reserved paths are refused before anything is written", async () => {
  for (const path of ["../escape.mid", "/abs.mid", "song.json", "manifest.json", ".hidden"]) {
    await assert.rejects(createRevision({ songsDir, song: demoSong(), files: [{ path, data: "x" }] }), RevisionError, path);
  }
  await assert.rejects(createRevision({ songsDir, song: demoSong(), missing: { nope: "x" } }), /unknown part/);
  assert.deepEqual(await listRevisions(songsDir, "demo-124"), []);
});

test("verification reports changed, missing and unexpected files", async () => {
  const rev = await createRevision({ songsDir, song: demoSong(), files: [{ path: "parts/drums.mid", data: "abc" }] });
  const file = join(rev.dir, "parts/drums.mid");
  await chmod(file, 0o644);
  await writeFile(file, "changed");
  await writeFile(join(rev.dir, "stray.txt"), "?");
  const { ok, problems } = await verifyRevision(songsDir, "demo-124", 1);
  assert.equal(ok, false);
  assert.deepEqual(problems.sort(), ["parts/drums.mid has changed since it was written", "stray.txt is not listed in the manifest"]);
  await assert.rejects(readRevision(songsDir, "demo-124", 9), (e: unknown) => e instanceof RevisionError && e.code === "not-found");
});

test("the songs folder comes from the argument, then SNOOP_SONGS_DIR, then ~/Music/Snoop", () => {
  assert.equal(resolveSongsDir("/x/y", {}), "/x/y");
  assert.equal(resolveSongsDir(undefined, { SNOOP_SONGS_DIR: "~/Songs" }), join(homedir(), "Songs"));
  assert.equal(resolveSongsDir(undefined, {}), join(homedir(), "Music", "Snoop"));
});
