import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFile, readFile, readdir } from "node:fs/promises";
import { wave, decodeAudio, RATE } from "@snoop/song";
import { connect, PROJECT } from "./harness.js";
import { recoverTab, tabOptions, tabScore } from "../gb/tab.js";
import { saveNew } from "../gb/files.js";
function tone(frames = RATE) {
  const pcm = Buffer.alloc(frames * 4);
  for (let i = 0; i < frames; i++) {
    const v = Math.round(16000 * Math.sin((2 * Math.PI * 440 * i) / RATE));
    pcm.writeInt16LE(v, i * 4);
    pcm.writeInt16LE(v, i * 4 + 2);
  }
  return wave(pcm);
}
test("Vision separator repair uses the other tab lines and preserves the raw reading", () => {
  const lines = ["e --3--5--", "В --3--5--1", "G --4--5--", "D--5--7--1", "А--5--7--", "E--3--5--"];
  const ocr = recoverTab(lines.map((text, y) => ({ text, y, x: 0, height: 0.5, confidence: 0.99 })));
  assert.match(ocr.rawText, /В/);
  const [part] = tabScore(ocr.text, tabOptions.parse({})).song.parts;
  assert.equal(part?.kind === "midi" && part.notes.length, 12);
});
test("media tools measure local audio, recover A4, normalize a copy and compare lengths", async (t) => {
  const { client, fake } = await connect();
  t.after(() => client.close());
  const file = join(fake.root, "source.wav");
  await writeFile(file, tone());
  const info = await client.call<{ seconds: number; sampleRate: number }>("gb_audio_info", { path: file });
  assert.equal(info.seconds, 1);
  assert.equal(info.sampleRate, RATE);
  const result = await client.call<{ peakDb: number; melody: { midi: number }[]; mastered: string }>(
    "gb_analyze_audio",
    { path: file, map: true, master: { title: "source" } },
  );
  assert.ok(result.peakDb < -6 && result.peakDb > -7);
  assert.equal(result.melody[0]?.midi, 69);
  assert.notEqual(result.mastered, file);
  const compare = await client.call<{ deltas: { peakDb: number; seconds: number }[] }>("gb_compare_audio", {
    paths: [file, result.mastered],
  });
  assert.equal(compare.deltas[0]?.seconds, 0);
  assert.ok(compare.deltas[0]!.peakDb > 5);
  assert.deepEqual(await readFile(file), tone());
});
test("inventory uses local installed resources without opening GarageBand", async (t) => {
  const { client, fake } = await connect();
  t.after(() => client.close());
  for (const name of ["gb_list_sounds", "gb_list_plugins", "gb_list_samples", "gb_sound_palette"]) {
    const out = await client.call<{ items: unknown[]; total: number }>(name, {
      limit: 2,
      ...(name === "gb_list_sounds" ? { inventory: true } : {}),
    });
    assert.ok(out.items.length <= 2 && out.total >= out.items.length);
  }
  assert.deepEqual(fake.names(), []);
});
test("the MIDI controller reader distinguishes unknown and observed without changing the selection", async (t) => {
  const { client, fake } = await connect();
  t.after(() => client.close());
  assert.equal((await client.call<{ mpkMiniIV: null }>("gb_midi_controller_status")).mpkMiniIV, null);
  fake.state.nodes = [
    {
      role: "AXPopUpButton",
      description: "MIDI Controller",
      value: "Akai Professional MPK mini IV",
      path: [0],
      childCount: 0,
    },
  ];
  assert.equal((await client.call<{ mpkMiniIV: boolean }>("gb_midi_controller_status")).mpkMiniIV, true);
  assert.ok(!fake.axCalls.some((c) => c.name === "press"));
});
test("stems solo one track at a time, fit real WAVs to mix length and restore the original state", async (t) => {
  const { client, fake } = await connect({ state: PROJECT });
  t.after(() => client.close());
  fake.state.tracks[0]!.muted = true;
  fake.state.tracks[1]!.soloed = true;
  const initial = structuredClone(fake.state.tracks);
  let n = 0;
  fake.ctx.gb.exportSong = async (folder, name) => {
    if (n)
      assert.deepEqual(
        fake.state.tracks.filter((s) => s.soloed).map((s) => s.track),
        [n],
      );
    return saveNew(folder, name, ".wav", tone([4800, 2400, 7200][n++]));
  };
  const { stems } = await client.call<{ stems: { file: string; sourceFrames: number }[] }>("gb_export_stems");
  assert.deepEqual(
    stems.map((s) => s.sourceFrames),
    [2400, 7200],
  );
  for (const s of stems) assert.equal((await decodeAudio(s.file)).frames, 4800);
  assert.deepEqual(fake.state.tracks, initial);
  assert.equal(n, 3);
});
test("render failure restores track switches and changed track identity aborts restoration", async (t) => {
  const { client, fake } = await connect({ state: PROJECT });
  t.after(() => client.close());
  const initial = structuredClone(fake.state.tracks);
  let change = false;
  fake.ctx.gb.exportSong = async (folder, name) => {
    if (name === "Mix") return saveNew(folder, name, ".wav", tone());
    if (change) fake.state.tracks[0]!.name = "Different track";
    throw new Error("Render failed");
  };
  assert.match(await client.fail("gb_export_stems"), /Render failed/);
  assert.deepEqual(fake.state.tracks, initial);
  change = true;
  assert.match(await client.fail("gb_export_stems"), /uncertain.*Restoration failed/);
  assert.equal(fake.state.tracks[0]?.soloed, true);
});

test("loudness master previews gain, respects peak limits and reads the 24-bit copy back", async (t) => {
  const { client, fake } = await connect();
  t.after(() => client.close());
  const path = join(fake.root, "take.wav");
  await writeFile(path, tone());
  const before = await readdir(fake.root);
  const master = { title: "Print", lufs: -16, peakDb: -1 };
  const song = {
    schema: "snoop.song/1",
    id: "source",
    title: "Source",
    lengthTicks: 1920,
    tempos: [{ tick: 0, bpm: 120 }],
    meters: [{ tick: 0, numerator: 4, denominator: 4 }],
    parts: [],
  };
  const preview = await client.call<{ comparison: { shortBySeconds: number }; plan: { peakLimited: boolean } }>(
    "gb_analyze_audio",
    { path, song, master: { ...master, dryRun: true, lufs: -5, peakDb: -6 } },
  );
  assert.equal(preview.comparison.shortBySeconds, 1);
  assert.equal(preview.plan.peakLimited, true);
  assert.deepEqual(await readdir(fake.root), before);
  const copy = await client.call<{
    mastered: string;
    readback: { integratedLufs: number; estimatedTruePeakDb: number };
  }>("gb_analyze_audio", { path, master });
  assert.equal((await readFile(copy.mastered)).readUInt16LE(34), 24);
  assert.ok(Math.abs(copy.readback.integratedLufs + 16) < 0.1);
  assert.ok(copy.readback.estimatedTruePeakDb <= -1);
  assert.deepEqual(await readFile(path), tone());
  const silent = join(fake.root, "silent.wav");
  await writeFile(silent, wave(Buffer.alloc(RATE * 4)));
  assert.match(await client.fail("gb_analyze_audio", { path: silent, master }), /silence/);
});
