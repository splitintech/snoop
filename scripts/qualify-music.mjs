// Only use a disposable input. Network and local inference require interactive owner approval.
import { createHost } from "@snoop/host";
import { demoSong, createRevision, verifyRevision } from "@snoop/song";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline/promises";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
const name = process.argv[2];
const root = await mkdtemp(join(tmpdir(), "snoop-music-"));
const host = await createHost({ ephemeral: true, env: { SNOOP_SONGS_DIR: root }, ports: [] });
const d = host.dispatcher;
async function run(tool, args, term) {
  let a = await d.submit("snoop_music_" + tool, args);
  if (a.state === "awaiting_approval") {
    const preview = await d.preview(a.id);
    console.log(tool, preview.input.params);
    if (!term || (await term.question("Type APPROVE for this request only. ")) !== "APPROVE")
      throw Error("Approval withheld");
    a = await d.approve(a.id, a.inputDigest);
  }
  assert.equal(a.state, "succeeded", a.message || a.state);
  return a.result;
}
async function check() {
  if (!name || name.startsWith("--")) {
    console.table(
      (await run("providers", {})).map(({ provider, mode, minSeconds, maxSeconds }) => ({
        provider,
        mode,
        minSeconds,
        maxSeconds,
      })),
    );
    console.log("Capability catalogue only. Live qualification requires an engine and --live.");
    process.exitCode = 2;
    return;
  }
  if (!process.argv.includes("--live") || !process.stdin.isTTY || !["ace-step", "lyria-4"].includes(name)) {
    console.log("Blocked. Select ACE-Step or Lyria on a supervised terminal using --live.");
    process.exitCode = 2;
    return;
  }
  // Explicit input file avoids secrets in argv, MCP arguments, stdout or the test store.
  const config = process.env.SNOOP_MUSIC_QUALIFICATION_SETTINGS;
  if (!config) {
    console.log("Set SNOOP_MUSIC_QUALIFICATION_SETTINGS to private test provider settings.");
    process.exitCode = 2;
    return;
  }
  const { lstat } = await import("node:fs/promises");
  const info = await lstat(config);
  assert.ok(info.isFile() && info.uid === process.getuid() && !(info.mode & 0o077) && info.size <= 8192);
  const cap = d.music.configure(JSON.parse(await readFile(config, "utf8")));
  assert.equal(cap.provider, name);
  const term = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const song = demoSong();
    await createRevision({ songsDir: root, song, expectedLatest: null });
    const id = randomUUID(),
      seconds = 60;
    await run(
      "generate",
      {
        provider: name,
        requestId: id,
        prompt: "Gentle piano with a syncopated bass line",
        seconds,
        destination: cap.destination,
        costLimitCents: cap.requestCents,
      },
      term,
    );
    let state;
    for (let i = 0; i < 1802; i++) {
      state = await run("status", { id });
      if (state.state !== "running") break;
      await wait(1000);
    }
    assert.equal(state.state, "complete");
    assert.ok(state.seconds > 16);
    await run("preview", { id, start: 0, end: 12 }, term);
    assert.equal(await term.question("Type HEARD to confirm sound. "), "HEARD");
    for (const [i, clip] of [{ id }, { id, start: 1, end: 16 }].entries()) {
      const { sha256 } = await run("select_clip", clip);
      const saved = await run(
        "import",
        { songId: song.id, revision: 1 + i, bar: i + 1, name: "Generation", clip, sha256 },
        term,
      );
      assert.equal(saved.revision, i + 2);
      assert.equal(saved.startTick, i * song.ppq * 4);
      for (let n = 1; n <= saved.revision; n++) assert.ok((await verifyRevision(root, song.id, n)).ok);
    }
    console.log("Verified", name, "generation, preview, full and excerpt imports", root);
  } finally {
    term.close();
  }
}
try {
  await check();
} finally {
  await host.close();
}
