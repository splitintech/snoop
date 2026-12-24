// Only use a disposable input. Network and local inference require interactive owner approval.
import { createHost } from "@snoop/host";
import { demoSong, createRevision, verifyRevision, tickToSeconds, decodeAudio, RATE } from "@snoop/song";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline/promises";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
const name = process.argv[2];
const root = await mkdtemp(join(tmpdir(), "snoop-music-"));
const live = process.argv.includes("--live") && process.stdin.isTTY && !!name;
const host = await createHost({
  ephemeral: true,
  env: {
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    TMPDIR: process.env.TMPDIR,
    SNOOP_SONGS_DIR: root,
    SNOOP_STATE_DIR: join(root, "state"),
    LMMS_EXECUTABLE: process.env.LMMS_EXECUTABLE,
  },
  ...(!live && { ports: [] }),
});
const d = host.dispatcher;
async function run(tool, args, term) {
  let a = await d.submit("snoop_music_" + tool, args);
  if (a.state === "awaiting_approval") {
    const preview = await d.preview(a.id);
    // Interactive review only. Never write lyrics, prompts or credentials to qualification logs.
    const { prompt, lyrics, ...safe } = preview.input.params;
    console.log(tool, safe, { prompt: !!prompt, lyrics: !!lyrics });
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
  if (!live || !(await run("providers", {})).some((p) => p.provider === name && p.mode !== "guided")) {
    console.log("Blocked. Select a supported provider on a supervised terminal using --live.");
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
    const target = { provider: name, destination: cap.destination };
    const check = await run("check", target, term);
    assert.ok(
      check.verified && cap.reviewedTerms,
      "Review model terms, hardware and output rights in provider settings",
    );
    const prompt = (await term.question("Enter your own disposable test description (required). ")).trim();
    assert.ok(prompt.length && prompt.length <= 2000);
    const seconds = Math.min(60, check.maxSeconds);
    let rev = 1;
    for (const mode of cap.lyrics ? ["instrumental", "lyrics"] : ["instrumental"]) {
      const id = randomUUID();
      const lyrics =
        mode === "lyrics"
          ? (await term.question("Enter your own disposable lyric test input (required). ")).trim()
          : "";
      if (mode === "lyrics") assert.ok(lyrics.length && lyrics.length <= 2000);
      await run(
        "generate",
        { ...target, requestId: id, prompt, seconds, costLimitCents: cap.requestCents, ...(lyrics && { lyrics }) },
        term,
      );
      let state;
      for (let i = 0; i < 1802; i++) {
        state = await run("status", { id });
        if (!["running", "queued"].includes(state.state)) break;
        await wait(1000);
      }
      assert.equal(state.state, "complete");
      assert.ok(
        state.durationVerified && state.formatVerified && state.requestedSeconds === seconds,
        "Provider duration or format failed qualification",
      );
      const digest = async (path) =>
        createHash("sha256")
          .update(await readFile(path))
          .digest("hex");
      const folder = join(root, ".music", id);
      const original = await digest(join(folder, "original.wav")).catch(() => digest(join(folder, "original.mp3")));
      assert.equal(original, state.originalSha256);
      await run("preview", { id, start: 0, end: Math.min(12, state.seconds) }, term);
      assert.equal(await term.question("Type HEARD to confirm the requested " + mode + " result. "), "HEARD");
      for (const [i, clip] of [{ id }, { id, start: 1, end: Math.min(16, state.seconds - 0.2) }].entries()) {
        const { sha256 } = await run("select_clip", clip);
        const title = "Test " + mode + " " + i;
        const saved = await run(
          "import",
          { songId: song.id, revision: rev, bar: i + 1, name: title, clip, sha256 },
          term,
        );
        assert.equal(saved.revision, ++rev);
        assert.equal(saved.startTick, i * song.ppq * 4);
        const placed = await d.submit("snoop_send_to_lmms", {
          songId: song.id,
          revision: rev,
          partIds: [saved.partId],
        });
        let completed = placed;
        for (let n = 0; n < 600 && completed.state === "running"; n++) {
          await wait(250);
          completed = await d.status(placed.id);
        }
        assert.equal(completed.state, "succeeded", "LMMS import must finish before qualification");
        const { audioTracks, readback } = completed.result.result;
        assert.equal(audioTracks.length, 1);
        assert.equal(readback.at(-1)?.name, title);
        const expected = Math.round(tickToSeconds(song, saved.startTick) * RATE);
        const track = audioTracks[0];
        assert.equal(track.id, saved.partId);
        assert.equal(track.startFrame, expected);
        const { pcm } = await decodeAudio(track.source);
        assert.ok(!pcm.subarray(0, expected * 4).some(Boolean));
        const segment = await d.music.clip({ id, start: clip.start ?? 0, end: clip.end });
        assert.ok(pcm.subarray(expected * 4).equals(segment.wav.subarray(44)), "LMMS sample content changed");
        for (let n = 1; n <= rev; n++) assert.ok((await verifyRevision(root, song.id, n)).ok);
        assert.equal(await digest(join(folder, "take.wav")), state.sha256);
      }
      console.log("Verified", name, mode, "duration, format, audition, full and excerpt revisions, LMMS placement", id);
    }
    console.log("Disposable workspace", root);
  } finally {
    term.close();
  }
}
try {
  await check();
} finally {
  await host.close();
}
