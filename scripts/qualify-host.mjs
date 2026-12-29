// Exercise real app adapters with a disposable song. Never open the GUI, play
// notes, change permissions, connect to a model or use the owner's keychain.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { createHost, serveLocal, hostClient } from "@snoop/host";
import { decodeAudio, createRevision, demoSong, verifyRevision, wave } from "@snoop/song";
import { midiToSong } from "@snoop/midi";
import { checkStems, compareAttempts } from "../packages/host/dist/transfers.js";
const repeat = process.argv.includes("--repeat");
const roundsRequested = Number(process.argv.find((a) => a.startsWith("--rounds="))?.split("=")[1] ?? "3");
assert.ok(Number.isInteger(roundsRequested) && roundsRequested >= 2 && roundsRequested <= 20, "Choose 2–20 rounds");
let passed = false;

const root = await mkdtemp(join(tmpdir(), "snoop-qualification-"));
const env = {
  HOME: process.env.HOME,
  PATH: process.env.PATH,
  TMPDIR: process.env.TMPDIR,
  LMMS_EXECUTABLE: process.env.LMMS_EXECUTABLE,
  SNOOP_SONGS_DIR: root,
  SNOOP_STATE_DIR: join(root, "state"),
};
const sha = (data) => createHash("sha256").update(data).digest("hex");
const report = {
  session: randomBytes(16).toString("hex"),
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  checks: [],
};
const record = process.argv[2] === "--record" ? process.argv[3] : undefined;
async function qualify(d) {
  async function run(name, args = {}) {
    let r = await d.submit(name, args);
    for (let i = 0; r.state === "running" && i < 1800; i++) {
      await sleep(200);
      r = (await d.submit("snoop_status", { id: r.id })).result;
    }
    assert.equal(r.state, "succeeded", name + ": " + (r.message ?? r.error ?? r.state));
    return r.result;
  }
  async function verify(x) {
    const m = JSON.parse(await readFile(x.manifest, "utf8"));
    assert.equal(m.revision, x.revision);
    for (const f of m.files) assert.equal(sha(await readFile(f.path)), f.sha256);
  }
  const { providers } = await run("snoop_capabilities");
  report.providers = providers;
  const lmms = await run("lmms_environment");
  if (!lmms.lmmsFound) throw new Error("LMMS is required for host qualification");
  report.lmms = lmms.lmmsVersion;
  const song = demoSong();
  const { planId } = await run("snoop_plan", { song });
  const first = await run("snoop_apply_to_copy", { planId });
  assert.equal((await run("snoop_apply_to_copy", { planId })).revision, 1);
  const q = { songId: song.id, revision: first.revision };
  const midi = await run("snoop_export", { ...q, format: "midi" });
  await verify(midi);
  assert.equal(midiToSong(await readFile(midi.sequence), { id: "test" }).parts.length, 3);
  report.checks.push("Plan, idempotent apply, status and MIDI round trip");
  const pending = await d.submit("snoop_send_to_garageband", q);
  assert.equal(pending.state, "awaiting_approval");
  report.checks.push("GarageBand send waits for the owner");
  const rendered = await run("snoop_export", { ...q, format: "stems" });
  await verify(rendered);
  const { check, stems } = rendered.result.render;
  assert.equal(stems.length, 3);
  assert.equal(check.verified, true, JSON.stringify(check));
  report.reconstruction = check;
  report.checks.push("LMMS render and stem reconstruction");
  const pcm = Buffer.alloc(48000 * 4);
  for (let i = 0; i < 48000; i++) {
    const value = Math.round(2000 * Math.sin((2 * Math.PI * 440 * i) / 48000));
    pcm.writeInt16LE(value, i * 4);
    pcm.writeInt16LE(value, i * 4 + 2);
  }
  const wav = wave(pcm);
  const audio = {
    id: "test-audio",
    name: "Audio",
    kind: "audio",
    file: "audio/test.wav",
    sha256: sha(wav),
    startTick: song.ppq,
  };
  await createRevision({
    songsDir: root,
    song: { ...song, parts: [...song.parts, audio] },
    expectedLatest: 1,
    files: [{ path: audio.file, data: wav }],
  });
  q.revision = 2;
  const mpc = await run("snoop_send_to_mpc", q);
  await verify(mpc);
  const offset = Math.round((48000 * 60) / 124);
  assert.equal(mpc.result.audio[0].startFrame, offset);
  assert.equal(mpc.files.find((f) => f.path.endsWith("/sequence.mid")).sha256, mpc.result.sha256);
  report.checks.push("MPC Beats MIDI and time-aligned WAV bundle");
  const lmmsCopy = await run("snoop_send_to_lmms", q);
  await verify(lmmsCopy);
  assert.equal(lmmsCopy.result.audioTracks[0].startFrame, offset);
  assert.equal(lmmsCopy.result.readback.length, 4);
  assert.equal(lmmsCopy.result.readback.at(-1).name, audio.name);
  if (repeat) {
    // Re-render the exact same project, never a reconstruction generated
    // from its own stems. Each native mix and solo render gets a fresh path.
    const rounds = [];
    report.mixedAudio = rounds;
    const folder = join(root, "lmms");
    const project = basename(lmmsCopy.result.project);
    let reference;
    for (let i = 1; i <= roundsRequested; i++) {
      const name = "repeat-" + i;
      await verify(lmmsCopy);
      await run("lmms_render_mix", { project, output: name + ".wav" });
      const rendered = await run("lmms_render_stems", { project, outputDirectory: name });
      assert.equal(rendered.stems.length, 4);
      const check = await checkStems(
        join(folder, name + ".wav"),
        rendered.stems.map((s) => join(folder, name, s.file)),
        lmmsCopy.result.audioTracks.map((track) => track.source),
      );
      await verify(lmmsCopy);
      const files = { mix: join(folder, name + ".wav"), stems: rendered.stems.map((s) => join(folder, name, s.file)) };
      const comparison = reference ? await compareAttempts(reference, files) : [];
      reference ??= files;
      const evidence = await Promise.all(
        [files.mix, ...files.stems].map(async (file) => {
          const { pcm, info, frames } = await decodeAudio(file);
          let firstFrame = null;
          for (let i = 0; i < frames; i++)
            if (pcm.readInt32LE(i * 4) !== 0) {
              firstFrame = i;
              break;
            }
          return {
            sha256: sha(await readFile(file)),
            frames,
            firstFrame,
            channels: info.channels,
            rate: info.sampleRate,
            order: "LR",
          };
        }),
      );
      rounds.push({ ...check, comparison, evidence });
      await writeFile(join(root, name + "-analysis.json"), JSON.stringify(rounds.at(-1)), { flag: "wx" });
      assert.ok(check.verified, JSON.stringify({ check, comparison }));
      assert.deepEqual(comparison, [], "Independent render changed beyond rounding tolerance");
    }
    report.checks.push(
      roundsRequested + " independent native mix and four-stem renders from the unchanged MIDI and WAV project",
    );
  }
  const guardedMix = await run("snoop_export", { ...q, format: "mix" });
  await verify(guardedMix);
  report.guardedAttempts = guardedMix.result.render.attempts.length;
  assert.equal(guardedMix.result.render.check.verified, true);
  assert.equal(guardedMix.result.render.stems.length, 4);
  assert.deepEqual(guardedMix.result.render.check.diagnostic.gaps, []);
  report.checks.push("Mix-only export of imported audio also verified against sources and stems");
  const audioOnly = await run("snoop_send_to_lmms", { ...q, partIds: [audio.id] });
  await verify(audioOnly);
  assert.equal(audioOnly.result.audioTracks.length, 1);
  assert.deepEqual(
    audioOnly.result.readback.map((t) => t.name),
    [audio.name],
  );
  report.checks.push("LMMS project readback with MIDI and audio, then audio alone");
  for (const revision of [1, 2]) assert.ok((await verifyRevision(root, song.id, revision)).ok);
  report.checks.push("Both source revisions unchanged and transfer checksums verified");
}
let host, api;
try {
  host = await createHost({ env, key: randomBytes(32) });
  api = await serveLocal(host.dispatcher);
  await qualify(await hostClient(api.port, api.mcpToken));
  const json = JSON.stringify(report, null, 2) + "\n";
  if (record) await writeFile(record, json, { flag: "wx" });
  process.stdout.write(json);
  passed = true;
} catch (error) {
  if (record && repeat)
    await writeFile(record + ".failed.json", JSON.stringify({ ...report, passed: false }, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
  throw error;
} finally {
  await api?.close();
  await host?.close();
  if (passed) await rm(root, { recursive: true, force: true });
  else console.error("Retained failed qualification", root);
}
