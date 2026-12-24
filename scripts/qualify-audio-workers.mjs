import { access, lstat, readFile, realpath, writeFile } from "node:fs/promises";
import { join, isAbsolute, sep } from "node:path";
import { constants } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { decodeAudio, demoSong, wave, RATE } from "@snoop/song";
import { songToMidi } from "@snoop/midi";
import { qualify } from "./qualification.mjs";

export async function checkAudioWorker(engine, call, root, pause = wait, live = false) {
  const file = async (path) => {
    assert.ok((await realpath(path)).startsWith((await realpath(root)) + sep));
    assert.ok((await lstat(path)).isFile());
    return decodeAudio(path);
  };
  if (["htdemucs", "roformer"].includes(engine)) {
    const pcm = Buffer.alloc(4 * RATE * 6);
    for (let i = 0; i < RATE * 6; i++) {
      const sample = Math.round(5000 * Math.sin((2 * Math.PI * (i < RATE * 3 ? 220 : 330) * i) / RATE));
      pcm.writeInt16LE(sample, 4 * i);
      pcm.writeInt16LE(sample, 4 * i + 2);
    }
    const path = join(root, "six-seconds.wav");
    const original = wave(pcm);
    await writeFile(path, original, { flag: "wx" });
    const { stems } = await call("gb_separate_stems", { model: engine, path: "six-seconds.wav" });
    const outputs = Object.values(stems);
    assert.equal(outputs.length, engine === "htdemucs" ? 4 : 5);
    assert.equal(new Set(outputs).size, outputs.length);
    let audible = false;
    for (const output of outputs) {
      const audio = await file(output);
      assert.ok(Math.abs(audio.frames - 6 * RATE) <= 0.06 * RATE);
      if (audio.pcm.some(Boolean)) audible = true;
    }
    assert.ok(audible, "All stems are silent.");
    assert.ok((await readFile(path)).equals(original));
    return { engine, stems: outputs.length, audible, sourceUnchanged: true };
  }
  assert.ok(["ace_step", "mulacover"].includes(engine));
  const filename = "qualification.wav";
  const midi = join(root, "eight.mid");
  const original = songToMidi(demoSong());
  if (engine === "mulacover") await writeFile(midi, original, { flag: "wx" });
  const request =
    engine === "ace_step"
      ? { task: "text", caption: "slow solo electric piano", duration: 10 }
      : {
          task: "cover",
          midi: "eight.mid",
          melody: ["Bass"],
          chords: ["Chords"],
          drums: ["Drums"],
          lyrics: "A quiet morning in the city",
          tags: "soft piano",
          bars: 8,
          retime: false,
        };
  const { job } = await call("gb_generate_audio", { engine, filename, ...request });
  assert.ok(job);
  const deadline = Date.now() + 50 * 60 * 1000;
  while (Date.now() < deadline) {
    const result = await call("gb_generate_audio_status", { job });
    assert.equal(result.job, job);
    if (result.state === "running") {
      await pause(2000);
      continue;
    }
    assert.equal(result.state, "done");
    const path = join(root, "gen", filename);
    assert.equal(await realpath(result.out), await realpath(path));
    const audio = await file(path);
    assert.ok(audio.frames >= RATE && audio.pcm.some(Boolean));
    if (live) {
      assert.ok(audio.info.channels <= 2 && audio.info.channels >= 1 && audio.info.sampleRate >= 16000);
      if (engine === "ace_step")
        assert.ok(Math.abs(audio.frames / RATE - request.duration) <= 1, "Incorrect task duration");
      assert.ok(
        audio.pcm.some((b, i) => i % 2 === 1 && b !== 0 && b !== 255),
        "No measurable output",
      );
    }
    if (engine === "mulacover") assert.ok((await readFile(midi)).equals(original));
    return { engine, frames: audio.frames, audible: true };
  }
  throw Error("Generation timed out. Inspect this run before retrying.");
}
if (import.meta.main)
  await qualify("garageband", async ({ root, live, call, report, blocked }) => {
    const i = process.argv.indexOf("--engine");
    const engine = i === -1 ? "htdemucs" : process.argv[i + 1];
    assert.ok(["htdemucs", "roformer", "ace_step", "mulacover"].includes(engine));
    const models = process.env.SNOOP_GB_MODELS_DIR ?? "",
      engines = process.env.SNOOP_GB_ENGINE_DIR ?? "";
    const missing = [];
    const exists = async (path, mode) =>
      access(path, mode).then(
        () => true,
        () => false,
      );
    if (
      !isAbsolute(models) ||
      !(await exists(join(models, "gbmodels/server.py"), constants.R_OK)) ||
      !(await exists(join(models, ".venv/bin/python"), constants.X_OK))
    )
      missing.push("SNOOP_GB_MODELS_DIR and listener venv");
    if (
      engine !== "htdemucs" &&
      (!isAbsolute(engines) ||
        !(await exists(join(engines, engine.replace("_", "-"), ".venv/bin/python"), constants.X_OK)))
    )
      missing.push("SNOOP_GB_ENGINE_DIR and " + engine + " venv");
    if (!live || !process.argv.includes("--audio-workers") || process.env.SNOOP_ENABLE_GB_MODELS !== "1")
      missing.push("SNOOP_ENABLE_GB_MODELS=1 and --live with the audio-workers command");
    if (engine === "mulacover" && !process.argv.includes("--noncommercial"))
      missing.push("--noncommercial acknowledgement");
    if (missing.length) return blocked(missing.join(", "));
    report("Local audio", await checkAudioWorker(engine, call, root, wait, true));
  });
